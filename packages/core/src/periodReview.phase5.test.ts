/**
 * Phase 5 checklist for period-scoped rejection review.
 */
import { describe, expect, it } from "vitest";
import { rejectionReport } from "./rejectionReport.ts";
import { periodWindow } from "./period.ts";
import { computePeriodInsightsFromApplications } from "./periodEvidence.ts";
import { createApplication, type Application } from "./tracker.ts";

const now = Date.parse("2026-12-09T12:00:00Z");

function app(extra: Partial<Application> = {}): Application {
  return {
    ...createApplication({ company_name: "Example", vacancy_title: "Analyst", status: "rejected", now: new Date(now) }),
    id: "a",
    applied_on: "2026-12-08",
    ...extra,
  };
}

const FORBIDDEN = /Graph insights|many of your rejections|a couple of times|\bMira\b|local graph|load the demo/i;

describe("period review Phase 5 checklist", () => {
  const apps = [
    app({ id: "w1", company_name: "WeekCo", applied_on: "2026-12-05", job_description: "FinTech" }),
    app({ id: "o1", status: "applied", applied_on: "2026-12-06" }),
    app({ id: "o2", status: "applied", applied_on: "2026-12-07" }),
    app({ id: "old1", applied_on: "2026-10-01", job_description: "Logistics" }),
    app({ id: "old2", applied_on: "2026-10-02", job_description: "Logistics" }),
    app({ id: "old3", applied_on: "2026-10-03", job_description: "Logistics" }),
  ];

  it("last week with 1 rejection is Observation-only; all-history Patterns stay in labelled context", () => {
    const week = rejectionReport(apps, "last week", now);
    const all = rejectionReport(apps, "all history", now);
    expect(week).toContain("Only 1 rejection this week");
    expect(week).toContain("Observation · 1 rejection");
    expect(all).toMatch(/Pattern · \d of \d rejections/);
    const body = week.split("For context")[0];
    expect(body).not.toContain("Logistics");
    expect(week).toMatch(/For context[\s\S]*This is not a result for the period above/);
    expect(week).not.toMatch(FORBIDDEN);
    expect(all).not.toMatch(FORBIDDEN);
  });

  it("last 30 days with 3 shared-industry rejections recomputes Pattern inside the month", () => {
    const monthApps = [1, 2, 3].map((i) =>
      app({
        id: `m${i}`,
        company_name: `M${i}`,
        applied_on: `2026-11-${14 + i}`,
        job_description: "FinTech banking",
      }),
    );
    const text = rejectionReport(monthApps, "last 30 days", now);
    expect(text).toMatch(/FinTech.*Pattern · 3 of 3 rejections/);
    expect(text).not.toMatch(FORBIDDEN);
  });

  it("Pattern in all history becomes Observation when the theme appears once in the week", () => {
    const set = [
      app({ id: "w1", applied_on: "2026-12-04", job_description: "FinTech", company_name: "One" }),
      app({ id: "a1", applied_on: "2026-09-01", job_description: "FinTech" }),
      app({ id: "a2", applied_on: "2026-09-02", job_description: "FinTech" }),
      app({ id: "a3", applied_on: "2026-09-03", job_description: "FinTech" }),
    ];
    expect(rejectionReport(set, "all history", now)).toMatch(/FinTech.*Pattern · 4 of 4/);
    const week = rejectionReport(set, "last week", now);
    expect(week).toContain("Only 1 rejection this week");
    expect(week.split("For context")[0]).not.toMatch(/Pattern · 4/);
  });

  it("0 rejections → plain message with open count; undated only in All history", () => {
    const openOnly = [
      app({ id: "o1", status: "applied", applied_on: "2026-12-05" }),
      app({ id: "o2", status: "interviewing", applied_on: "2026-12-06" }),
    ];
    const zero = rejectionReport(openOnly, "last week", now);
    expect(zero).toMatch(/No rejections among the applications you sent last week/);
    expect(zero).toMatch(/2 applications are still open/);
    expect(zero).not.toMatch(FORBIDDEN);

    const withUndated = [
      app({ id: "d1", applied_on: "2026-12-05", job_description: "FinTech" }),
      app({ id: "u1", applied_on: null, status_history: [], updated_at: new Date(now).toISOString() }),
    ];
    const week = rejectionReport(withUndated, "last week", now);
    expect(week).toMatch(/1 undated application was left out/);
    expect(rejectionReport(withUndated, "all history", now)).toMatch(/2 rejections/);
  });

  it("shared periodWindow matches tracker filter and insight recompute bounds", () => {
    const w = periodWindow("last week", now);
    const { rejectedInPeriod, insights } = computePeriodInsightsFromApplications("u", apps, "last week", now);
    expect(w.sentLabel).toBe("applications sent Dec 3–Dec 9");
    expect(rejectedInPeriod).toHaveLength(1);
    expect(insights.every((i) => i.evidenceCount <= 1 || i.level === "observation")).toBe(true);
  });
});
