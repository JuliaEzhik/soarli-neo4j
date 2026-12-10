import { describe, expect, it } from "vitest";
import { changeStatus, createApplication, type Application } from "./tracker.ts";
import {
  buildIndustryBreakdown,
  explainLastAnswer,
  formatIndustryBreakdown,
  isStrictCreateApplicationCommand,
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
});
