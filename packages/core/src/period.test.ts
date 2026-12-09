import { describe, expect, it } from "vitest";
import { computeInsightsFromEvidence, type RejectionEvidenceRow } from "./graph/insights.ts";
import { computeInsightsForPeriod, filterEvidenceByPeriod } from "./graph/insights.ts";
import {
  applicationAppliedDay,
  dayInPeriod,
  filterApplicationsByPeriod,
  periodWindow,
} from "./period.ts";
import { computePeriodInsightsFromApplications, rejectionEvidenceFromApplications } from "./periodEvidence.ts";
import { createApplication, type Application } from "./tracker.ts";

const now = Date.parse("2026-12-09T12:00:00Z");
const dayMs = 86_400_000;

function app(extra: Partial<Application> = {}): Application {
  return {
    ...createApplication({ company_name: "Example", vacancy_title: "Analyst", status: "rejected", now: new Date(now) }),
    id: "a",
    applied_on: "2026-12-08",
    ...extra,
  };
}

function row(partial: Partial<RejectionEvidenceRow> & Pick<RejectionEvidenceRow, "rejectionId" | "applicationId">): RejectionEvidenceRow {
  return {
    stageId: null,
    stage: null,
    roleFamilyId: null,
    roleFamily: null,
    industryId: null,
    industry: null,
    topicIds: [],
    gapIds: [],
    noteCount: 0,
    appliedDay: null,
    ...partial,
  };
}

describe("periodWindow / applied-date rule", () => {
  it("matches rejectionReport week and month windows (UTC days)", () => {
    const week = periodWindow("last week", now);
    expect(week.title).toBe("Last week");
    expect(week.sentLabel).toBe("applications sent Dec 3–Dec 9");
    expect(week.fromDay).toBe(week.toDay! - 6);
    const month = periodWindow("last 30 days", now);
    expect(month.sentLabel).toBe("applications sent Nov 10–Dec 9");
    expect(periodWindow("all history", now).fromDay).toBeNull();
  });

  it("counts undated only in all history; same filter as tracker", () => {
    const set = [
      app({ id: "w", applied_on: "2026-12-03" }),
      app({ id: "old", applied_on: "2026-11-01" }),
      app({ id: "undated", applied_on: undefined, status_history: [], updated_at: new Date(now).toISOString() }),
      app({ id: "open", status: "applied", applied_on: "2026-12-05" }),
    ];
    const week = filterApplicationsByPeriod(set, "last week", now);
    expect(week.inPeriod.map((a) => a.id).sort()).toEqual(["open", "w"]);
    expect(week.undatedExcluded).toBe(1);
    const all = filterApplicationsByPeriod(set, "all history", now);
    expect(all.inPeriod.map((a) => a.id).sort()).toEqual(["old", "open", "undated", "w"]);
    expect(applicationAppliedDay(set[0]!)).toBe(Math.floor(Date.parse("2026-12-03T12:00:00Z") / dayMs));
  });
});

describe("period-scoped insights", () => {
  it("recomputes levels inside the period (Pattern in all history → Observation in the week)", () => {
    const industry = "ind_fintech";
    const rows: RejectionEvidenceRow[] = [
      row({
        rejectionId: "r1",
        applicationId: "a1",
        industryId: industry,
        industry: "FinTech",
        appliedDay: Math.floor(Date.parse("2026-12-08T12:00:00Z") / dayMs),
      }),
      row({
        rejectionId: "r2",
        applicationId: "a2",
        industryId: industry,
        industry: "FinTech",
        appliedDay: Math.floor(Date.parse("2026-11-01T12:00:00Z") / dayMs),
      }),
      row({
        rejectionId: "r3",
        applicationId: "a3",
        industryId: industry,
        industry: "FinTech",
        appliedDay: Math.floor(Date.parse("2026-10-15T12:00:00Z") / dayMs),
      }),
    ];
    const all = computeInsightsFromEvidence("u1", rows);
    const fintechAll = all.find((i) => i.dimension === "industry" && i.label === "FinTech");
    expect(fintechAll?.level).toBe("pattern");
    expect(fintechAll?.evidenceCount).toBe(3);

    const weekRows = filterEvidenceByPeriod(rows, "last week", now);
    expect(weekRows).toHaveLength(1);
    const week = computeInsightsForPeriod("u1", rows, "last week", now);
    // Single rejection: industry clusters need ≥2, so no FinTech theme in the week.
    expect(week.every((i) => i.label !== "FinTech" || i.evidenceCount === 1)).toBe(true);
    expect(week.some((i) => i.dimension === "industry" && i.label === "FinTech")).toBe(false);
  });

  it("builds evidence from tracker apps without a graph", () => {
    const apps = [
      app({
        id: "a1",
        company_name: "Acme Fintech",
        vacancy_title: "Data Analyst",
        applied_on: "2026-12-08",
        job_description: "FinTech payments",
        card: {
          jobId: "",
          sourceId: "",
          title: "",
          url: "",
          company: "",
          location: "",
          postedLabel: "",
          summary: "",
          missing: "",
          cvTip: "",
          hrContact: null,
          linkedinMessage: "",
          matchScore: 80,
          matchBy: "LOCAL",
          applyUrl: "",
          missingSkills: ["dbt"],
        },
      }),
      app({
        id: "a2",
        company_name: "Beta Fintech",
        vacancy_title: "Data Analyst",
        applied_on: "2026-12-07",
        job_description: "FinTech banking",
      }),
      app({
        id: "a3",
        company_name: "Gamma Fintech",
        vacancy_title: "Data Analyst",
        applied_on: "2026-12-06",
        job_description: "FinTech lending",
      }),
    ];
    const evidence = rejectionEvidenceFromApplications(apps);
    expect(evidence).toHaveLength(3);
    expect(evidence.every((e) => e.appliedDay != null)).toBe(true);
    const { insights, rejectedInPeriod } = computePeriodInsightsFromApplications("u1", apps, "last week", now);
    expect(rejectedInPeriod).toHaveLength(3);
    const industry = insights.find((i) => i.dimension === "industry");
    expect(industry?.level).toBe("pattern");
    expect(industry?.evidenceCount).toBe(3);
  });

  it("dayInPeriod matches periodWindow bounds", () => {
    const w = periodWindow("last week", now);
    expect(dayInPeriod(w.fromDay, "last week", now)).toBe(true);
    expect(dayInPeriod(w.toDay, "last week", now)).toBe(true);
    expect(dayInPeriod((w.fromDay ?? 0) - 1, "last week", now)).toBe(false);
    expect(dayInPeriod(null, "last week", now)).toBe(false);
    expect(dayInPeriod(null, "all history", now)).toBe(true);
  });
});
