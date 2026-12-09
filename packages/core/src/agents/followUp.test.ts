import { describe, expect, it } from "vitest";
import { createApplication, emptyStep, type Application } from "../tracker.ts";
import { planFollowUp, planFollowUps } from "./followUp.ts";

const NOW = new Date("2026-12-09T10:00:00");

function app(id: string, extra: Partial<Application> = {}): Application {
  return { ...createApplication({ company_name: "Kranich Delivery GmbH", vacancy_title: "Data Analyst", applied_on: "2026-11-30", now: NOW }), id, ...extra };
}

function interviewed(id: string, day: string, extra: Partial<ReturnType<typeof emptyStep>> = {}): Application {
  const step = { ...emptyStep(1, NOW), title: "Hiring manager interview", scheduled_at: `${day}T10:00:00.000Z`, status: "complete" as const, ...extra };
  return app(id, { status: "interviewing", interview_steps: [step] });
}

describe("Follow-up timing", () => {
  it("follows up 7+ days after applying", () => {
    const p = planFollowUp(app("a", { applied_on: "2026-11-30" }), NOW);
    expect(p).toMatchObject({ action: "follow_up_now", dueOn: "2026-12-09", daysSince: 9, companyId: "co_kranich-delivery" });
  });

  it("waits 3–6 days after applying, due on day 7", () => {
    const p = planFollowUp(app("a", { applied_on: "2026-12-05" }), NOW);
    expect(p).toMatchObject({ action: "wait", dueOn: "2026-12-12", daysSince: 4 });
    expect(p?.reason).toMatch(/wait a little longer/);
  });

  it("suggests the last nudge after three weeks", () => {
    expect(planFollowUp(app("a", { applied_on: "2026-11-10" }), NOW)?.reason).toMatch(/last nudge/);
  });

  it("thank-you right after an interview, check-in after a week", () => {
    expect(planFollowUp(interviewed("a", "2026-12-08"), NOW)).toMatchObject({ action: "thank_you", stepTitle: "Hiring manager interview" });
    expect(planFollowUp(interviewed("b", "2026-11-28"), NOW)).toMatchObject({ action: "check_in" });
    expect(planFollowUp(interviewed("c", "2026-12-04"), NOW)).toMatchObject({ action: "wait", dueOn: "2026-12-11" });
  });

  it("respects the answer date they gave", () => {
    expect(planFollowUp(interviewed("a", "2026-12-01", { answer_expected_on: "2026-12-12" }), NOW)).toMatchObject({ action: "wait", dueOn: "2026-12-13" });
    expect(planFollowUp(interviewed("b", "2026-12-01", { answer_expected_on: "2026-12-05" }), NOW)).toMatchObject({ action: "check_in" });
  });

  it("skips archived, closed, unsent and already-booked applications", () => {
    expect(planFollowUp(app("a", { archived: true }), NOW)).toBeNull();
    expect(planFollowUp(app("b", { status: "rejected" }), NOW)).toBeNull();
    expect(planFollowUp(app("c", { status: "pre_applied", applied_on: null }), NOW)).toBeNull();
    expect(planFollowUp(interviewed("d", "2026-12-15", { status: "pending" }), NOW)).toBeNull();
  });

  it("orders due plans first", () => {
    const plans = planFollowUps([app("wait", { applied_on: "2026-12-06" }), app("due", { applied_on: "2026-11-20" }), interviewed("ty", "2026-12-08")], NOW);
    expect(plans.map((p) => p.applicationId)).toEqual(["ty", "due", "wait"]);
  });
});
