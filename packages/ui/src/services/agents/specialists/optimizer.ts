import {
  AGENT_META,
  CRITERION_LABEL,
  deriveTipPreferences,
  guardInventedNumbers,
  improveLocally,
  optimizerPrompt,
  pastedPart,
  REPLY_CRITERIA,
  REPLY_KIND_LABEL,
  replyProgress,
  reportWeaknesses,
  scoreReply,
  stableId,
  tipPreferencesProgressLine,
  wordsOf,
  type Agent,
  type AgentEngine,
  type AgentRequest,
  type AgentResult,
  type LearningFeedbackDoc,
  type ReplyEvaluationDoc,
  type ReplyKind,
  type ReplyProgress,
  type StoredRef,
  type TipPreferences,
  type WeaknessReport,
} from "@soarli/core";
import type { AgentContext } from "../context.ts";
import { putCompany, putSkill } from "../persist.ts";
import { resolveJobTarget, stripDemo } from "../target.ts";

export interface OptimizerData {
  evaluation?: ReplyEvaluationDoc & { missingSkills: string[] };
  progress?: ReplyProgress;
  tipPreferences?: TipPreferences;
}

type Result = AgentResult<OptimizerData>;

const KINDS: readonly ReplyKind[] = ["cover_letter", "recruiter_email", "form_answer", "interview_answer"];

function replyText(req: AgentRequest): string {
  if (typeof req.args.text === "string") return req.args.text.trim();
  return pastedPart(req.text) || req.text.trim();
}

function bar(n: number): string {
  return "●".repeat(n) + "○".repeat(5 - n);
}

async function evaluate(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const text = replyText(req);
  if (wordsOf(text).length < 15) {
    return {
      agent: "optimizer",
      intent: req.intent,
      ok: false,
      text: "Paste the text you want scored after a colon, e.g. “Rate my cover letter: Dear …” — or use **Improve my reply** in the Coach tab.",
      data: {},
      engine: "none",
      where: "LOCAL",
      stored: [],
    };
  }
  const kind = (KINDS as readonly string[]).includes(String(req.args.kind)) ? (req.args.kind as ReplyKind) : undefined;
  const target = resolveJobTarget(req, ctx);
  const job = target ? { title: target.title, company: target.company, skills: target.skills } : null;
  const r = scoreReply(text, { kind, job });

  let improved = "";
  let improvedEngine: AgentEngine = "rules";
  if (ctx.app.device === "available") {
    try {
      const res = await ctx.app.runner.text("ONLY_ON_DEVICE", optimizerPrompt(text, r, job));
      if (res.where === "LOCAL" && res.text.trim()) {
        improved = guardInventedNumbers(res.text.trim(), [text, target?.description ?? ""]).text;
        improvedEngine = "nano";
      }
    } catch {
      // Fall back to the rule-based rewrite.
    }
  }
  if (!improved) improved = improveLocally(text, r);

  const now = ctx.now.getTime();
  const id = stableId("re", text);
  const companyId = target ? await putCompany(ctx.store, ctx.uid, target.company, "optimizer", "rules", now) : "";
  const reports: WeaknessReport[] = [];
  const gapIds: string[] = [];
  for (const label of r.gaps) {
    const sid = await putSkill(ctx.store, ctx.uid, label, "communication", "optimizer", "rules", now);
    if (!sid) continue;
    gapIds.push(sid);
    reports.push({ skillId: sid, label, kind: "communication", agent: "optimizer", engine: "rules", ref: id });
  }
  const doc: ReplyEvaluationDoc = {
    id,
    uid: ctx.uid,
    createdAt: now,
    source: "optimizer",
    engine: "rules",
    kind: r.kind,
    jobId: target?.job?.id ?? target?.app?.jobId ?? null,
    applicationId: target?.app?.id ?? null,
    companyId,
    scores: r.scores,
    overall: r.overall,
    improvements: r.improvements,
    improved,
    improvedEngine,
    gapIds,
    gapLabels: r.gaps,
    wordCount: r.wordCount,
    text,
  };
  await ctx.store.put("replyEvaluations", doc);
  await reportWeaknesses(ctx.store, ctx.uid, reports, now);
  const stored: StoredRef[] = [{ collection: "replyEvaluations", id }];

  const scoreLines = REPLY_CRITERIA.map((c) => `- ${CRITERION_LABEL[c]}: ${bar(r.scores[c])} ${r.scores[c]}/5`).join("\n");
  const tips = r.improvements.length ? r.improvements.map((t, i) => `${i + 1}. ${t}`).join("\n") : "Nothing major — this is solid.";
  const by = improvedEngine === "nano" ? "Gemini Nano on this device" : "local rules (placeholders where you need real details)";
  return {
    agent: "optimizer",
    intent: req.intent,
    ok: true,
    text: [
      `Your ${REPLY_KIND_LABEL[r.kind]}${target ? ` for ${target.title} at ${stripDemo(target.company)}` : ""}: **${r.overall}/5** (scored by a fixed local rubric, so you can compare over time)`,
      scoreLines,
      `**Top improvements**\n\n${tips}`,
      `**Improved version** — by ${by}:`,
      improved,
    ].join("\n\n"),
    data: { evaluation: { ...doc, missingSkills: r.missingSkills } },
    engine: improvedEngine === "nano" ? "nano" : "rules",
    where: "LOCAL",
    stored,
    handoffs: [
      { to: "optimizer", intent: "progress", args: {}, reason: "track scores", auto: false, label: "Show my reply progress" },
      ...(gapIds.length ? [{ to: "learningCoach" as const, intent: "recommend", args: {}, reason: "communication gaps", auto: false, label: "What should I learn next?" }] : []),
    ],
  };
}

async function progress(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const evals = await ctx.store.list<ReplyEvaluationDoc>("replyEvaluations", { limit: 200 });
  const tipFeedback = await ctx.store.list<LearningFeedbackDoc>("learningFeedback", { limit: 100 }).catch(() => [] as LearningFeedbackDoc[]);
  const tipPrefs = deriveTipPreferences(tipFeedback);
  const tipLine = tipPreferencesProgressLine(tipFeedback, tipPrefs);
  const p = replyProgress(evals.map((e) => ({ createdAt: e.createdAt, overall: e.overall, kind: e.kind, scores: e.scores, gapLabels: e.gapLabels ?? [] })));
  if (!p.points.length) {
    const emptyBits = [
      "No replies scored yet. Paste one in **Coach → Improve my reply** (or “Rate my answer: …” here).",
      tipLine,
    ].filter(Boolean);
    return {
      agent: "optimizer",
      intent: req.intent,
      ok: true,
      text: emptyBits.join("\n\n"),
      data: { progress: p, tipPreferences: tipPrefs },
      engine: "rules",
      where: "LOCAL",
      stored: [],
    };
  }
  const first = p.points[0];
  const last = p.points.at(-1)!;
  const delta = Math.round((last.overall - first.overall) * 10) / 10;
  const trend = p.trend
    ? REPLY_CRITERIA.map((c) => {
        const t = p.trend![c];
        const arrow = t.after > t.before ? "↑" : t.after < t.before ? "↓" : "→";
        return `- ${CRITERION_LABEL[c]}: ${t.before} ${arrow} ${t.after}`;
      }).join("\n")
    : "";
  const gaps = p.recurring.length ? p.recurring.map((g) => `- ${g.label} (${g.count}×)`).join("\n") : "No recurring weakness yet.";
  return {
    agent: "optimizer",
    intent: req.intent,
    ok: true,
    text: [
      `${p.points.length} repl${p.points.length === 1 ? "y" : "ies"} scored. Latest **${last.overall}/5**${p.points.length > 1 ? ` (${delta >= 0 ? "+" : ""}${delta} since the first)` : ""}.`,
      trend ? `**Per criterion (earlier → recent)**\n\n${trend}` : "",
      `**Recurring weaknesses (gap list)**\n\n${gaps}`,
      tipLine,
    ]
      .filter(Boolean)
      .join("\n\n"),
    data: { progress: p, tipPreferences: tipPrefs },
    engine: "rules",
    where: "LOCAL",
    stored: [],
    handoffs: p.recurring.length ? [{ to: "learningCoach", intent: "recommend", args: {}, reason: "recurring gaps", auto: false, label: "What should I learn next?" }] : [],
  };
}

export const optimizerAgent: Agent<AgentContext> = {
  meta: AGENT_META.optimizer,
  async run(req, ctx) {
    return req.intent === "progress" ? progress(req, ctx) : evaluate(req, ctx);
  },
};
