import {
  AGENT_META,
  adviceForRejectionStage,
  analyzeNotesLocally,
  applicationNotesCorpus,
  classifyRejectionStage,
  collectApplicationNotes,
  countPatterns,
  findCompanyMention,
  mergeModelInsights,
  notesPrompt,
  NOTES_SCHEMA,
  reportWeaknesses,
  REJECTION_STAGE_LABEL,
  REJECTION_STAGE_SHORT,
  sameCompany,
  stableId,
  type Agent,
  type AgentEngine,
  type AgentRequest,
  type AgentResult,
  type Application,
  type ApplicationNoteChunk,
  type InterviewInsightDoc,
  type NoteInsight,
  type PatternRow,
  type RejectionReasonDoc,
  type RejectionStage,
  type StageAdvice,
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
  stage?: RejectionStage;
  advice?: StageAdvice;
  noteChunks?: ApplicationNoteChunk[];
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

async function persistAnalysis(
  ctx: AgentContext,
  opts: {
    text: string;
    insights: NoteInsight[];
    localRejections: ReturnType<typeof analyzeNotesLocally>["rejections"];
    engine: AgentEngine;
    app: Application | null;
    companyName: string;
    extraReports?: WeaknessReport[];
  },
): Promise<{ insightDocs: InterviewInsightDoc[]; rejectionDocs: RejectionReasonDoc[]; stored: StoredRef[]; reports: WeaknessReport[]; noteId: string }> {
  const now = ctx.now.getTime();
  const noteId = stableId("note", opts.text.slice(0, 800), opts.app?.id ?? "");
  const companyId = opts.companyName ? await putCompany(ctx.store, ctx.uid, opts.companyName, "interviewCoach", opts.engine, now) : "";
  const base = { uid: ctx.uid, createdAt: now, source: "interviewCoach" as const, engine: opts.engine, noteId, applicationId: opts.app?.id ?? null, companyId };
  const stored: StoredRef[] = [];
  const reports: WeaknessReport[] = [...(opts.extraReports ?? [])];
  const hasNotes = opts.text.trim().length >= 40;
  const noteEvidence =
    opts.app?.id && opts.companyName
      ? {
          applicationId: opts.app.id,
          company: opts.companyName,
          origin: hasNotes ? ("your_notes" as const) : ("stage_template" as const),
          at: now,
        }
      : undefined;

  const insightDocs: InterviewInsightDoc[] = [];
  for (const i of opts.insights) {
    const skillId = i.gap ? await putSkill(ctx.store, ctx.uid, i.gap.label, i.gap.kind, "interviewCoach", opts.engine, now) : "";
    const doc: InterviewInsightDoc = { ...base, id: stableId("ii", noteId, i.kind, i.label), kind: i.kind, label: i.label, evidence: i.evidence, skillId: skillId || null };
    await ctx.store.put("interviewInsights", doc);
    insightDocs.push(doc);
    stored.push({ collection: "interviewInsights", id: doc.id });
    if (skillId && i.kind !== "went_well" && i.gap) {
      reports.push({
        skillId,
        label: i.gap.label,
        kind: i.gap.kind,
        agent: "interviewCoach",
        engine: opts.engine,
        ref: doc.id,
        ...(noteEvidence ? { evidence: noteEvidence } : {}),
      });
    }
  }

  const rejectionDocs: RejectionReasonDoc[] = [];
  for (const r of opts.localRejections) {
    const skillId = r.gap ? await putSkill(ctx.store, ctx.uid, r.gap.label, r.gap.kind, "interviewCoach", "rules", now) : "";
    const doc: RejectionReasonDoc = { ...base, engine: "rules", id: stableId("rr", noteId, r.reason), reason: r.reason, label: r.label, evidence: r.evidence, skillId: skillId || null };
    await ctx.store.put("rejectionReasons", doc);
    rejectionDocs.push(doc);
    stored.push({ collection: "rejectionReasons", id: doc.id });
    if (skillId && r.gap) {
      reports.push({
        skillId,
        label: r.gap.label,
        kind: r.gap.kind,
        agent: "interviewCoach",
        engine: "rules",
        ref: doc.id,
        ...(noteEvidence ? { evidence: noteEvidence } : {}),
      });
    }
  }
  await reportWeaknesses(ctx.store, ctx.uid, reports, now);
  return { insightDocs, rejectionDocs, stored, reports, noteId };
}

async function analyze(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const text = (typeof req.args.text === "string" ? req.args.text : req.text).trim();
  if (text.length < 60) {
    return {
      agent: "interviewCoach",
      intent: req.intent,
      ok: false,
      text: "Open a **rejected** application in My applications and use **Learn from this rejection** — I read the notes already saved on each interview step. Or paste a longer note here.",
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
      /* rules fallback */
    }
  }

  const app = findApplication(req, ctx);
  const companyName = app?.company_name ?? (typeof req.args.company === "string" ? req.args.company : "");
  const { insightDocs, rejectionDocs, stored, reports, noteId } = await persistAnalysis(ctx, {
    text,
    insights,
    localRejections: local.rejections,
    engine,
    app,
    companyName,
  });

  const where = app ? ` (${app.vacancy_title} at ${app.company_name})` : "";
  const parts: string[] = [];
  if (rejectionDocs.length) parts.push(`**Rejection reason${rejectionDocs.length > 1 ? "s" : ""}**${where}\n\n${rejectionDocs.map((r) => `- ${r.label}${r.evidence ? ` — ${quote(r.evidence)}` : ""}`).join("\n")}`);
  for (const k of ["went_well", "weak_answer", "suggestion"] as const) {
    const rows = insightDocs.filter((d) => d.kind === k);
    if (rows.length) parts.push(`**${KIND_HEAD[k]}**\n\n${rows.map((r) => `- ${r.label} — ${quote(r.evidence)}`).join("\n")}`);
  }
  const nanoNote =
    engine === "rules" && ctx.app.device !== "available"
      ? "\n\n_Analysed with local rules (Gemini Nano isn’t available on this device) — notes and rejection text never go to the cloud._"
      : engine === "rules"
        ? "\n\n_Analysed with local rules on this device — notes and rejection text never go to the cloud._"
        : "\n\n_Analysed on-device with Gemini Nano — notes and rejection text never leave this browser._";
  const text_ = parts.length
    ? `${local.isRejection ? "Logged this rejection" : "Notes analysed"}${where}. Every point quotes your own words.${nanoNote}\n\n${parts.join("\n\n")}`
    : `I couldn’t find clear signals in that text. Try a sentence each on what went well and where you struggled.${nanoNote}`;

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
      ...(reports.length ? [{ to: "learningCoach" as const, intent: "recommend", args: {}, reason: "weak spots found", auto: false, label: "What should I learn next?" }] : []),
      { to: "interviewCoach", intent: "patterns", args: {}, reason: "see patterns", auto: false, label: "Show my interview patterns" },
    ],
  };
}

/** Primary path: rejected application in the tracker → stage + stored step notes. */
async function fromApplication(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const app = findApplication(req, ctx);
  if (!app) {
    return {
      agent: "interviewCoach",
      intent: req.intent,
      ok: false,
      text: "Pick a rejected application in **My applications** (or name the company) so I can read its roadmap and interview notes.",
      data: { insights: [], rejections: [] },
      engine: "none",
      where: "LOCAL",
      stored: [],
    };
  }
  if (app.status !== "rejected") {
    return {
      agent: "interviewCoach",
      intent: req.intent,
      ok: false,
      text: `${app.vacancy_title} at ${app.company_name} isn’t marked **Rejected** yet. Change the status in My applications first — then I can coach from that rejection.`,
      data: { insights: [], rejections: [] },
      engine: "none",
      where: "LOCAL",
      stored: [],
    };
  }

  const stage = classifyRejectionStage(app);
  const chunks = collectApplicationNotes(app);
  const corpus = applicationNotesCorpus(app);
  const advice = adviceForRejectionStage(app, stage, corpus);

  let insights: NoteInsight[] = [];
  let localRejections: ReturnType<typeof analyzeNotesLocally>["rejections"] = [];
  let engine: AgentEngine = "rules";
  if (corpus.length >= 40) {
    const local = analyzeNotesLocally(corpus, { kind: "notes" });
    insights = local.insights;
    localRejections = local.rejections;
    if (ctx.app.device === "available") {
      try {
        const res = await ctx.app.runner.json("ONLY_ON_DEVICE", notesPrompt(corpus), NOTES_SCHEMA);
        if (res.where === "LOCAL") {
          const merged = mergeModelInsights(corpus, insights, res.data);
          insights = merged.insights;
          if (merged.kept) engine = "nano";
        }
      } catch {
        /* rules */
      }
    }
  }

  const now = ctx.now.getTime();
  const extraReports: WeaknessReport[] = [];
  for (const g of advice.focusGaps) {
    const sid = await putSkill(ctx.store, ctx.uid, g.label, g.kind, "interviewCoach", "rules", now);
    if (sid) {
      extraReports.push({
        skillId: sid,
        label: g.label,
        kind: g.kind,
        agent: "interviewCoach",
        engine: "rules",
        ref: stableId("stage", app.id, stage, g.label),
        evidence: {
          applicationId: app.id,
          company: app.company_name,
          stage: REJECTION_STAGE_SHORT[stage] ?? stage,
          origin: "stage_template",
          at: now,
        },
      });
    }
  }

  const { insightDocs, rejectionDocs, stored, reports, noteId } = await persistAnalysis(ctx, {
    text: corpus || `${stage}:${app.id}`,
    insights,
    localRejections,
    engine,
    app,
    companyName: app.company_name,
    extraReports,
  });

  const parts = [
    `**${advice.headline}** — ${app.vacancy_title} at ${app.company_name}`,
    "",
    advice.meaning,
    "",
    "**What to do next**",
    ...advice.actions.map((a) => `- ${a}`),
  ];
  if (chunks.length) {
    parts.push("", `**Notes already on this application** (${chunks.length})`);
    for (const c of chunks.slice(0, 6)) parts.push(`- *${c.label}:* ${c.text.slice(0, 180)}${c.text.length > 180 ? "…" : ""}`);
  } else if (advice.needsConversation) {
    parts.push("", "There’s little written feedback on the steps. Tell Soarli what was asked and how it went — I’ll coach from that without inventing CV facts.");
  }
  if (insightDocs.length) {
    parts.push("", "**Signals from your notes**");
    for (const i of insightDocs.slice(0, 6)) parts.push(`- ${i.label}${i.evidence ? ` — ${quote(i.evidence)}` : ""}`);
  }
  if (rejectionDocs.length) {
    parts.push("", "**Rejection wording found in notes**");
    for (const r of rejectionDocs) parts.push(`- ${r.label}${r.evidence ? ` — ${quote(r.evidence)}` : ""}`);
  }

  return {
    agent: "interviewCoach",
    intent: req.intent,
    ok: true,
    text: parts.join("\n"),
    data: { noteId, insights: insightDocs, rejections: rejectionDocs, stage, advice, noteChunks: chunks },
    engine,
    where: "LOCAL",
    stored,
    choices: advice.talkPrompts.slice(0, 2).map((p) => ({ label: p.length > 60 ? `${p.slice(0, 57)}…` : p, value: p })),
    handoffs: [
      { to: "learningCoach", intent: "recommend", args: {}, reason: `stage ${stage}`, auto: false, label: "What should I learn next?" },
      ...(stage === "cv_screen"
        ? [{ to: "jobScout" as const, intent: "top_matches", args: {}, reason: "CV screen", auto: false, label: "Show my top matches" }]
        : []),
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
      text: "No rejection coaching yet. Open a **Rejected** application in My applications and tap **Learn from this rejection**.",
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
    text: `Patterns across ${p.notes} analysed note${p.notes === 1 ? "" : "s"}:\n\n${parts.join("\n\n")}`,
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
    strong: countPatterns(
      insights.filter((i) => i.kind === "went_well"),
      (i) => i.skillId ?? `l:${i.label}`,
      (i) => i.label.replace(/^Strong on /, ""),
      (i) => i.evidence,
    ),
    notes: new Set([...insights, ...rejections].map((d) => d.noteId)).size,
  };
}

export const interviewCoachAgent: Agent<AgentContext> = {
  meta: AGENT_META.interviewCoach,
  async run(req, ctx) {
    if (req.intent === "from_application") return fromApplication(req, ctx);
    if (req.intent === "analyze_notes") return analyze(req, ctx);
    if (req.intent === "patterns") return patterns(req, ctx);
    return runLegacyEngine("interviewCoach", req, ctx);
  },
};

export { REJECTION_STAGE_LABEL };
