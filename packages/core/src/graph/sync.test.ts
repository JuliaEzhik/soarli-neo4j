import { describe, expect, it } from "vitest";
import { skillId } from "../agents/ids.ts";
import { changeStatus, createApplication, emptyStep, type Application } from "../tracker.ts";
import { openNodeGraph } from "./nodeDriver.ts";
import { reviewFactors, whatToLearnNext, whatWentWrong } from "./queries.ts";
import { applySchema, runOrThrow } from "./session.ts";
import { buildLearningFeedbackDoc } from "../agents/learningFeedback.ts";
import { isNoResponse, seedVerifiedCatalogueCourses, syncLearningFeedback, syncRevealedGap, syncUserApplications } from "./sync.ts";

function app(partial: Partial<Application> & Pick<Application, "id" | "company_name" | "vacancy_title">): Application {
  return {
    ...createApplication({
      company_name: partial.company_name,
      vacancy_title: partial.vacancy_title,
      status: partial.status ?? "applied",
      applied_on: partial.applied_on ?? "2026-11-01",
    }),
    ...partial,
  } as Application;
}

describe("isNoResponse", () => {
  it("flags stale applied apps after 4 weeks, never rejected ones", () => {
    const now = new Date("2026-12-09T12:00:00");
    const stale = app({ id: "a1", company_name: "Acme", vacancy_title: "Analyst", status: "applied", applied_on: "2026-10-01" });
    const fresh = app({ id: "a2", company_name: "Acme", vacancy_title: "PM", status: "applied", applied_on: "2026-12-01" });
    const rejected = changeStatus(stale, "rejected", { date: "2026-10-20", now });
    expect(isNoResponse(stale, now)).toBe(true);
    expect(isNoResponse(fresh, now)).toBe(false);
    expect(isNoResponse(rejected, now)).toBe(false);
  });
});

describe("syncUserApplications", () => {
  it("reads industry and role for open as well as rejected applications, scoped by owner and review IDs", async () => {
    const session = openNodeGraph({ uri: ":memory:" });
    try {
      await applySchema(session);
      const apps = ["sent", "rejected", "outside"].map(id => app({
        id, company_name: "ACME Software", vacancy_title: "Data Analyst",
        status: id === "rejected" ? "rejected" : "applied",
      }));
      await syncUserApplications(session, { userId: "owner", applications: apps, now: new Date() });
      const ids = ["sent", "rejected"];
      const { rows } = await runOrThrow(session, reviewFactors("owner", ids));
      expect(rows.map(r => r.applicationId).sort()).toEqual([...ids].sort());
      for (const row of rows) expect(row).toMatchObject({ industries: ["Software"], roles: ["Data & Analytics"] });
      expect((await runOrThrow(session, reviewFactors("other", ids))).rows).toHaveLength(0);
    } finally { session.close?.(); }
  });
  it("stores appliedAt and job posted time from the application card on Application and Job nodes", async () => {
    const session = openNodeGraph({ uri: ":memory:" });
    try {
      await applySchema(session);
      const appliedAt = Date.parse("2026-12-09T14:06:00Z");
      const postedAt = Date.parse("2026-12-08T08:00:00Z");
      const publishedAt = Date.parse("2026-12-08T07:30:00Z");
      const timed = app({
        id: "app_timed",
        company_name: "Acme",
        vacancy_title: "Analyst",
        status: "applied",
        applied_on: "2026-12-09",
        appliedAt,
        card: {
          jobId: "job_1", sourceId: "greenhouse", title: "Analyst", url: "", company: "Acme", location: "",
          postedLabel: "Posted ~1 day ago", postedAt, publishedAt, summary: "", missing: "", cvTip: "",
          hrContact: null, linkedinMessage: "", matchScore: 80, matchBy: "LOCAL", applyUrl: "",
        },
      });
      await syncUserApplications(session, { userId: "user_mira", applications: [timed], now: new Date(appliedAt) });
      const row = await runOrThrow(session, {
        name: "test.timing",
        cypher: `
MATCH (a:Application {id: 'app_timed'})-[:FOR]->(j:Job)
RETURN a.appliedAt AS appliedAt, a.jobPostedAt AS jobPostedAt, j.postedAt AS postedAt, j.publishedAt AS publishedAt
`,
      });
      expect(row.rows[0]).toMatchObject({ appliedAt, jobPostedAt: publishedAt, postedAt, publishedAt });
    } finally {
      session.close?.();
    }
  });

  it("mirrors apps, marks no_response, creates rejection + observation insight", async () => {
    const session = openNodeGraph({ uri: ":memory:" });
    try {
      await applySchema(session);
      const now = new Date("2026-12-09T12:00:00");

      let rejected = app({
        id: "app_rej",
        company_name: "Siemens AG",
        vacancy_title: "Data Analyst",
        status: "applied",
        applied_on: "2026-11-01",
        required_skills: ["SQL", "dbt"],
      });
      rejected = changeStatus(rejected, "rejected", { date: "2026-11-10", now });

      const ghost = app({
        id: "app_ghost",
        company_name: "Kranich Delivery",
        vacancy_title: "Product Analyst",
        status: "applied",
        applied_on: "2026-10-01",
      });

      const withSteps = app({
        id: "app_tech",
        company_name: "Acme Fintech",
        vacancy_title: "Analytics Engineer",
        status: "interviewing",
        applied_on: "2026-11-20",
        interview_steps: [
          {
            ...emptyStep(1),
            id: "s1",
            short_name: "Technical Interview",
            title: "Technical Interview",
            interview_notes: "Struggled with window functions in SQL.",
            status: "failed",
          },
        ],
      });
      const techRejected = changeStatus(withSteps, "rejected", { date: "2026-12-01", now });

      const result = await syncUserApplications(session, {
        userId: "user_mira",
        userName: "Mira Beispiel",
        applications: [rejected, ghost, techRejected],
        skills: [{ name: "Python", level: 2 }],
        now,
      });

      expect(result.applications).toBe(3);
      expect(result.rejections).toBe(2);
      expect(result.wrote).toContain("merge.application");
      expect(result.wrote).toContain("insight.recompute");
      expect(result.insights.some((i) => i.level === "observation" || i.level === "possible_pattern")).toBe(true);

      const statuses = await runOrThrow(session, {
        name: "test.statuses",
        cypher: `MATCH (a:Application) RETURN a.id AS id, a.status AS status ORDER BY id`,
      });
      const byId = Object.fromEntries(statuses.rows.map((r) => [String(r.id), String(r.status)]));
      expect(byId.app_ghost).toBe("no_response");
      expect(byId.app_rej).toBe("rejected");
      expect(byId.app_tech).toBe("rejected");

      const rejCount = await runOrThrow(session, {
        name: "test.rej",
        cypher: `MATCH (r:Rejection) RETURN count(r) AS n`,
      });
      expect(rejCount.rows[0]?.n).toBe(2);

      const notes = await runOrThrow(session, {
        name: "test.notes",
        cypher: `MATCH (n:Note) RETURN count(n) AS n`,
      });
      expect(Number(notes.rows[0]?.n)).toBeGreaterThanOrEqual(1);

      const ww = await runOrThrow(session, whatWentWrong({ userId: "user_mira" }));
      expect(ww.rows.length).toBeGreaterThanOrEqual(1);
      expect(ww.rows.every((r) => typeof r.text === "string")).toBe(true);
    } finally {
      session.close?.();
    }
  });

  it("seeds catalogue courses for gap ids; whatToLearnNext returns rows once a possible_pattern+ exists", async () => {
    const session = openNodeGraph({ uri: ":memory:" });
    try {
      await applySchema(session);
      const now = new Date("2026-12-09T12:00:00");
      const sql = skillId("SQL");
      const mk = (id: string, company: string) => {
        const a = app({
          id,
          company_name: company,
          vacancy_title: "Data Analyst",
          status: "applied",
          applied_on: "2026-11-01",
        });
        return changeStatus(a, "rejected", { date: "2026-11-15", now });
      };
      const apps = [mk("app_a", "Acme"), mk("app_b", "Beta")];

      // Observation-only: one rejection + courses seeded → whatToLearnNext empty (needs possible_pattern+).
      const one = await syncUserApplications(session, {
        userId: "user_real",
        userName: "Real User",
        applications: [apps[0]!],
        gapIds: [sql],
        now,
      });
      expect(one.wrote).toContain("merge.course");
      await syncRevealedGap(session, "app_a", { id: sql, text: "SQL", kind: "skill" }, "test");
      const obsOnly = await runOrThrow(session, whatToLearnNext({ userId: "user_real" }));
      expect(obsOnly.rows).toHaveLength(0);

      // Two same-stage rejections + revealed SQL → possible_pattern and courses linked.
      const two = await syncUserApplications(session, {
        userId: "user_real",
        userName: "Real User",
        applications: apps,
        gapIds: [sql],
        now,
      });
      expect(two.insights.some((i) => i.level === "possible_pattern" || i.level === "pattern")).toBe(true);
      await syncRevealedGap(session, "app_a", { id: sql, text: "SQL", kind: "skill" }, "test");
      await syncRevealedGap(session, "app_b", { id: sql, text: "SQL", kind: "skill" }, "test");
      const { recomputeInsights } = await import("./insights.ts");
      await recomputeInsights(session, "user_real");

      const learn = await runOrThrow(session, whatToLearnNext({ userId: "user_real" }));
      expect(learn.rows.length).toBeGreaterThan(0);
      expect(learn.rows.every((r) => typeof r.title === "string" && String(r.title).length > 0)).toBe(true);
      expect(learn.rows.every((r) => r.insightLevel === "possible_pattern" || r.insightLevel === "pattern")).toBe(true);
      expect(learn.rows.some((r) => String(r.url ?? "").startsWith("https://"))).toBe(true);

      const again = await seedVerifiedCatalogueCourses(session, [sql]);
      expect(again).toBeGreaterThan(0);
    } finally {
      session.close?.();
    }
  });

  it("mirrors learningFeedback as User-[:RATED]->Course and LearningFeedback-[:ABOUT_GAP]", async () => {
    const session = openNodeGraph({ uri: ":memory:" });
    try {
      await applySchema(session);
      const sql = skillId("SQL");
      await seedVerifiedCatalogueCourses(session, [sql]);
      const doc = buildLearningFeedbackDoc({
        uid: "user_real",
        planId: "plan_x",
        gapIds: [sql],
        gapLabels: ["SQL"],
        resourceIds: ["sqlbolt"],
        formats: ["course"],
        rating: "not_helpful",
        reason: "too_long",
        source: "chip",
        now: 42,
      });
      await syncLearningFeedback(session, "user_real", doc);

      const rated = await runOrThrow(session, {
        name: "test.rated",
        cypher: `
MATCH (u:User {id: 'user_real'})-[r:RATED]->(c:Course {id: 'course_sqlbolt'})
RETURN r.rating AS rating, r.reason AS reason, r.at AS at, c.id AS courseId
`,
      });
      expect(rated.rows[0]).toMatchObject({ rating: "not_helpful", reason: "too_long", at: 42, courseId: "course_sqlbolt" });

      const about = await runOrThrow(session, {
        name: "test.aboutGap",
        cypher: `
MATCH (f:LearningFeedback {id: $id})-[:ABOUT_GAP]->(g:Skill {id: $gid})
RETURN f.rating AS rating, g.id AS gapId
`,
        params: { id: doc.id, gid: sql },
      });
      expect(about.rows[0]).toMatchObject({ rating: "not_helpful", gapId: sql });
    } finally {
      session.close?.();
    }
  });
});
