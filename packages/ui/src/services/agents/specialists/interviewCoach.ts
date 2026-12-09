import {
  AGENT_META,
  analyzeNotesLocally,
  countPatterns,
  findCompanyMention,
  mergeModelInsights,
  notesPrompt,
  NOTES_SCHEMA,
  reportWeaknesses,
  sameCompany,
  stableId,
  type Agent,
  type AgentEngine,
  type AgentRequest,
  type AgentResult,
  type Application,
  type InterviewInsightDoc,
  type NoteInsight,
  type PatternRow,
  type RejectionReasonDoc,
  type StoredRef,
  type WeaknessReport,
} from "@soarli/core";
import type { AgentContext } from "../context.ts";
import { putCompany, putSkill } from "../persist.ts";
import { runLegacyEngine } from "./legacy.ts";

export interface CoachPatterns {
  rejections: PatternRow[];
  weak: PatternRow[];
  strong: PatternRow[];
  notes: number;
}

export interface CoachData {
  noteId?: string;
  insights: InterviewInsightDoc[];
  rejections: RejectionReasonDoc[];
  patterns?: CoachPatterns;
}

type Result = AgentResult<CoachData>;

const KIND_HEAD: Record<NoteInsight["kind"], string> = { went_well: "Went well", weak_answer: "Weak answers", suggestion: "For next time" };

function findApplication(req: AgentRequest, ctx: AgentContext): Application | null {
  if (typeof req.args.applicationId === "string") return ctx.applications.find((a) => a.id === req.args.applicationId) ?? null;
  const company = typeof req.args.company === "string" ? req.args.company : findCompanyMention(req.text, ctx.applications.map((a) => a.company_name));
  if (!company) return null;
  return ctx.applications.filter((a) => sameCompany(company, a.company_name)).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? null;
}

function quote(s: string): string {
  return `“${s.replace(/^["“]|["”]$/g, "")}”`;
}

async function analyze(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const text = (typeof req.args.text === "string" ? req.args.text : req.text).trim();
  if (text.length < 60) {
    return {
      agent: "interviewCoach",
      intent: req.intent,
      ok: false,
      text: "Paste your interview notes (or the rejection email) — a few sentences on what was asked, what went well and where you struggled. I’ll only quote what you wrote.",
      data: { insights: [], rejections: [] },
      engine: "none",
      where: "LOCAL",
      stored: [],
    };
  }

  const kind = req.args.kind === "rejection" ? "rejection" : req.args.kind === "notes" ? "notes" : undefined;
  const local = analyzeNotesLocally(text, { kind });
  let insights = local.insights;
  let engine: AgentEngine = "rules";
  if (!local.isRejection && ctx.app.device === "available") {
    try {
      const res = await ctx.app.runner.json("ONLY_ON_DEVICE", notesPrompt(text), NOTES_SCHEMA);
      if (res.where === "LOCAL") {
        const merged = mergeModelInsights(text, insights, res.data);
        insights = merged.insights;
        if (merged.kept) engine = "nano";
      }
    } catch {
      // Rules already found what they could.
    }
  }

  const app = findApplication(req, ctx);
  const now = ctx.now.getTime();
  const noteId = stableId("note", text);
  const companyName = app?.company_name ?? (typeof req.args.company === "string" ? req.args.company : "");
  const companyId = companyName ? await putCompany(ctx.store, ctx.uid, companyName, "interviewCoach", engine, now) : "";
  const base = { uid: ctx.uid, createdAt: now, source: "interviewCoach" as const, engine, noteId, applicationId: app?.id ?? null, companyId };
  const stored: StoredRef[] = [];
  const reports: WeaknessReport[] = [];

  const insightDocs: InterviewInsightDoc[] = [];
  for (const i of insights) {
    const skillId = i.gap ? await putSkill(ctx.store, ctx.uid, i.gap.label, i.gap.kind, "interviewCoach", engine, now) : "";
    const doc: InterviewInsightDoc = { ...base, id: stableId("ii", noteId, i.kind, i.label), kind: i.kind, label: i.label, evidence: i.evidence, skillId: skillId || null };
    await ctx.store.put("interviewInsights", doc);
    insightDocs.push(doc);
    stored.push({ collection: "interviewInsights", id: doc.id });
    if (skillId && i.kind !== "went_well" && i.gap) reports.push({ skillId, label: i.gap.label, kind: i.gap.kind, agent: "interviewCoach", engine, ref: doc.id });
  }

  const rejectionDocs: RejectionReasonDoc[] = [];
  for (const r of local.rejections) {
    const skillId = r.gap ? await putSkill(ctx.store, ctx.uid, r.gap.label, r.gap.kind, "interviewCoach", "rules", now) : "";
    const doc: RejectionReasonDoc = { ...base, engine: "rules", id: stableId("rr", noteId, r.reason), reason: r.reason, label: r.label, evidence: r.evidence, skillId: skillId || null };
    await ctx.store.put("rejectionReasons", doc);
    rejectionDocs.push(doc);
    stored.push({ collection: "rejectionReasons", id: doc.id });
    if (skillId && r.gap) reports.push({ skillId, label: r.gap.label, kind: r.gap.kind, agent: "interviewCoach", engine: "rules", ref: doc.id });
  }
  await reportWeaknesses(ctx.store, ctx.uid, reports, now);

  const where = app ? ` (${app.vacancy_title} at ${app.company_name})` : "";
  const parts: string[] = [];
  if (rejectionDocs.length) parts.push(`**Rejection reason${rejectionDocs.length > 1 ? "s" : ""}**${where}\n\n${rejectionDocs.map((r) => `- ${r.label}${r.evidence ? ` — ${quote(r.evidence)}` : ""}`).join("\n")}`);
  for (const k of ["went_well", "weak_answer", "suggestion"] as const) {
    const rows = insightDocs.filter((d) => d.kind === k);
    if (rows.length) parts.push(`**${KIND_HEAD[k]}**\n\n${rows.map((r) => `- ${r.label} — ${quote(r.evidence)}`).join("\n")}`);
  }
  const text_ = parts.length
    ? `${local.isRejection ? "Logged this rejection" : "Notes analysed"}${where}. Every point quotes your own words.\n\n${parts.join("\n\n")}`
    : "I couldn’t find clear signals in that text. Try writing a sentence each on what went well and where you struggled.";

  const gaps = reports.length > 0;
  return {
    agent: "interviewCoach",
    intent: req.intent,
    ok: true,
    text: text_,
    data: { noteId, insights: insightDocs, rejections: rejectionDocs },
    engine,
    where: "LOCAL",
    stored,
    handoffs: [
      ...(gaps ? [{ to: "learningCoach" as const, intent: "recommend", args: {}, reason: "weak spots found", auto: false, label: "What should I learn next?" }] : []),
      { to: "interviewCoach", intent: "patterns", args: {}, reason: "see patterns", auto: false, label: "Show my interview patterns" },
    ],
  };
}

async function patterns(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const [insights, rejections] = await Promise.all([
    ctx.store.list<InterviewInsightDoc>("interviewInsights", { limit: 300 }),
    ctx.store.list<RejectionReasonDoc>("rejectionReasons", { limit: 300 }),
  ]);
  const p = buildPatterns(insights, rejections);
  if (!insights.length && !rejections.length) {
    return {
      agent: "interviewCoach",
      intent: req.intent,
      ok: true,
      text: "No interview notes or rejections analysed yet. Paste notes after your next interview (or a rejection email) and I’ll start spotting patterns.",
      data: { insights: [], rejections: [], patterns: p },
      engine: "rules",
      where: "LOCAL",
      stored: [],
    };
  }
  const fmt = (rows: PatternRow[]) => rows.slice(0, 4).map((r) => `- ${r.label} — ${r.count}×${r.examples[0] ? ` (e.g. ${quote(r.examples[0])})` : ""}`).join("\n");
  const parts = [
    p.rejections.length ? `**Why you were rejected**\n\n${fmt(p.rejections)}` : "",
    p.weak.length ? `**Recurring weak spots**\n\n${fmt(p.weak)}` : "",
    p.strong.length ? `**What keeps going well**\n\n${fmt(p.strong)}` : "",
  ].filter(Boolean);
  return {
    agent: "interviewCoach",
    intent: req.intent,
    ok: true,
    text: `Patterns across ${p.notes} analysed note${p.notes === 1 ? "" : "s"}/email${p.notes === 1 ? "" : "s"}:\n\n${parts.join("\n\n")}`,
    data: { insights, rejections, patterns: p },
    engine: "rules",
    where: "LOCAL",
    stored: [],
    handoffs: p.weak.length || p.rejections.some((r) => r.key.startsWith("sk_")) ? [{ to: "learningCoach", intent: "recommend", args: {}, reason: "recurring gaps", auto: false, label: "What should I learn next?" }] : [],
  };
}

export function buildPatterns(insights: InterviewInsightDoc[], rejections: RejectionReasonDoc[]): CoachPatterns {
  const weakRows = insights.filter((i) => i.kind !== "went_well");
  return {
    rejections: countPatterns(rejections, (r) => r.reason, (r) => r.label.replace(/:.*$/, ""), (r) => r.evidence),
    weak: countPatterns(weakRows, (i) => i.skillId ?? `l:${i.label}`, (i) => i.label.replace(/^(Weak spot|Practise): /, ""), (i) => i.evidence),
    strong: countPatterns(insights.filter((i) => i.kind === "went_well"), (i) => i.skillId ?? `l:${i.label}`, (i) => i.label.replace(/^Strong on /, ""), (i) => i.evidence),
    notes: new Set([...insights, ...rejections].map((d) => d.noteId)).size,
  };
}

export const interviewCoachAgent: Agent<AgentContext> = {
  meta: AGENT_META.interviewCoach,
  async run(req, ctx) {
    if (req.intent === "analyze_notes") return analyze(req, ctx);
    if (req.intent === "patterns") return patterns(req, ctx);
    return runLegacyEngine("interviewCoach", req, ctx);
  },
};
