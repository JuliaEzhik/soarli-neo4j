import { describe, expect, it } from "vitest";
import { changeStatus, createApplication, emptyStep, type Application } from "../tracker.ts";
import { openNodeGraph } from "./nodeDriver.ts";
import { whatWentWrong } from "./queries.ts";
import { applySchema, runOrThrow } from "./session.ts";
import { isNoResponse, syncUserApplications } from "./sync.ts";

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
});
