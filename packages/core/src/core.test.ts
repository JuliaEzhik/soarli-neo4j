import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  analyzeJob,
  buildAnonymizedProfile,
  buildCloudPreview,
  checkDealbreakers,
  DEFAULT_PREFERENCES,
  coerceParsedJob,
  detectContractType,
  detectGermanLevel,
  detectHrContact,
  detectSalary,
  extractFacts,
  extractProfileFacts,
  findLeaks,
  htmlToText,
  isGermanyOrRemote,
  modeForParse,
  parseJobLocally,
  postedAgo,
  RC_DEFAULTS,
  readRoutingConfig,
  scoreFitLocally,
  verifyHrContact,
  buildDayOverview,
  cleanJoke,
  createApplication,
  dailyStats,
  isEvening,
  isFreshJob,
  jokePrompt,
  nudgeFor,
  type Job,
  type ModelRunner,
  type Preferences,
} from "./index.ts";

const CV = readFileSync(new URL("../../../demo/cv_demo.txt", import.meta.url), "utf8");
const SEED = JSON.parse(readFileSync(new URL("../../../demo/jobs_seed.json", import.meta.url), "utf8")) as Array<Job & { postedMinutesAgo: number }>;
const seed = (id: string): Job => {
  const j = SEED.find((s) => s.id.includes(id))!;
  return { ...j, postedAt: Date.now() - j.postedMinutesAgo * 60000 };
};

const PREFS: Preferences = {
  ...DEFAULT_PREFERENCES,
  salaryFloor: 65000,
  permanentOnly: true,
  needsVisaSponsorship: false,
  germanLevel: "B1",
  countries: ["DE"],
  cities: ["Berlin"],
  remotePreference: "ok",
  remoteOk: true,
  gender: "woman",
};

describe("text", () => {
  it("decodes Greenhouse's double-escaped HTML", () => {
    const html = "&lt;h2&gt;About&lt;/h2&gt;&lt;p&gt;We use SQL &amp;amp; Python&lt;/p&gt;&lt;ul&gt;&lt;li&gt;dbt&lt;/li&gt;&lt;/ul&gt;";
    expect(htmlToText(html)).toBe("About\nWe use SQL & Python\n• dbt");
  });
  it("formats posted time like the Telegram posts", () => {
    const now = Date.now();
    expect(postedAgo(now - 5 * 60000, now)).toBe("~5 min ago");
    expect(postedAgo(now - 3 * 3600000, now)).toBe("~3 h ago");
  });
});

describe("local JD parsing", () => {
  it("detects fixed-term contracts in English and German", () => {
    expect(detectContractType("This is a fixed-term contract (12 months)")).toBe("fixed_term");
    expect(detectContractType("Die Stelle ist befristet auf 2 Jahre")).toBe("fixed_term");
    expect(detectContractType("unbefristet in Vollzeit")).toBe("permanent");
  });
  it("detects required German level", () => {
    expect(detectGermanLevel("Verhandlungssichere Deutschkenntnisse (C1) sind Voraussetzung")).toBe("C1");
    expect(detectGermanLevel("Gute Deutschkenntnisse (B2) und Englisch")).toBe("B2");
    expect(detectGermanLevel("German is a plus but not required")).toBe("none");
  });
  it("detects salary ranges in several formats", () => {
    expect(detectSalary("Salary: €80,000 – €98,000 per year")).toMatchObject({ min: 80000, max: 98000 });
    expect(detectSalary("Gehalt: 70.000 – 85.000 € brutto")).toMatchObject({ min: 70000, max: 85000 });
    expect(detectSalary("Salary €78k–€92k + equity")).toMatchObject({ min: 78000, max: 92000 });
  });
  it("only extracts HR contacts that are written on the post", () => {
    expect(detectHrContact("Your contact: Jana Vogel, Senior Talent Acquisition Partner")?.name).toBe("Jana Vogel");
    expect(detectHrContact("Apply now, we can't wait to meet you")).toBeNull();
  });
  it("keeps German and remote-in-Germany locations", () => {
    expect(isGermanyOrRemote("Berlin, Germany")).toBe(true);
    expect(isGermanyOrRemote("Remote (Germany)")).toBe(true);
    expect(isGermanyOrRemote("Madrid")).toBe(false);
    expect(isGermanyOrRemote("Remote - US")).toBe(false);
  });
});

describe("Europe geo", () => {
  it("accepts European cities and Europe-friendly remote", async () => {
    const { isEuropeOrRemote, locationAllowed } = await import("./geo.ts");
    expect(isEuropeOrRemote("Amsterdam, Netherlands")).toBe(true);
    expect(isEuropeOrRemote("Madrid")).toBe(true);
    expect(isEuropeOrRemote("Remote - Europe")).toBe(true);
    expect(isEuropeOrRemote("New York, NY")).toBe(false);
    expect(locationAllowed("Paris, France", ["FR", "DE"], true)).toBe(true);
    expect(locationAllowed("Paris, France", ["DE"], true)).toBe(false);
    expect(locationAllowed("Remote", ["DE"], true)).toBe(true);
  });
});

describe("dealbreakers (on-device only)", () => {
  const parse = (id: string) => parseJobLocally(seed(id));
  it("passes a permanent Berlin role above the salary floor", () => {
    expect(checkDealbreakers(parse("product-analyst-logistics"), PREFS)).toEqual([]);
  });
  it("filters fixed-term, German C1, low salary and other cities", () => {
    expect(checkDealbreakers(parse("fixed-term"), PREFS).map((h) => h.rule)).toContain("contract");
    expect(checkDealbreakers(parse("bi-lead-german"), PREFS).map((h) => h.rule)).toEqual(expect.arrayContaining(["german", "city"]));
    expect(checkDealbreakers(parse("low-salary"), PREFS).map((h) => h.rule)).toContain("salary");
    expect(checkDealbreakers(parse("data-engineer-hamburg"), PREFS).map((h) => h.rule)).toEqual(expect.arrayContaining(["city", "german"]));
  });
  it("lets remote roles through when remote is OK", () => {
    expect(checkDealbreakers(parse("remote"), PREFS)).toEqual([]);
  });
});

describe("local fit scoring", () => {
  it("scores the analyst role above the streaming data-engineer role", () => {
    const a = scoreFitLocally(CV, parseJobLocally(seed("product-analyst-logistics")), seed("product-analyst-logistics"));
    const b = scoreFitLocally(CV, parseJobLocally(seed("data-engineer-hamburg")), seed("data-engineer-hamburg"));
    expect(a.score).toBeGreaterThan(b.score);
    expect(a.fitSummary).toMatch(/track fits: .*SQL/);
    expect(b.missing).toMatch(/Kafka|Spark/);
    expect(a.linkedinMessage).toContain("Kranich Delivery");
  });
  it("drafts the LinkedIn message in the posting language", () => {
    const j = seed("analytics-engineer");
    expect(scoreFitLocally(CV, parseJobLocally(j), j).linkedinMessage).toMatch(/^Hallo/);
  });
});

describe("privacy router", () => {
  it("builds an anonymized profile without name or contact details", () => {
    const profile = buildAnonymizedProfile(extractProfileFacts(CV, new Date("2026-11-27")));
    expect(profile).toMatch(/^7\+ yrs data & product analytics; SQL, BigQuery, Python/);
    expect(profile).toMatch(/Berlin$/);
    expect(findLeaks(profile, { cvText: CV, salaryFloor: 65000, needsVisa: true })).toEqual([]);
  });
  it("detects leaks of email, phone, name, salary floor and visa status", () => {
    const kinds = findLeaks("Mira, mira.beispiel@example.com, +49 30 0000 0000, wants 65k and needs a visa", {
      cvText: CV,
      salaryFloor: 65000,
      needsVisa: true,
    }).map((l) => l.kind);
    expect(kinds).toEqual(expect.arrayContaining(["email", "phone", "name", "salary", "visa"]));
  });
  it("refuses to build a cloud preview for CV-only tasks", () => {
    expect(() => buildCloudPreview({ task: "fitScore", title: "x", fields: [], prompt: "x", model: "m" })).toThrow();
    const ok = buildCloudPreview({ task: "companyResearch", title: "Research", fields: [], prompt: "Company: Kranich", model: "m" });
    expect(ok.leaks).toEqual([]);
  });
  it("routes long JDs and respects the cloud opt-in", () => {
    const cfg = readRoutingConfig(() => undefined);
    expect(modeForParse(1000, { allowCloudParse: false, online: true, cfg })).toBe("ONLY_ON_DEVICE");
    expect(modeForParse(1000, { allowCloudParse: true, online: true, cfg })).toBe("PREFER_ON_DEVICE");
    expect(modeForParse(cfg.maxOnDeviceJdChars + 1, { allowCloudParse: true, online: true, cfg })).toBe("ONLY_IN_CLOUD");
    expect(modeForParse(1000, { allowCloudParse: true, online: false, cfg })).toBe("ONLY_ON_DEVICE");
  });
  it("never lets Remote Config poll more often than hourly", () => {
    expect(readRoutingConfig((k) => (k === "ingestIntervalMinutes" ? "15" : undefined)).ingestIntervalMinutes).toBe(60);
  });
});

describe("model output validation", () => {
  it("drops HR contacts the model invented", () => {
    const text = "Questions? Write to the team.";
    expect(verifyHrContact({ name: "John Smith", role: "Recruiter", url: "" }, text)).toBeNull();
    const parsed = coerceParsedJob({ hrContactName: "Jana Vogel", hrContactRole: "TA", hrContactUrl: "https://linkedin.com/in/fake" }, "Contact: Jana Vogel", {});
    expect(parsed.hrContact).toEqual({ name: "Jana Vogel", role: "TA", url: "" });
  });
});

describe("analysis pipeline", () => {
  const noNano: ModelRunner = {
    json: async (mode) => {
      if (mode === "ONLY_ON_DEVICE") throw new Error("Gemini Nano unavailable");
      return { data: {}, where: "CLOUD" };
    },
  };

  it("falls back to local rules without Gemini Nano and never calls cloud with the CV", async () => {
    const calls: string[] = [];
    const runner: ModelRunner = {
      json: async (mode, prompt) => {
        calls.push(mode);
        if (prompt.includes("Mira Beispiel") && mode !== "ONLY_ON_DEVICE") throw new Error("CV sent to cloud!");
        return noNano.json(mode, prompt, {});
      },
    };
    const a = await analyzeJob(seed("product-analyst-logistics"), { cvText: CV, prefs: PREFS, runner });
    expect(a.parseEngine).toBe("rules");
    expect(a.fitEngine).toBe("rules");
    expect(a.fitBy).toBe("LOCAL");
    expect(a.passes).toBe(true);
    expect(calls.every((m) => m === "ONLY_ON_DEVICE")).toBe(true);
  });

  it("uses Gemini Nano output and badges it LOCAL", async () => {
    const runner: ModelRunner = {
      json: async (_mode, _prompt, schema) => {
        const props = (schema as { properties: Record<string, unknown> }).properties;
        if ("score" in props) return { data: { score: 0.82, fitSummary: "Senior track fits: SQL.", missing: "A/B tests (required)", cvTip: "Lead with SQL.", linkedinMessage: "Hi Jana, …" }, where: "LOCAL" };
        return { data: { skills: ["SQL", "BigQuery"], contractType: "permanent", language: "en", germanLevel: "none" }, where: "LOCAL" };
      },
    };
    const a = await analyzeJob(seed("product-analyst-logistics"), { cvText: CV, prefs: PREFS, runner });
    expect(a.parseEngine).toBe("nano");
    expect(a.fit.score).toBe(82);
    expect(a.fitBy).toBe("LOCAL");
  });

  it("discards a fit result that came from the cloud", async () => {
    const runner: ModelRunner = { json: async () => ({ data: { score: 99 }, where: "CLOUD" }) };
    const a = await analyzeJob(seed("product-analyst-logistics"), { cvText: CV, prefs: PREFS, runner });
    expect(a.fitEngine).toBe("rules");
    expect(a.fit.score).not.toBe(99);
  });

  it("strips anything personal from on-device profile facts", async () => {
    const runner: ModelRunner = { json: async () => ({ data: { years: 7, roleFamily: "Mira analytics", skills: ["SQL", "mira.beispiel@example.com"], city: "Berlin" }, where: "LOCAL" }) };
    const { facts } = await extractFacts(CV, runner);
    expect(facts.roleFamily).toBe("");
    expect(facts.skills).toEqual(["SQL"]);
  });
});

describe("local fit scoring relevance", () => {
  const cv = readFileSync(new URL("../../../demo/cv_demo.txt", import.meta.url), "utf8");
  const job = (title: string, description: string) => ({ id: title, sourceId: "web", title, company: "Acme", location: "Berlin", url: "", description, postedAt: 0 });
  const score = (title: string, description: string) => {
    const j = job(title, description);
    return scoreFitLocally(cv, parseJobLocally(j), j).score;
  };

  it("keeps unrelated or empty postings below the match bar", () => {
    expect(score("[Sharin - Test]", "Test")).toBeLessThan(RC_DEFAULTS.minMatchScore);
    expect(score("Account Executive DACH", "Sell our SaaS to mid-market customers. Salesforce, HubSpot.")).toBeLessThan(RC_DEFAULTS.minMatchScore);
    expect(score("Senior Backend Engineer (Go)", "Go, Kubernetes, PostgreSQL, Python, gRPC.")).toBeLessThan(RC_DEFAULTS.minMatchScore);
  });

  it("scores a matching analytics role above the bar", () => {
    expect(score("Senior Data Analyst", "SQL, BigQuery, Python, dbt and Looker dashboards for marketplace KPIs.")).toBeGreaterThanOrEqual(70);
  });
});

describe("local fit scoring evidence", () => {
  const cv = readFileSync(new URL("../../../demo/cv_demo.txt", import.meta.url), "utf8");
  it("doesn't pass a non-analytics role that only mentions SQL", () => {
    const j = { id: "a", sourceId: "web", title: "Business Audit Manager", company: "Acme", location: "Berlin", url: "", description: "Lead internal audits. Basic SQL and Excel.", postedAt: 0 };
    expect(scoreFitLocally(cv, parseJobLocally(j), j).score).toBeLessThan(RC_DEFAULTS.minMatchScore);
  });
});

describe("country-wide locations", () => {
  it("treats 'Germany' as location-flexible when remote is OK", () => {
    const parsed = parseJobLocally({ title: "Senior Data Analyst", company: "FINN", location: "Germany", description: "SQL" });
    const prefs = { ...DEFAULT_PREFERENCES, cities: ["Berlin"], remotePreference: "ok" as const, remoteOk: true };
    expect(checkDealbreakers(parsed, prefs)).toEqual([]);
    expect(checkDealbreakers(parsed, { ...prefs, remotePreference: "no", remoteOk: false }).map((h) => h.rule)).toEqual(["city"]);
  });
});

describe("daily pep talk", () => {
  const now = new Date(2026, 10, 27, 15, 0);
  const app = (applied_on: string | null, status: "applied" | "interviewing" | "offer" | "pre_applied" = "applied") => ({
    id: Math.random().toString(36),
    ...createApplication({ company_name: "Acme", vacancy_title: "Analyst", status, applied_on, now }),
  });

  it("counts today, the week and the streak", () => {
    const apps = [app("2026-11-27"), app("2026-11-27"), app("2026-11-26", "interviewing"), app("2026-11-25", "offer"), app("2026-11-15"), app(null, "pre_applied")];
    expect(dailyStats(apps, now)).toEqual({ today: 2, week: 4, streak: 3, total: 5, interviewing: 1, offers: 1 });
  });

  it("keeps yesterday's streak alive until the day is over", () => {
    expect(dailyStats([app("2026-11-26"), app("2026-11-25")], now).streak).toBe(2);
  });

  it("nudges only after 9pm when nothing was sent today, and respects gender", () => {
    const evening = new Date("2026-11-27T21:05:00");
    const afternoon = new Date("2026-11-27T15:00:00");
    expect(isEvening(evening)).toBe(true);
    expect(isEvening(afternoon)).toBe(false);
    expect(nudgeFor(dailyStats([], evening), "woman", evening)).toMatch(/lovely queen/);
    expect(nudgeFor(dailyStats([], evening), "man", evening)).toMatch(/dear king/);
    expect(nudgeFor(dailyStats([], evening), "unspecified", evening)).toMatch(/^Hey,/);
    expect(nudgeFor(dailyStats([], afternoon), "woman", afternoon)).toBeNull();
    expect(nudgeFor(dailyStats([app("2026-11-27")], evening), "woman", evening)).toBeNull();
  });

  it("builds a Telegram-style day overview", () => {
    const text = buildDayOverview({
      sentToday: 15,
      applied: [{ company: "Techem Energy Services", title: "Senior Performance Analytics Manager" }],
      dismissed: [{ company: "GXO Logistics", title: "Senior Data Scientist", reason: "no hands-on ML modeling to production" }],
      totalApplied: 80,
      joke: "Oat milk went from horse breakfast to café royalty — and you can too.",
    });
    expect(text).toContain("I sent you 15 jobs today, and you applied to 1 of them");
    expect(text).toContain("· Techem Energy Services · Senior Performance Analytics Manager");
    expect(text).toContain("Not for me (1):");
    expect(text).toContain("All-time total: 80 applications");
    expect(text).toContain("Oat milk");
  });

  it("keeps only jobs posted today (user jobs always count)", () => {
    const noon = new Date("2026-11-27T12:00:00");
    expect(isFreshJob({ postedAt: Date.parse("2026-11-27T08:00:00"), postedBy: "ingest" }, noon)).toBe(true);
    expect(isFreshJob({ postedAt: Date.parse("2026-07-01T08:00:00"), postedBy: "ingest" }, noon)).toBe(false);
    expect(isFreshJob({ postedAt: Date.parse("2026-07-01T08:00:00"), postedBy: "user" }, noon)).toBe(true);
  });

  it("keeps the joke prompt free of personal data and cleans model output", () => {
    expect(jokePrompt(dailyStats([app("2026-11-27")], now))).toContain("1 job application today");
    expect(cleanJoke('"The turnip went to Paris, and so can you."\nExtra')).toBe("The turnip went to Paris, and so can you.");
  });
});
