import { describe, expect, it } from "vitest";
import { rejectionReport } from "./rejectionReport.ts";
import { createApplication, emptyStep, type Application } from "./tracker.ts";
import type { JobCardSnapshot } from "./types.ts";

const now = Date.parse("2026-12-09T12:00:00Z");
const day = 86_400_000;
function card(matchScore: number, extra: Partial<JobCardSnapshot> = {}): JobCardSnapshot {
  return {
    jobId: "", sourceId: "", title: "", url: "", company: "", location: "", postedLabel: "Posted ~2 h ago",
    summary: "", missing: "", cvTip: "", hrContact: null, linkedinMessage: "", matchScore, matchBy: "LOCAL", applyUrl: "",
    ...extra,
  };
}
function app(extra: Partial<Application> = {}): Application {
  return {
    ...createApplication({ company_name: "Example", vacancy_title: "Analyst", status: "rejected", now: new Date(now) }),
    id: "a", applied_on: "2026-12-08", ...extra,
  };
}
const report = (apps: Application[]) => rejectionReport(apps, "all history", now);

describe("rejectionReport (period-scoped)", () => {
  it("headers the period and counts applications sent, without Graph insights or 90% filler", () => {
    const apps = [
      app({ id: "r1", company_name: "Acme", vacancy_title: "Data Analyst", job_description: "FinTech" }),
      app({ id: "r2", company_name: "Beta", vacancy_title: "Data Analyst", job_description: "FinTech" }),
      app({ id: "r3", company_name: "Gamma", vacancy_title: "Data Analyst", job_description: "FinTech" }),
      app({ id: "o1", status: "applied", company_name: "OpenCo" }),
    ];
    const text = report(apps);
    expect(text).toContain("**All history**");
    expect(text).toMatch(/3 rejections/);
    expect(text).toMatch(/still open|1 still open/);
    expect(text).toContain("FinTech");
    expect(text).toMatch(/Pattern · 3 of 3 rejections/);
    expect(text).not.toMatch(/Graph insights|90%|many of your rejections|Mira|local graph/i);
  });

  it("last week with 1 rejection excludes all-history themes from the week body", () => {
    const apps = [
      app({ id: "r1", company_name: "Solo", vacancy_title: "Analyst", applied_on: "2026-12-05", job_description: "FinTech" }),
      app({ id: "o1", status: "applied", applied_on: "2026-12-06" }),
      app({ id: "old1", applied_on: "2026-10-01", job_description: "Logistics" }),
      app({ id: "old2", applied_on: "2026-10-02", job_description: "Logistics" }),
      app({ id: "old3", applied_on: "2026-10-03", job_description: "Logistics" }),
    ];
    const week = rejectionReport(apps, "last week", now);
    expect(week).toContain("**Last week** · applications sent Dec 3–Dec 9");
    expect(week).toContain("Only 1 rejection this week");
    expect(week).toContain("**Solo** — Analyst");
    expect(week).toContain("Observation · 1 rejection");
    const beforeContext = week.split("For context")[0];
    expect(beforeContext).not.toContain("Logistics");
    expect(week).toMatch(/For context, across all your applications \(4 rejections\):/);
    expect(week).toMatch(/Pattern · \d of 4 rejections\. This is not a result for the period above/);
    expect(week).not.toMatch(/Graph insights|many of your rejections/i);
  });

  it("last 30 days with 3 shared-industry rejections → Pattern · 3 of N", () => {
    const apps = [1, 2, 3].map(i =>
      app({
        id: `r${i}`,
        company_name: `Co${i}`,
        vacancy_title: "Engineer",
        applied_on: `2026-11-${10 + i}`,
        job_description: "FinTech banking",
      }),
    );
    const month = rejectionReport(apps, "last 30 days", now);
    expect(month).toContain("**Last 30 days**");
    expect(month).toMatch(/FinTech.*Pattern · 3 of 3 rejections/);
    expect(month).not.toContain("90%");
  });

  it("same theme Pattern in all history but Observation in the week when it appears once", () => {
    const apps = [
      app({ id: "w1", applied_on: "2026-12-04", job_description: "FinTech", company_name: "WeekCo" }),
      app({ id: "a1", applied_on: "2026-09-01", job_description: "FinTech" }),
      app({ id: "a2", applied_on: "2026-09-02", job_description: "FinTech" }),
      app({ id: "a3", applied_on: "2026-09-03", job_description: "FinTech" }),
    ];
    const all = rejectionReport(apps, "all history", now);
    expect(all).toMatch(/FinTech.*Pattern · 4 of 4/);
    const week = rejectionReport(apps, "last week", now);
    expect(week).toContain("Only 1 rejection this week");
    expect(week).toContain("Observation · 1 rejection");
    const beforeContext = week.split("For context")[0];
    expect(beforeContext).not.toMatch(/Pattern · 4/);
  });

  it("0 rejections in the period → plain message with open count", () => {
    const apps = [
      app({ id: "o1", status: "applied", applied_on: "2026-12-05" }),
      app({ id: "o2", status: "interviewing", applied_on: "2026-12-06" }),
      app({ id: "old", applied_on: "2026-09-01", job_description: "Software" }),
    ];
    const week = rejectionReport(apps, "last week", now);
    expect(week).toMatch(/No rejections among the applications you sent last week/);
    expect(week).toMatch(/2 applications are still open/);
    expect(week).not.toContain("Software");
  });

  it("undated applications count only in All history and mentions how many were left out", () => {
    const apps = [
      app({ id: "dated", applied_on: "2026-12-05", job_description: "FinTech" }),
      app({ id: "undated", applied_on: null, status_history: [], updated_at: new Date(now).toISOString(), job_description: "FinTech" }),
      app({ id: "undated2", applied_on: null, status_history: [], updated_at: new Date(now).toISOString(), job_description: "FinTech" }),
    ];
    const week = rejectionReport(apps, "last week", now);
    expect(week).toContain("Only 1 rejection this week");
    expect(week).toMatch(/2 undated applications were left out/);
    const all = report(apps);
    expect(all).toMatch(/3 rejections/);
  });

  it("includes timing when dates exist; omits empty timing filler when they do not", () => {
    const withDates = rejectionReport([
      app({ card: card(85, { publishedAt: now - 2 * day }), appliedAt: now, applied_on: "2026-12-09" }),
      app({ id: "b", card: card(85, { publishedAt: now - 4 * day }), appliedAt: now, applied_on: "2026-12-09", company_name: "Other" }),
      app({ id: "c", status: "offer", card: card(90, { publishedAt: now - day }), appliedAt: now, applied_on: "2026-12-09" }),
    ], "last week", now);
    expect(withDates).toMatch(/after posting/);

    const noDates = rejectionReport([
      app({ id: "r1", applied_on: "2026-12-05" }),
      app({ id: "r2", applied_on: "2026-12-06", company_name: "Two" }),
    ], "last week", now);
    expect(noDates).not.toMatch(/aren’t enough saved dates|Timing/i);
  });

  it("notes interview feedback without inventing reasons", () => {
    const technical = { ...emptyStep(1), short_name: "Technical round", status: "failed" as const, interview_notes: "I ran out of time." };
    const text = rejectionReport([
      app({ id: "a", interview_steps: [technical], job_description: "Logistics" }),
      app({ id: "b", interview_steps: [technical], job_description: "Logistics", company_name: "B" }),
    ], "all history", now);
    expect(text).toContain("Logistics");
    expect(text).toMatch(/I ran out of time/);
    expect(text).not.toMatch(/ATS|Kafka|Graph insights/i);
  });
});
