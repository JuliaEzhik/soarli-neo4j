import { todayIso } from "../text.ts";
import { daysBetween, type Application, type InterviewStep } from "../tracker.ts";
import { companyId } from "./ids.ts";
import type { FollowUpDoc } from "./model.ts";

export type FollowUpAction = FollowUpDoc["action"];

export interface FollowUpPlan {
  applicationId: string;
  company: string;
  companyId: string;
  title: string;
  action: FollowUpAction;
  /** YYYY-MM-DD; today when the action is due now. */
  dueOn: string;
  channel: FollowUpDoc["channel"];
  reason: string;
  /** Days since the event the plan is anchored on (application or interview). */
  daysSince: number;
  /** Date the plan is anchored on, so re-planning the same situation upserts the same doc. */
  anchor: string;
  /** Interview step the plan refers to (thank-you / check-in). */
  stepTitle?: string;
  answerExpectedOn?: string;
  contactName?: string;
}

/** Days after applying before a polite follow-up. */
export const FOLLOW_UP_AFTER_DAYS = 7;
/** Days after applying before which following up looks pushy. */
export const TOO_EARLY_DAYS = 3;
/** A thank-you note only makes sense right after the interview. */
const THANK_YOU_WINDOW_DAYS = 2;

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  d.setDate(d.getDate() + days);
  return todayIso(d);
}

function lastDoneStep(app: Application, now: Date): InterviewStep | null {
  const done = app.interview_steps
    .filter((s) => s.scheduled_at && Date.parse(s.scheduled_at) <= now.getTime() && (s.status === "complete" || s.status === "passed" || s.status === "pending"))
    .sort((a, b) => Date.parse(b.scheduled_at!) - Date.parse(a.scheduled_at!));
  return done[0] ?? null;
}

function hasUpcomingStep(app: Application, now: Date): boolean {
  return app.interview_steps.some((s) => s.status === "pending" && s.scheduled_at && Date.parse(s.scheduled_at) > now.getTime());
}

/**
 * Deterministic follow-up timing for one application, or null when there's nothing to chase
 * (archived, closed, not sent yet, or a future interview is already booked).
 */
export function planFollowUp(app: Application, now = new Date()): FollowUpPlan | null {
  if (app.archived || !["applied", "interviewing"].includes(app.status)) return null;
  const today = todayIso(now);
  const base = {
    applicationId: app.id,
    company: app.company_name,
    companyId: app.company_id || companyId(app.company_name),
    title: app.vacancy_title,
    channel: (app.card?.hrContact?.url?.includes("linkedin.com") || app.linkedin_url ? "linkedin" : "email") as FollowUpDoc["channel"],
    contactName: app.card?.hrContact?.name || undefined,
  };

  if (app.status === "interviewing") {
    if (hasUpcomingStep(app, now)) return null;
    const step = lastDoneStep(app, now);
    if (!step?.scheduled_at) return null;
    const anchor = step.scheduled_at.slice(0, 10);
    const since = daysBetween(step.scheduled_at, now.toISOString()) ?? 0;
    const stepInfo = { stepTitle: step.title || step.short_name || "interview", answerExpectedOn: step.answer_expected_on ?? undefined };
    if (step.answer_expected_on) {
      if (step.answer_expected_on < today) {
        return { ...base, ...stepInfo, action: "check_in", dueOn: today, anchor, daysSince: since, reason: `They said you’d hear back by ${step.answer_expected_on}. That date has passed, so a short check-in is fine now.` };
      }
      if (since > THANK_YOU_WINDOW_DAYS) {
        return { ...base, ...stepInfo, action: "wait", dueOn: addDays(step.answer_expected_on, 1), anchor, daysSince: since, reason: `They said you’d hear back by ${step.answer_expected_on}. Wait until then.` };
      }
    }
    if (since <= THANK_YOU_WINDOW_DAYS) {
      return { ...base, ...stepInfo, action: "thank_you", dueOn: today, anchor, daysSince: since, reason: `Your ${stepInfo.stepTitle} was ${since === 0 ? "today" : since === 1 ? "yesterday" : `${since} days ago`}. A short thank-you note keeps you top of mind.` };
    }
    if (since >= FOLLOW_UP_AFTER_DAYS) {
      return { ...base, ...stepInfo, action: "check_in", dueOn: today, anchor, daysSince: since, reason: `${since} days since your ${stepInfo.stepTitle} with no answer recorded. Ask politely about next steps.` };
    }
    return { ...base, ...stepInfo, action: "wait", dueOn: addDays(anchor, FOLLOW_UP_AFTER_DAYS), anchor, daysSince: since, reason: `${since} days since your ${stepInfo.stepTitle}. Give them a full week before checking in.` };
  }

  const anchor = (app.applied_on ?? app.created_at).slice(0, 10);
  const since = daysBetween(anchor, now.toISOString()) ?? 0;
  if (since >= FOLLOW_UP_AFTER_DAYS) {
    const late = since >= 21 ? " This would be the last nudge; if there’s still no reply, consider archiving it." : "";
    return { ...base, action: "follow_up_now", dueOn: today, anchor, daysSince: since, reason: `Applied ${since} days ago with no response recorded.${late}` };
  }
  return {
    ...base,
    action: "wait",
    dueOn: addDays(anchor, FOLLOW_UP_AFTER_DAYS),
    anchor,
    daysSince: since,
    reason: since >= TOO_EARLY_DAYS ? `Applied ${since} days ago. Most teams answer within a week, so wait a little longer.` : `Applied ${since === 0 ? "today" : `${since} day${since === 1 ? "" : "s"} ago`}. Too early to follow up.`,
  };
}

const ACTION_RANK: Record<FollowUpAction, number> = { thank_you: 0, check_in: 1, follow_up_now: 2, wait: 3 };

export function isDue(p: FollowUpPlan): boolean {
  return p.action !== "wait";
}

/** Plans for every active application: due ones first (thank-yous are the most time-sensitive), then by staleness. */
export function planFollowUps(apps: Application[], now = new Date()): FollowUpPlan[] {
  return apps
    .map((a) => planFollowUp(a, now))
    .filter((p): p is FollowUpPlan => !!p)
    .sort((a, b) => ACTION_RANK[a.action] - ACTION_RANK[b.action] || b.daysSince - a.daysSince);
}

export const ACTION_LABEL: Record<FollowUpAction, string> = {
  follow_up_now: "Follow up now",
  wait: "Wait",
  thank_you: "Send a thank-you",
  check_in: "Check in",
};
