import { describe, expect, it } from "vitest";
import { changeStatus, createApplication, type Application } from "./tracker.ts";
import {
  buildIndustryBreakdown,
  explainLastAnswer,
  formatIndustryBreakdown,
  isStrictCreateApplicationCommand,
  rankIndustriesByOutcome,
  weightedOutcomeScore,
} from "./industryBreakdown.ts";

const NOW = new Date("2026-12-09T12:00:00Z").getTime();

function app(partial: {
  id: string;
  company: string;
  title?: string;
  desc?: string;
  status?: Application["status"];
  applied?: string;
}): Application {
  const base = {
    ...createApplication({
      company_name: partial.company,
      vacancy_title: partial.title ?? "Data Analyst",
      applied_on: partial.applied ?? "2026-11-01",
      job_description: partial.desc ?? `${partial.company} analytics`,
      now: new Date(NOW),
    }),
    id: partial.id,
  };
  if (partial.status === "rejected") {
    return changeStatus(base, "rejected", { date: partial.applied ?? "2026-11-01", now: new Date(NOW), result: "fail" });
  }
  if (partial.status && partial.status !== "applied") {
    return { ...base, status: partial.status };
  }
  return base;
}

describe("industryBreakdown", () => {
  it("counts applications and rejections per industry with rates and labels", () => {
    const apps = [
      app({ id: "1", company: "Bytewald Software", desc: "SaaS software platform", status: "rejected" }),
      app({ id: "2", company: "Looker Labs", desc: "cloud software", status: "rejected" }),
      app({ id: "3", company: "Soft Open", desc: "software platform", status: "applied" }),
      app({ id: "4", company: "Nordstern Bank", desc: "fintech payments", status: "rejected" }),
      app({ id: "5", company: "Auto1", desc: "vehicle listing tools", status: "rejected" }),
    ];
    const snap = buildIndustryBreakdown(apps, { now: NOW });
    expect(snap.kind).toBe("rejectionsByIndustry");
    expect(snap.totals.applications).toBe(5);
    expect(snap.totals.rejections).toBe(4);
    const soft = snap.rows.find((r) => r.key === "Software");
    expect(soft?.applications).toBeGreaterThanOrEqual(3);
    expect(soft?.rejections).toBeGreaterThanOrEqual(2);
    const text = formatIndustryBreakdown(snap);
    expect(text).toMatch(/Overall:/);
    expect(text).toMatch(/Software/);
    expect(text).toMatch(/Pattern|Possible pattern|Observation/);
  });

  it("answers field vs volume from the snapshot", () => {
    const snap = buildIndustryBreakdown(
      [
        app({ id: "1", company: "A", desc: "software SaaS", status: "rejected" }),
        app({ id: "2", company: "B", desc: "software cloud", status: "rejected" }),
        app({ id: "3", company: "C", desc: "software platform", status: "rejected" }),
        app({ id: "4", company: "D", desc: "software", status: "applied" }),
        app({ id: "5", company: "Bank", desc: "fintech bank", status: "rejected" }),
      ],
      { now: NOW },
    );
    const ans = explainLastAnswer(
      "so do you think software is not good field for me, or i just applied there the most?",
      snap,
    );
    expect(ans.text).toMatch(/Software/i);
    expect(ans.text).toMatch(/volume|overall|application/i);
    expect(ans.text).not.toMatch(/is not good for you/i);
  });

  it("strict create command rejects volume questions", () => {
    expect(isStrictCreateApplicationCommand("I just applied to Spotify as Data Analyst")).toBe(true);
    expect(isStrictCreateApplicationCommand("add application at Spotify as Data Engineer")).toBe(true);
    expect(
      isStrictCreateApplicationCommand(
        "so do you think software is not good field for me, or i just applied there the most?",
      ),
    ).toBe(false);
    expect(isStrictCreateApplicationCommand("show me everything I applied to")).toBe(false);
  });

  it("weightedOutcomeScore matches demo numbers (k=3, p0≈0.226)", () => {
    const p0 = 7 / 31;
    expect(weightedOutcomeScore(4, 6, p0)).toBeCloseTo(0.52, 2);
    expect(weightedOutcomeScore(1, 1, p0)).toBeCloseTo(0.42, 2);
    expect(weightedOutcomeScore(1, 2, p0)).toBeCloseTo(0.34, 2);
    expect(weightedOutcomeScore(2, 11, p0)).toBeCloseTo(0.19, 2);
  });

  it("ranks a 1-of-1 industry below Logistics 4-of-6 by weighted score", () => {
    // ~31 apps with ~7 interviews (p0≈0.23) so Logistics 4/6 beats a lone 1/1.
    const apps: Application[] = [
      app({ id: "l1", company: "Kranich", desc: "logistics freight", status: "interviewing", applied: "2026-06-01" }),
      app({ id: "l2", company: "ParcelFox", desc: "logistics parcel", status: "interviewing", applied: "2026-06-02" }),
      app({ id: "l3", company: "ShipFast", desc: "logistics warehouse", status: "interviewing", applied: "2026-06-03" }),
      app({ id: "l4", company: "RouteCo", desc: "logistics routing", status: "interviewing", applied: "2026-06-04" }),
      app({ id: "l5", company: "BoxHub", desc: "logistics boxes", status: "rejected", applied: "2026-06-05" }),
      app({ id: "l6", company: "CargoOne", desc: "logistics cargo", status: "rejected", applied: "2026-06-06" }),
      app({ id: "u1", company: "OneHit Bank", desc: "fintech payments banking", status: "interviewing", applied: "2026-06-07" }),
    ];
    for (let i = 0; i < 24; i++) {
      apps.push(
        app({
          id: `pad_${i}`,
          company: `SoftCo ${i}`,
          desc: "software SaaS platform",
          status: "rejected",
          applied: `2026-05-${String((i % 28) + 1).padStart(2, "0")}`,
        }),
      );
    }
    const ranked = rankIndustriesByOutcome(apps, { period: "all history" }, NOW);
    expect(ranked.text).toMatch(/\*\*Logistics\*\* is where you reach interviews most: 4 of 6/);
    expect(ranked.text).toMatch(/Pattern/);
    const keys = ranked.snapshot.rows.filter((r) => r.key !== "(unknown industry)").map((r) => r.key);
    expect(keys[0]).toBe("Logistics");
  });
});
