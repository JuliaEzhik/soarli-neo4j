import { describe, expect, it } from "vitest";
import { computeInsightsFromEvidence, type RejectionEvidenceRow } from "./graph/insights.ts";
import { computeInsightsForPeriod, filterEvidenceByPeriod } from "./graph/insights.ts";
import {
  applicationAppliedDay,
  calendarDay,
  dayInPeriod,
  filterApplicationsByPeriod,
  isPeriodFollowUp,
  parsePeriod,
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

describe("parsePeriod (shared EN/DE)", () => {
  it("maps week / month / overall phrases to ReviewPeriod", () => {
    expect(parsePeriod("Last week")).toBe("last week");
    expect(parsePeriod("this week")).toBe("last week");
    expect(parsePeriod("the week")).toBe("last week");
    expect(parsePeriod("past week")).toBe("last week");
    expect(parsePeriod("7 days")).toBe("last week");
    expect(parsePeriod("diese Woche")).toBe("last week");
    expect(parsePeriod("letzte Woche")).toBe("last week");

    expect(parsePeriod("Last 30 days")).toBe("last 30 days");
    expect(parsePeriod("this month")).toBe("last 30 days");
    expect(parsePeriod("and for the month?")).toBe("last 30 days");
    expect(parsePeriod("and this month?")).toBe("last 30 days");
    expect(parsePeriod("past month")).toBe("last 30 days");
    expect(parsePeriod("30 days")).toBe("last 30 days");
    expect(parsePeriod("und im letzten Monat?")).toBe("last 30 days");
    expect(parsePeriod("diesen Monat")).toBe("last 30 days");

    expect(parsePeriod("All history")).toBe("all history");
    expect(parsePeriod("and overall?")).toBe("all history");
    expect(parsePeriod("insgesamt")).toBe("all history");
    expect(parsePeriod("everything")).toBe("all history");
    expect(parsePeriod("alles zusammen")).toBe("all history");

    // Not review periods: scheduling / casual / embedded "everything".
    expect(parsePeriod("next month")).toBeNull();
    expect(parsePeriod("next week")).toBeNull();
    expect(parsePeriod("nächsten Monat")).toBeNull();
    expect(parsePeriod("Ist alles gut?")).toBeNull();
    expect(parsePeriod("show me everything I applied to")).toBeNull();
    expect(parsePeriod("my Siemens interview moved to next month")).toBeNull();
  });

  it("isPeriodFollowUp only for elliptical / bare period switches", () => {
    expect(isPeriodFollowUp("and this month?")).toBe(true);
    expect(isPeriodFollowUp("and for the month?")).toBe(true);
    expect(isPeriodFollowUp("und im letzten Monat?")).toBe(true);
    expect(isPeriodFollowUp("and overall?")).toBe(true);
    expect(isPeriodFollowUp("Last week")).toBe(true);
    expect(isPeriodFollowUp("what about last week?")).toBe(true);

    expect(isPeriodFollowUp("my Siemens interview moved to next month")).toBe(false);
    expect(isPeriodFollowUp("Ist alles gut?")).toBe(false);
    expect(isPeriodFollowUp("show me everything I applied to")).toBe(false);
    // New focus ask — may still parse a period elsewhere, but is not a follow-up switch.
    expect(isPeriodFollowUp("what should I focus on this month?")).toBe(false);
  });
});

describe("periodWindow / applied-date rule", () => {
  it("matches rejectionReport week and month windows (local calendar days)", () => {
    const week = periodWindow("last week", now, "UTC");
    expect(week.title).toBe("Last week");
    expect(week.sentLabel).toBe("applications sent Dec 3–Dec 9");
    expect(week.fromDay).toBe(week.toDay! - 6);
    const month = periodWindow("last 30 days", now, "UTC");
    expect(month.sentLabel).toBe("applications sent Nov 10–Dec 9");
    expect(periodWindow("all history", now, "UTC").fromDay).toBeNull();
  });

  it("calendarDay uses the device timezone so early-morning local stays on that day", () => {
    // 00:30 in Berlin on 9 Dec is still 9 Dec locally, even though UTC is still 8 Dec.
    const berlinEarly = Date.parse("2026-12-08T23:30:00Z");
    expect(calendarDay(berlinEarly, "Europe/Berlin")).toBe(calendarDay(Date.parse("2026-12-09T12:00:00Z"), "Europe/Berlin"));
    expect(calendarDay(berlinEarly, "UTC")).toBe(calendarDay(Date.parse("2026-12-08T12:00:00Z"), "UTC"));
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
