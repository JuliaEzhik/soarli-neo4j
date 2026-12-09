import { describe, expect, it } from "vitest";
import {
  changeStatus,
  createApplication,
  createDefaultRegistry,
  buildRoadmapItems,
  deleteStatusEvent,
  emptyStep,
  greenhouseSource,
  leverSource,
  personioSource,
  rssSource,
  upsertStep,
  type FeedConfig,
} from "./index.ts";

const feed = (type: FeedConfig["type"], extra: Partial<FeedConfig> = {}): FeedConfig => ({ id: `${type}-demo`, type, company: "Demo GmbH", token: "demo", enabled: true, ...extra });

describe("feed sources", () => {
  it("parses the Greenhouse Job Board API", async () => {
    const body = JSON.stringify({
      jobs: [
        {
          id: 123,
          title: "Senior Data Analyst",
          absolute_url: "https://boards.greenhouse.io/demo/jobs/123",
          location: { name: "Berlin, Germany" },
          content: "&lt;p&gt;Fixed-term contract. Contact &lt;a href=&quot;https://www.linkedin.com/in/jane-doe&quot;&gt;Jane Doe&lt;/a&gt;&lt;/p&gt;",
          first_published: "2026-11-27T10:00:00Z",
          company_name: "Demo",
        },
      ],
    });
    const [job] = await greenhouseSource.fetchNewJobs!(feed("greenhouse"), async (url) => {
      expect(url).toBe("https://boards-api.greenhouse.io/v1/boards/demo/jobs?content=true");
      return body;
    });
    expect(job).toMatchObject({ id: "greenhouse-demo-123", sourceId: "greenhouse", location: "Berlin, Germany", contractType: "fixed_term" });
    expect(job.description).toContain("Contact links: https://www.linkedin.com/in/jane-doe");
    expect(job.publishedAt).toBe(Date.parse("2026-11-27T10:00:00Z"));
  });

  it("parses the Lever postings API", async () => {
    const body = JSON.stringify([
      { id: "abc", text: "Data Engineer", hostedUrl: "https://jobs.lever.co/demo/abc", applyUrl: "https://jobs.lever.co/demo/abc/apply", createdAt: 1, categories: { location: "Munich", commitment: "Permanent" }, descriptionPlain: "Spark and Airflow.", lists: [{ text: "You bring", content: "<li>Python</li>" }] },
    ]);
    const [job] = await leverSource.fetchNewJobs!(feed("lever"), async () => body);
    expect(job).toMatchObject({ id: "lever-demo-abc", title: "Data Engineer", location: "Munich", applyUrl: "https://jobs.lever.co/demo/abc/apply", contractType: "permanent" });
    expect(job.description).toContain("• Python");
    expect(job).not.toHaveProperty("publishedAt"); // creation isn't necessarily publication
  });

  it("parses the Personio XML feed", async () => {
    const xml = `<?xml version="1.0"?><workzag-jobs><position><id>42</id><subcompany>Demo SE</subcompany><office>Munich</office><name>BI Analyst</name>
      <jobDescriptions><jobDescription><name>Your tasks</name><value><![CDATA[<p>Power BI &amp; SQL</p>]]></value></jobDescription></jobDescriptions>
      <employmentType>permanent</employmentType><createdAt>2026-11-26T13:59:59+00:00</createdAt></position></workzag-jobs>`;
    const [job] = await personioSource.fetchNewJobs!(feed("personio"), async (url) => {
      expect(url).toBe("https://demo.jobs.personio.de/xml");
      return xml;
    });
    expect(job).toMatchObject({ id: "personio-demo-42", company: "Demo SE", title: "BI Analyst", url: "https://demo.jobs.personio.de/job/42", contractType: "permanent" });
    expect(job.description).toContain("Power BI & SQL");
    expect(job).not.toHaveProperty("publishedAt");
  });

  it("parses RSS and Atom career feeds", async () => {
    const rss = `<rss><channel><item><title>Analyst</title><link>https://demo.example/jobs/1</link><guid>1</guid><description>&lt;p&gt;SQL&lt;/p&gt;</description><pubDate>Fri, 27 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
    const atom = `<feed><entry><title>Engineer</title><link href="https://demo.example/jobs/2"/><id>2</id><summary>Python</summary><updated>2026-11-27T10:00:00Z</updated></entry></feed>`;
    const [a] = await rssSource.fetchNewJobs!(feed("rss", { url: "https://demo.example/rss", city: "Berlin" }), async () => rss);
    const [b] = await rssSource.fetchNewJobs!(feed("rss", { url: "https://demo.example/atom" }), async () => atom);
    expect(a).toMatchObject({ title: "Analyst", url: "https://demo.example/jobs/1", location: "Berlin", description: "SQL" });
    expect(b).toMatchObject({ title: "Engineer", url: "https://demo.example/jobs/2" });
    expect(a.publishedAt).toBe(Date.parse("2026-11-27T10:00:00Z"));
    expect(b).not.toHaveProperty("publishedAt");
    const [both] = await rssSource.fetchNewJobs!(feed("rss"), async () => atom.replace("<updated>", "<published>2026-11-26T12:15:00Z</published><updated>"));
    expect(both.publishedAt).toBe(Date.parse("2026-11-26T12:15:00Z"));
  });

  it("does not promote Greenhouse updated, malformed, date-only or ingest times to publication evidence", async () => {
    const jobs = await greenhouseSource.fetchNewJobs!(feed("greenhouse"), async () => JSON.stringify({
      jobs: [undefined, "invalid", "2026-12-09"].map((first_published, id) => ({ id, first_published, updated_at: "2026-12-09T13:00:00Z" })),
    }));
    for (const job of jobs) {
      expect(job.postedAt).toBeGreaterThan(0);
      expect(job).not.toHaveProperty("publishedAt");
    }
  });
});

describe("source registry (plugins)", () => {
  it("resolves platforms by URL and parses LinkedIn page titles", () => {
    const r = createDefaultRegistry();
    const li = r.forUrl("https://www.linkedin.com/jobs/view/senior-analyst-4000000001/");
    expect(li.id).toBe("linkedin");
    expect(li.parseJob({ url: "https://www.linkedin.com/jobs/view/senior-analyst-4000000001/", pageTitle: "Kranich hiring Senior Analyst in Berlin, Germany | LinkedIn" })).toMatchObject({
      company: "Kranich",
      title: "Senior Analyst",
      location: "Berlin, Germany",
      externalId: "4000000001",
    });
    expect(r.forUrl("https://www.xing.com/jobs/x-1").icon).toBe("🟢");
    expect(r.forUrl("https://unknown.example/jobs/1").id).toBe("web");
  });

  it("accepts user-defined sources without code changes", () => {
    const r = createDefaultRegistry([{ id: "custom-welcome", name: "Welcome to the Jungle", icon: "🌴", domains: ["https://www.welcometothejungle.com/"] }]);
    const s = r.forUrl("https://www.welcometothejungle.com/en/companies/x/jobs/y");
    expect(s).toMatchObject({ id: "custom-welcome", icon: "🌴" });
    expect(r.get("does-not-exist").id).toBe("web");
  });
});

describe("Memoway tracker model", () => {
  const base = () => ({ ...createApplication({ company_name: "Kranich", vacancy_title: "Analyst", now: new Date("2026-11-27T10:00:00Z") }), id: "a1" });

  it("creates an Applied application dated today with one status event", () => {
    const app = base();
    expect(app.status).toBe("applied");
    expect(app.applied_on).toBe("2026-11-27");
    expect(app.status_history).toHaveLength(1);
  });

  it("records status changes on the roadmap and keeps at least one", () => {
    let app = changeStatus(base(), "interviewing", { date: "2026-12-01" });
    expect(app.status_history.map((e) => e.to_status)).toEqual(["applied", "interviewing"]);
    app = deleteStatusEvent(app, app.status_history[1].id);
    expect(app.status).toBe("applied");
    expect(() => deleteStatusEvent(app, app.status_history[0].id)).toThrow(/at least one/);
  });

  it("orders interview steps and statuses by day and blocks steps after rejection", () => {
    let app = base();
    const step = { ...emptyStep(0), short_name: "HR screen", scheduled_at: "2026-12-03T09:00:00Z" };
    app = upsertStep(app, step);
    app = changeStatus(app, "interviewing", { date: "2026-12-02" });
    expect(buildRoadmapItems(app).map((i) => i.kind)).toEqual(["status", "status", "step"]);
    app = changeStatus(app, "rejected");
    expect(() => upsertStep(app, { ...emptyStep(0), short_name: "Tech" })).toThrow(/rejected/);
  });
});
