import {
  AGENT_META,
  companyId,
  displayCompany,
  displayTitle,
  DRAFT_LABEL,
  extractSkills,
  findCompanyMention,
  guardInventedNumbers,
  learnStyle,
  NUMBER_PLACEHOLDER,
  sameCompany,
  sharedSkills,
  stableId,
  templateDraft,
  todayIso,
  writerPromptCloud,
  writerPromptOnDevice,
  type Agent,
  type AgentEngine,
  type AgentRequest,
  type AgentResult,
  type Application,
  type DraftDoc,
  type DraftInput,
  type DraftKind,
  type FollowUpDoc,
  type Job,
  type ReplyEvaluationDoc,
  type Where,
} from "@soarli/core";
import { anonymizedProfile, CloudDeclined, cloudWriterDraft } from "../../cloud.ts";
import type { AgentContext } from "../context.ts";
import { putCompany } from "../persist.ts";

export interface WriterData {
  kind: DraftKind;
  draft: string;
  applicationId: string | null;
  jobId: string | null;
  replaced: string[];
}

type Result = AgentResult<WriterData | null>;

const KINDS: readonly DraftKind[] = ["cover_letter", "recruiter_reply", "follow_up_email", "application_answer"];

interface Target {
  title: string;
  company: string;
  description: string;
  skills: string[];
  contactName?: string;
  app: Application | null;
  job: Job | null;
}

function strip(company: string): string {
  return company.replace(/\s*\(demo\)\s*$/i, "").trim();
}

function fromApp(app: Application, job: Job | null): Target {
  return {
    title: app.vacancy_title,
    company: app.company_name,
    description: app.job_description || job?.description || "",
    skills: app.required_skills.length ? app.required_skills : extractSkills(app.job_description || job?.description || ""),
    contactName: app.card?.hrContact?.name || undefined,
    app,
    job,
  };
}

function fromJob(job: Job): Target {
  return { title: job.title, company: job.company, description: job.description ?? "", skills: extractSkills(job.description ?? ""), app: null, job };
}

/** Which application / job the draft is for: explicit ids first, then the company named in the request. */
function resolve(req: AgentRequest, ctx: AgentContext): Target | null {
  const a = req.args;
  const active = ctx.applications.filter((x) => !x.archived);
  if (typeof a.applicationId === "string") {
    const app = ctx.applications.find((x) => x.id === a.applicationId);
    if (app) return fromApp(app, ctx.jobs.find((j) => j.id === app.jobId) ?? null);
  }
  if (typeof a.jobId === "string") {
    const app = active.find((x) => x.jobId === a.jobId);
    const job = ctx.jobs.find((j) => j.id === a.jobId) ?? null;
    if (app) return fromApp(app, job);
    if (job) return fromJob(job);
  }
  const company =
    typeof a.company === "string" ? a.company : findCompanyMention(req.text, [...active.map((x) => x.company_name), ...ctx.jobs.map((j) => strip(j.company))]);
  if (!company) return null;
  const app = active.filter((x) => sameCompany(company, x.company_name)).sort((x, y) => y.updated_at.localeCompare(x.updated_at))[0];
  if (app) return fromApp(app, ctx.jobs.find((j) => j.id === app.jobId) ?? null);
  const job = ctx.jobs.find((j) => sameCompany(company, strip(j.company)));
  return job ? fromJob(job) : null;
}

async function userStyle(ctx: AgentContext) {
  const evals = await ctx.store.list<ReplyEvaluationDoc>("replyEvaluations", { limit: 10 }).catch(() => []);
  return learnStyle(evals.map((e) => e.text ?? ""));
}

async function storedFollowUp(req: AgentRequest, ctx: AgentContext): Promise<FollowUpDoc | null> {
  if (typeof req.args.followUpId !== "string") return null;
  return ctx.store.get<FollowUpDoc>("followUps", req.args.followUpId).catch(() => null);
}

function askWhich(req: AgentRequest, kind: DraftKind, ctx: AgentContext): Result {
  const recent = ctx.applications.filter((a) => !a.archived).slice(0, 4);
  const verb = kind === "cover_letter" ? "Write a cover letter for" : kind === "follow_up_email" ? "Draft a follow-up email to" : kind === "recruiter_reply" ? "Draft a recruiter reply for" : "Draft an application answer for";
  return {
    agent: "writer",
    intent: req.intent,
    ok: false,
    text: `Which job is the ${DRAFT_LABEL[kind]} for? Name the company, e.g. “${verb} Siemens”.`,
    data: null,
    engine: "none",
    where: "LOCAL",
    stored: [],
    choices: recent.map((a) => ({ label: `${a.vacancy_title} at ${strip(a.company_name)}`, value: `${verb} ${strip(a.company_name)}` })),
  };
}

export async function runWriter(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const kind = (KINDS as readonly string[]).includes(req.intent) ? (req.intent as DraftKind) : "recruiter_reply";
  const target = resolve(req, ctx);
  if (!target) return askWhich(req, kind, ctx);

  const { profile } = ctx.app;
  const cvText = profile.cvText;
  const fu = kind === "follow_up_email" ? await storedFollowUp(req, ctx) : null;
  const plan: DraftInput["plan"] = fu ? { action: fu.action, anchor: fu.anchor, channel: fu.channel, stepTitle: fu.stepTitle, answerExpectedOn: fu.answerExpectedOn } : null;
  const input: DraftInput = {
    kind,
    company: target.company,
    title: target.title,
    jobDescription: target.description,
    jobSkills: target.skills,
    contactName: target.contactName,
    userText: req.text,
    plan,
    appliedOn: target.app?.applied_on ?? null,
    style: await userStyle(ctx),
  };
  const skills = sharedSkills(cvText, target.skills, target.description);
  const wantsCloud = req.args.cloud === true || /\bwith (cloud|gemini in the cloud|cloud gemini)\b/i.test(req.text);

  let draft = "";
  let engine: AgentEngine = "rules";
  let where: Where = "LOCAL";
  let note = "";
  if (wantsCloud) {
    try {
      draft = await cloudWriterDraft(ctx.app, writerPromptCloud(input, anonymizedProfile(ctx.app), skills), target, DRAFT_LABEL[kind]);
      engine = "cloud";
      where = "CLOUD";
    } catch (e) {
      note = e instanceof CloudDeclined ? "Cloud declined — nothing was sent. Here’s the on-device template instead." : `Cloud draft failed (${e instanceof Error ? e.message : String(e)}). Here’s the on-device template instead.`;
    }
  } else if (ctx.app.device === "available" && cvText.trim().length > 50) {
    try {
      const res = await ctx.app.runner.text("ONLY_ON_DEVICE", writerPromptOnDevice(input, cvText));
      if (res.where === "LOCAL" && res.text.trim()) {
        draft = res.text.trim();
        engine = "nano";
      }
    } catch {
      // Nano busy or timed out: the template below still gives a grounded draft.
    }
  }
  if (!draft) draft = templateDraft(input, { skills, facts: profile.facts });

  const sources = [cvText, target.description, req.text, plan?.anchor ?? "", plan?.answerExpectedOn ?? "", input.appliedOn ?? "", String(profile.facts?.years ?? "")];
  const guarded = guardInventedNumbers(draft, sources);
  draft = guarded.text;

  const now = ctx.now.getTime();
  const cid = (await putCompany(ctx.store, ctx.uid, target.company, "writer", engine, now)) || companyId(target.company);
  const id = stableId("dr", kind, target.app?.id ?? target.job?.id ?? cid, todayIso(ctx.now));
  const doc: DraftDoc = {
    id,
    uid: ctx.uid,
    createdAt: now,
    source: "writer",
    engine,
    kind,
    jobId: target.job?.id ?? target.app?.jobId ?? null,
    applicationId: target.app?.id ?? null,
    companyId: cid,
    followUpId: typeof req.args.followUpId === "string" ? req.args.followUpId : null,
    wordCount: draft.split(/\s+/).filter(Boolean).length,
    replacedNumbers: guarded.replaced.length,
  };
  await ctx.store.put("drafts", doc);

  const by = engine === "nano" ? "Gemini Nano on this device" : engine === "cloud" ? "cloud Gemini (anonymized profile only)" : "a template from your CV and the job ad";
  const tail = [
    guarded.replaced.length ? `I replaced ${guarded.replaced.length} number(s) that weren’t in your CV or the ad with ${NUMBER_PLACEHOLDER}.` : "",
    /\[[^\]]+\]/.test(draft) ? "Fill in the [brackets] with your real details before sending." : "",
    engine === "rules" && !skills.length && cvText.trim().length <= 50 ? "Import your CV in Settings for a draft that uses your real skills." : "",
  ].filter(Boolean);
  if (fu?.action === "wait") note = [note, `Follow-up suggests sending this on **${fu.dueOn}**, not yet — keep it for then.`].filter(Boolean).join(" ");
  const head = `${note ? `${note}\n\n` : ""}Draft ${DRAFT_LABEL[kind]} for **${displayTitle(target.title)}** at ${displayCompany(target.company)} — written by ${by}:`;

  const choices = engine !== "cloud" && ctx.app.online ? [{ label: "Rewrite with cloud Gemini (asks first)", value: `Draft the ${DRAFT_LABEL[kind]} for ${strip(target.company)} with cloud Gemini` }] : [];
  return {
    agent: "writer",
    intent: kind,
    ok: true,
    text: [head, draft, ...(tail.length ? [`_${tail.join(" ")}_`] : [])].join("\n\n"),
    data: { kind, draft, applicationId: target.app?.id ?? null, jobId: doc.jobId, replaced: guarded.replaced },
    engine,
    where,
    stored: [{ collection: "drafts", id }],
    choices,
  };
}

export const writerAgent: Agent<AgentContext> = {
  meta: AGENT_META.writer,
  run: runWriter,
};
