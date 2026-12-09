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

describe("rejectionReport", () => {
  it("sets aside low scores; distinguishes real zero, legacy placeholders and invalid scores", () => {
    const apps = [card(39), card(0, { hasFit: true }), card(40), card(79), card(80), card(100),
      card(0), card(90, { hasFit: false }), card(101), card(NaN)].map(c => app({ card: c }));
    const text = report(apps);
    expect(text).toContain("## Snapshot");
    expect(text).toContain("## What stood out");
    expect(text).toContain("## Timing");
    expect(text).toContain("## What to do next");
    expect(text).toContain("**10 rejections**");
    expect(text).toContain("set aside **2** below 40% fit: the average was **20%**, compared with **75%**");
    expect(text).toContain("**2** scored 80% or higher");
    expect(text).toContain("4 rejections have no saved fit score");
    expect(text).toContain("2 with no interview recorded");
    expect(text).toContain("**90%** as a Soarli target when choosing roles, not an employer cutoff");
    expect(text).not.toMatch(/n=\d|UTC|paths without a rejection/i);
  });

  it("counts distinct high-fit gap records and common strengths on non-rejected progress paths", () => {
    const rejected = [
      app({ card: card(80, { missingSkills: ["dbt", "DBT", "Excel"] }) }),
      app({ card: card(91, { missing: "dbt (required); Airflow (nice to have)" }) }),
      ...[20, 70].map(n => app({ card: card(n, { missingSkills: ["Excel"] }) })),
    ];
    const progress = [
      app({ status: "interviewing", card: card(90, { matchedSkills: ["SQL", "sql"] }), job_description: "Mobility" }),
      app({ status: "offer", card: card(80, { summary: "Posted recently. Senior track fits: SQL, Python. English role." }), job_description: "Mobility" }),
    ];
    const text = report([...rejected, ...progress]);
    expect(text).toContain("high-fit rejected applications had recurring CV gaps: **dbt** in 2 postings");
    expect(text).not.toMatch(/Excel|Airflow|Python/);
    expect(text).toContain("Your CV showed **SQL** repeatedly");
    expect(text).toContain("Look for more roles in **Mobility**");
  });

  it("uses explicit legacy gap/strength templates; structured empty arrays supersede legacy prose", () => {
    const old = card(0, { summary: "Senior track fits: SQL.", missing: "dbt, Excel not shown on CV" });
    const text = report([app({ card: old }), app({ card: old }), app({ card: { ...old, matchedSkills: [], missingSkills: [] } })]);
    expect(text).toContain("3 rejections have no saved fit score");
    expect(text).toContain("recurring CV gaps: **dbt** in 2 postings and **Excel** in 2 postings");
    expect(text).toContain("Keep your **SQL** example visible: it matched 2 postings");
  });

  it("uses application-day cohorts for both groups, including the first UTC day but not earlier or undated applications", () => {
    const r = (date: string | null, extra: Partial<Application> = {}) => app({
      applied_on: date, status_history: [], updated_at: new Date(now).toISOString(), ...extra,
    });
    const set = [r("2026-12-03"), r("2026-12-02"), r("2026-11-10"), r("2026-11-09"), r(null), r("2026-12-10"),
      r(null, { appliedAt: now }), r(null, { status_history: [{ id: "", from_status: null, to_status: "applied", changed_at: "2026-12-03T00:05:00Z", note: "" }] }),
      r("2026-12-01", { status: "offer", job_description: "FinTech" })];
    const weekly = rejectionReport(set, "last week", now);
    expect(weekly).toContain("**3 rejections** among applications sent Dec 3–Dec 9");
    expect(weekly).not.toContain("FinTech");
    const monthly = rejectionReport(set, "last 30 days", now);
    expect(monthly).toContain("**5 rejections** among applications sent Nov 10–Dec 9");
    expect(monthly).toContain("Look for more roles in **FinTech**");
    expect(report(set)).toContain("**7 rejections**");
  });

  it("compares median calendar-day lag only for valid date pairs, never deriving dates from relative labels or edits", () => {
    const text = report([
      app({ card: card(85, { publishedAt: now - 9 * day }), appliedAt: now }),
      app({ card: card(85, { publishedAt: now - 8 * day }) }), // applied Dec 8: lag 7
      app({ card: card(85, { publishedAt: now + 1 }), appliedAt: now }),
      app({ card: card(85) }),
      app({ status: "offer", card: card(90, { publishedAt: now - day }), appliedAt: now }),
    ]);
    expect(text).toContain("For 2 high-fit rejections with saved dates, the median was 8 days after posting; for 1 high-fit application that reached an interview or offer, it was 1 day");
    expect(report([app({ card: card(99) })])).toContain("aren’t enough saved dates");
    // Card.postedAt (frozen from the job when applying in Soarli) is enough when publishedAt is missing.
    expect(report([
      app({ card: card(85, { postedAt: now - 4 * day }), appliedAt: now }),
      app({ status: "offer", card: card(90, { postedAt: now - day }), appliedAt: now }),
    ])).toContain("you applied 96 hours after posting; for 1 high-fit application that reached an interview or offer, it was 24 hours");
  });

  it("compares exact hours when possible and retains evidence for medium-score records", () => {
    const hour = 3_600_000;
    const timed = (n: number, h: number) => app({ card: card(n, { publishedAt: now - h * hour, missingSkills: ["Looker"] }), appliedAt: now });
    const text = report([timed(60, 144), timed(70, 90), timed(90, 10), { ...timed(84, 5), status: "offer" },
      { ...timed(65, 80), status: "interviewing" }]);
    expect(text).toContain("For the 80%+ matches: 1 with no interview recorded");
    expect(text).toContain("recurring CV gaps: **Looker** in 3 postings");
    expect(text).toContain("you applied 10 hours after posting; for 1 high-fit application that reached an interview or offer, it was 5 hours");
    expect(text).not.toMatch(/90 hours|80 hours/);
    expect(report([timed(90, 10)])).toContain("10 hours after posting. There’s no comparable interview or offer timing");
    expect(report([app(), timed(60, 144), app({ card: card(90) })])).toContain("For 1 rejection with saved dates, you applied 144 hours");
  });

  it("uses sparse stage and industry evidence without inventing missing skills, strengths or reasons", () => {
    const technical = { ...emptyStep(1), short_name: "Technical round", status: "failed" as const, interview_notes: "I ran out of time." };
    const a = app({ interview_steps: [technical], job_description: "Logistics", required_skills: ["Kafka"] });
    const planned = app({ interview_steps: [{ ...emptyStep(1), short_name: "Planned panel" }] });
    const apps = [a, { ...a, id: "b" }, planned];
    const before = structuredClone(apps);
    const text = report(apps);
    expect(text).toContain("2 with “Technical round” as the last recorded step and 1 with no interview recorded");
    expect(text).toContain("notes on 2 unsuccessful rounds say: “I ran out of time.”");
    expect(text).toContain("**Logistics** appeared in 2 rejected postings");
    expect(text).not.toMatch(/ATS|Kafka|Planned panel|repeatedly|Recurring CV gaps/i);
    expect(apps).toEqual(before);
  });

  it("handles all-low and no-rejection histories without drawing diagnostic conclusions", () => {
    const low = app({ card: card(30, { missingSkills: ["Excel"] }), job_description: "Software" });
    expect(report([low, low])).not.toMatch(/Excel|Software|recorded stage/);
    expect(report([app({ status: "applied" })])).toContain("no rejections to review");
  });

  it("keeps one successful example and one-sided timing even when every rejection is low fit", () => {
    const text = report([app({ card: card(15), job_description: "FinTech" }), app({
      status: "offer", company_name: "Volt", job_description: "Energy", appliedAt: now,
      card: card(82, { publishedAt: now - 7 * 3_600_000, matchedSkills: ["Python"] }),
    })]);
    expect(text).toContain("you applied 7 hours after posting");
    expect(text).toContain("One example: your application to **Volt** reached an interview or offer with **Python** marked as a match");
    expect(text).toContain("Look for more roles in **Energy**");
    expect(text).not.toMatch(/FinTech|repeatedly|80%\+ matches/);
  });
});
