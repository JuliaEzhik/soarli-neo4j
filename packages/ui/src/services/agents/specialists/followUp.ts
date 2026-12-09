import {
  ACTION_LABEL,
  AGENT_META,
  findCompanyMention,
  isDue,
  planFollowUp,
  planFollowUps,
  sameCompany,
  stableId,
  type Agent,
  type AgentRequest,
  type AgentResult,
  type Application,
  type FollowUpDoc,
  type FollowUpPlan,
  type Handoff,
  type StoredRef,
} from "@soarli/core";
import type { AgentContext } from "../context.ts";
import { putCompany } from "../persist.ts";

export interface FollowUpData {
  plans: Array<FollowUpPlan & { followUpId: string }>;
  /** Picked up by the Manager when it hands off to the Writer. */
  handoffArgs?: { followUpId: string; applicationId: string; company: string };
}

type Result = AgentResult<FollowUpData>;

function line(p: FollowUpPlan): string {
  const when = isDue(p) ? "" : ` — on **${p.dueOn}**`;
  return `- **${ACTION_LABEL[p.action]}**${when}: ${p.title} at ${p.company} (${p.channel === "linkedin" ? "LinkedIn" : "email"}). ${p.reason}`;
}

async function store(ctx: AgentContext, plans: FollowUpPlan[]): Promise<{ rows: FollowUpData["plans"]; stored: StoredRef[] }> {
  const now = ctx.now.getTime();
  const rows: FollowUpData["plans"] = [];
  const stored: StoredRef[] = [];
  for (const p of plans) {
    const id = stableId("fu", p.applicationId, p.action, p.anchor);
    const cid = (await putCompany(ctx.store, ctx.uid, p.company, "followUp", "rules", now)) || p.companyId;
    const doc: FollowUpDoc = {
      id,
      uid: ctx.uid,
      createdAt: now,
      source: "followUp",
      engine: "rules",
      applicationId: p.applicationId,
      companyId: cid,
      action: p.action,
      dueOn: p.dueOn,
      channel: p.channel,
      reason: p.reason,
      anchor: p.anchor,
      stepTitle: p.stepTitle,
      answerExpectedOn: p.answerExpectedOn,
    };
    await ctx.store.put("followUps", doc);
    stored.push({ collection: "followUps", id });
    rows.push({ ...p, companyId: cid, followUpId: id });
  }
  return { rows, stored };
}

function draftHandoff(p: FollowUpPlan & { followUpId: string }): Handoff {
  const company = p.company.replace(/\s*\(demo\)\s*$/i, "");
  const label = p.action === "thank_you" ? `Draft a follow-up thank-you note to ${company}` : `Draft a follow-up email to ${company}`;
  return { to: "writer", intent: "follow_up_email", args: { followUpId: p.followUpId, applicationId: p.applicationId, company: p.company }, reason: ACTION_LABEL[p.action], auto: false, label };
}

function finish(req: AgentRequest, text: string, rows: FollowUpData["plans"], stored: StoredRef[]): Result {
  const target = rows.find(isDue) ?? rows[0];
  return {
    agent: "followUp",
    intent: req.intent,
    ok: true,
    text,
    data: { plans: rows, handoffArgs: target ? { followUpId: target.followUpId, applicationId: target.applicationId, company: target.company } : undefined },
    engine: "rules",
    where: "LOCAL",
    stored,
    handoffs: rows.filter(isDue).slice(0, 2).map(draftHandoff),
  };
}

function whyNothing(a: Application, now: Date): string {
  if (a.status === "pre_applied") return `you haven’t sent the ${a.vacancy_title} application yet`;
  if (["offer", "rejected", "withdrawn"].includes(a.status)) return `the ${a.vacancy_title} application is closed (${a.status})`;
  const next = a.interview_steps.find((s) => s.status === "pending" && s.scheduled_at && Date.parse(s.scheduled_at) > now.getTime());
  if (next?.scheduled_at) return `your next interview for ${a.vacancy_title} is already booked for ${next.scheduled_at.slice(0, 10)}`;
  return `there’s no interview date recorded for ${a.vacancy_title}`;
}

async function forCompany(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const active = ctx.applications.filter((a) => !a.archived);
  const company = typeof req.args.company === "string" ? req.args.company : findCompanyMention(req.text, active.map((a) => a.company_name));
  if (!company) return stale(req, ctx);
  const apps = active.filter((a) => sameCompany(company, a.company_name));
  if (!apps.length) {
    return { agent: "followUp", intent: req.intent, ok: false, text: `You have no active application at ${company} in My applications.`, data: { plans: [] }, engine: "rules", where: "LOCAL", stored: [] };
  }
  const plans = apps.map((a) => planFollowUp(a, ctx.now)).filter((p): p is FollowUpPlan => !!p);
  if (!plans.length) {
    return { agent: "followUp", intent: req.intent, ok: true, text: `No follow-up needed at ${company}: ${apps.map((a) => whyNothing(a, ctx.now)).join("; ")}.`, data: { plans: [] }, engine: "rules", where: "LOCAL", stored: [] };
  }
  const { rows, stored } = await store(ctx, plans);
  return finish(req, `Follow-up plan for ${company}:\n\n${rows.map(line).join("\n")}`, rows, stored);
}

async function stale(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const plans = planFollowUps(ctx.applications, ctx.now);
  if (!plans.length) {
    return { agent: "followUp", intent: req.intent, ok: true, text: "Nothing to follow up on: no sent applications are waiting for an answer.", data: { plans: [] }, engine: "rules", where: "LOCAL", stored: [] };
  }
  const due = plans.filter(isDue);
  const waiting = plans.filter((p) => !isDue(p)).slice(0, 5);
  const { rows, stored } = await store(ctx, [...due, ...waiting]);
  const parts = [
    due.length ? `**Due now (${due.length})**\n\n${rows.filter(isDue).map(line).join("\n")}` : "Nothing is due today.",
    waiting.length ? `**Coming up**\n\n${rows.filter((r) => !isDue(r)).map(line).join("\n")}` : "",
  ].filter(Boolean);
  return finish(req, parts.join("\n\n"), rows, stored);
}

export const followUpAgent: Agent<AgentContext> = {
  meta: AGENT_META.followUp,
  async run(req, ctx) {
    return req.intent === "plan_for_company" ? forCompany(req, ctx) : stale(req, ctx);
  },
};
