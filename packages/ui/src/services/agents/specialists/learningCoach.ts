import {
  AGENT_META,
  appendFeedbackQuestion,
  buildLearningFeedbackDoc,
  buildLearningPlan,
  deriveTipPreferences,
  differentTipsIntro,
  feedbackAck,
  feedbackFormatChips,
  feedbackRatingChips,
  feedbackReasonChips,
  formatLearningPlanMarkdown,
  isFinalLearningFeedback,
  planFormats,
  planResourceIds,
  shouldAskTipFeedback,
  stableId,
  syncLearningFeedback,
  type Agent,
  type AgentRequest,
  type AgentResult,
  type FeedbackPendingStep,
  type GraphLearnRow,
  type LearningFeedbackDoc,
  type LearningPlan,
  type LearningResourceDoc,
  type MatchedResource,
  type ParsedLearningFeedback,
  type ResourceFormat,
  type StoredRef,
  type TipPreferences,
  type TipRating,
  type TipReason,
  type WeaknessDoc,
  type WrongTopicContext,
} from "@soarli/core";
import type { AgentContext } from "../context.ts";
import { learnNextFromGraph } from "../graphReads.ts";

export interface LearnGroup {
  skillId: string;
  label: string;
  kind: WeaknessDoc["kind"];
  occurrences: number;
  reportedBy: WeaknessDoc["reportedBy"];
  level: string;
  count: number;
  origin: string;
  resources: Array<{
    id: string;
    title: string;
    url: string;
    provider: string;
    format: LearningResourceDoc["format"];
    free: boolean;
    why: string;
    verifiedAt: string;
  }>;
}

/** @deprecated Prefer `plan` — kept so older Learn next UI doesn't crash mid-HMR. */
export interface PatternLearnGroup {
  insight: string;
  level: string;
  levelLabel: string;
  courses: Array<{ title: string; provider: string; url: string; free: boolean }>;
}

export interface LearningCoachData {
  plan: LearningPlan;
  groups: LearnGroup[];
  /** Always empty after Phase 3 — patterns are merged into `plan`. */
  patternGroups: PatternLearnGroup[];
  weaknessCount: number;
  resourceCount: number;
  /** Tip-feedback state for ConversationFocus (Phase 1). */
  feedback?: {
    ask: boolean;
    planId: string;
    resourceIds: string[];
    formats: string[];
    gapIds: string[];
    gapLabels: string[];
    pending: FeedbackPendingStep | null;
    ratedPlanId?: string;
  };
}

type Result = AgentResult<LearningCoachData>;

function toGroups(plan: LearningPlan): LearnGroup[] {
  return plan.items.map((item) => ({
    skillId: item.gap.gapId,
    label: item.gap.label,
    kind: item.gap.kind,
    occurrences: item.count,
    reportedBy: {},
    level: item.level,
    count: item.count,
    origin: item.gap.origin,
    resources: item.resources.map((m) => ({
      id: m.resource.id,
      title: m.resource.title,
      url: m.resource.url,
      provider: m.resource.provider,
      format: m.resource.format,
      free: m.resource.free,
      why: m.why,
      verifiedAt: m.verifiedAt,
    })),
  }));
}

async function storeMatches(ctx: AgentContext, matches: MatchedResource[]): Promise<StoredRef[]> {
  const now = ctx.now.getTime();
  const stored: StoredRef[] = [];
  for (const m of matches) {
    const id = stableId("lr", m.resource.id, ...m.weaknessIds.slice().sort());
    const doc: LearningResourceDoc = {
      id,
      uid: ctx.uid,
      createdAt: now,
      source: "learningCoach",
      engine: "rules",
      resourceId: m.resource.id,
      title: m.resource.title,
      url: m.resource.url,
      provider: m.resource.provider,
      format: m.resource.format,
      free: m.resource.free,
      weaknessIds: m.weaknessIds,
      why: m.why,
      verifiedAt: m.verifiedAt,
    };
    await ctx.store.put("learningResources", doc);
    stored.push({ collection: "learningResources", id });
  }
  return stored;
}

async function graphRowsForPlan(ctx: AgentContext): Promise<GraphLearnRow[]> {
  if (!ctx.graph) return [];
  try {
    const fromGraph = await learnNextFromGraph(ctx.graph, ctx.uid);
    return fromGraph.map((g, i) => ({
      gapId: `graph_insight_${i}`,
      label: g.insight.slice(0, 80) || `Insight ${i + 1}`,
      level: g.level,
      count: g.level === "pattern" ? 3 : g.level === "possible_pattern" ? 2 : 1,
    }));
  } catch {
    return [];
  }
}

async function loadFeedback(ctx: AgentContext): Promise<LearningFeedbackDoc[]> {
  return ctx.store.list<LearningFeedbackDoc>("learningFeedback", { limit: 100 }).catch(() => [] as LearningFeedbackDoc[]);
}

async function ratedPlanIds(ctx: AgentContext): Promise<string[]> {
  const fromFocus = ctx.legacy?.runtime?.conversationFocus?.ratedLearningPlanIds ?? [];
  const stored = await loadFeedback(ctx);
  return [...new Set([...fromFocus, ...stored.map((d) => d.planId)])];
}

function actionChoices(plan: LearningPlan): Array<{ label: string; value: string }> {
  const choices = [{ label: "Review my rejections", value: "Review my rejections" }];
  const companies = [
    ...new Set(plan.items.flatMap((i) => i.gap.applications.map((a) => a.company).filter(Boolean))),
  ];
  if (companies[0]) {
    choices.push({ label: `Open ${companies[0]}`, value: `Open ${companies[0]}` });
  }
  return choices;
}

function gapMeta(plan: LearningPlan): { gapIds: string[]; gapLabels: string[] } {
  return {
    gapIds: plan.items.map((i) => i.gap.gapId),
    gapLabels: plan.items.map((i) => i.gap.label),
  };
}

async function buildRecommendResult(
  ctx: AgentContext,
  opts: {
    intent: string;
    screen?: boolean;
    preferences?: TipPreferences | null;
    excludeResourceIds?: string[];
    introNote?: string;
    skipRatedCheck?: boolean;
  },
): Promise<Result> {
  const weaknesses = await ctx.store.list<WeaknessDoc>("weaknesses", { limit: 50 });
  const rejectedCount = ctx.applications.filter((a) => a.status === "rejected").length;
  const screen = Boolean(opts.screen);
  const graphRows = await graphRowsForPlan(ctx);
  const tipFeedback = await loadFeedback(ctx);
  const preferences = opts.preferences ?? deriveTipPreferences(tipFeedback);

  let introNote = opts.introNote;
  if (!introNote) {
    const latest = tipFeedback[0];
    const reason = latest?.reason;
    if (
      latest &&
      (reason === "too_basic" || reason === "too_advanced" || reason === "too_long") &&
      preferences.excludedResourceIds.length &&
      latest.gapIds.some((id) => weaknesses.some((w) => w.skillId === id))
    ) {
      introNote = differentTipsIntro(latest.gapLabels.length ? latest.gapLabels : ["these gaps"], reason);
    }
  }

  const plan = buildLearningPlan({
    weaknesses,
    rejectedCount,
    graphRows,
    forChat: !screen,
    maxResourcesPerGap: screen ? 4 : 2,
    maxResourcesTotal: screen ? Number.POSITIVE_INFINITY : 5,
    preferences,
    excludeResourceIds: opts.excludeResourceIds,
    introNote,
  });

  const matches: MatchedResource[] = plan.uniqueResources.map((u) => ({
    resource: u.resource,
    verifiedAt: u.verifiedAt,
    weaknessIds: u.gapIds,
    why: u.whyByGap[u.gapIds[0]!] ?? u.resource.why,
    whyByGap: u.whyByGap,
  }));
  const stored = matches.length ? await storeMatches(ctx, matches) : [];
  const groups = toGroups(plan);
  let text = formatLearningPlanMarkdown(plan, { forChat: !screen });

  const ask =
    plan.uniqueResources.length > 0 &&
    (opts.skipRatedCheck || shouldAskTipFeedback(plan, await ratedPlanIds(ctx)));
  const resourceIds = planResourceIds(plan);
  const formats = planFormats(plan);
  const gaps = gapMeta(plan);
  const choices = ask ? [...feedbackRatingChips(), ...actionChoices(plan)] : actionChoices(plan);
  if (ask) text = appendFeedbackQuestion(text);

  return {
    agent: "learningCoach",
    intent: opts.intent,
    ok: true,
    text,
    data: {
      plan,
      groups,
      patternGroups: [],
      weaknessCount: weaknesses.length,
      resourceCount: plan.uniqueResources.length,
      feedback: ask
        ? {
            ask: true,
            planId: plan.id,
            resourceIds,
            formats,
            gapIds: gaps.gapIds,
            gapLabels: gaps.gapLabels,
            pending: "rate",
          }
        : {
            ask: false,
            planId: plan.id,
            resourceIds,
            formats,
            gapIds: gaps.gapIds,
            gapLabels: gaps.gapLabels,
            pending: null,
          },
    },
    engine: "rules",
    where: "LOCAL",
    stored,
    choices,
    handoffs: [
      { to: "jobScout", intent: "top_matches", args: {}, reason: "matches", auto: false, label: "Show my top matches" },
    ],
  };
}

async function recommend(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  return buildRecommendResult(ctx, {
    intent: "recommend",
    screen: req.args?.screen === "learnNext",
  });
}

function emptyData(plan: LearningPlan): LearningCoachData {
  return {
    plan,
    groups: [],
    patternGroups: [],
    weaknessCount: 0,
    resourceCount: plan.uniqueResources.length,
  };
}

async function feedback(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const focus = ctx.legacy?.runtime?.conversationFocus;
  const planId = String(req.args.planId ?? focus?.lastLearningPlanId ?? "");
  const resourceIds = (Array.isArray(req.args.resourceIds) ? req.args.resourceIds : focus?.lastLearningResourceIds ?? []).map(
    String,
  );
  const formats = (Array.isArray(req.args.formats) ? req.args.formats : focus?.lastLearningFormats ?? []).map(String);
  const gapIds = (Array.isArray(req.args.gapIds) ? req.args.gapIds : focus?.lastLearningGapIds ?? []).map(String);
  const gapLabels = (Array.isArray(req.args.gapLabels) ? req.args.gapLabels : focus?.lastLearningGapLabels ?? []).map(
    String,
  );

  const parsed: ParsedLearningFeedback = {
    rating: req.args.rating as TipRating | undefined,
    reason: req.args.reason as TipReason | undefined,
    preferredFormat: req.args.preferredFormat as ParsedLearningFeedback["preferredFormat"],
    skipReason: Boolean(req.args.skipReason),
  };

  // Chip path may only set rating; reason follow-up may arrive as prefer-format without preferredFormat yet.
  if (parsed.rating === "not_helpful" && !parsed.reason && !parsed.skipReason) {
    const text = feedbackAck(parsed);
    return {
      agent: "learningCoach",
      intent: "feedback",
      ok: true,
      text,
      data: {
        ...emptyData(buildLearningPlan({ weaknesses: [], rejectedCount: 0 })),
        feedback: {
          ask: true,
          planId,
          resourceIds,
          formats,
          gapIds,
          gapLabels,
          pending: "reason",
        },
      },
      engine: "rules",
      where: "LOCAL",
      stored: [],
      choices: feedbackReasonChips(),
    };
  }

  if (parsed.reason === "format" && !parsed.preferredFormat) {
    const fromPlan = formats.filter((f): f is ResourceFormat =>
      ["article", "course", "video", "book", "docs", "programme"].includes(f),
    );
    const useChips = feedbackFormatChips(
      fromPlan.length ? fromPlan : ["article", "course", "video", "docs"],
    );
    return {
      agent: "learningCoach",
      intent: "feedback",
      ok: true,
      text: feedbackAck({ rating: "not_helpful", reason: "format" }),
      data: {
        ...emptyData(buildLearningPlan({ weaknesses: [], rejectedCount: 0 })),
        feedback: {
          ask: true,
          planId,
          resourceIds,
          formats,
          gapIds,
          gapLabels,
          pending: "format",
        },
      },
      engine: "rules",
      where: "LOCAL",
      stored: [],
      choices: useChips,
    };
  }

  const stored: StoredRef[] = [];
  let tipDoc: LearningFeedbackDoc | null = null;
  if (isFinalLearningFeedback(parsed) && parsed.rating && planId) {
    tipDoc = buildLearningFeedbackDoc({
      uid: ctx.uid,
      planId,
      gapIds,
      gapLabels,
      resourceIds,
      formats,
      rating: parsed.rating,
      reason: parsed.skipReason ? undefined : parsed.reason,
      preferredFormat: parsed.preferredFormat,
      source: req.args.source === "chip" || req.args.source === "text" ? req.args.source : "text",
      now: ctx.now.getTime(),
    });
    await ctx.store.put("learningFeedback", tipDoc);
    stored.push({ collection: "learningFeedback", id: tipDoc.id });
    if (ctx.graph) {
      await syncLearningFeedback(ctx.graph, ctx.uid, tipDoc).catch(() => undefined);
    }
  }

  // "Show me different ones" → next unused verified set for the same gaps, ask again.
  if (parsed.rating === "different" && tipDoc) {
    const prior = await loadFeedback(ctx);
    const preferences = deriveTipPreferences(prior);
    const next = await buildRecommendResult(ctx, {
      intent: "feedback",
      preferences,
      excludeResourceIds: resourceIds,
      introNote: differentTipsIntro(gapLabels.length ? gapLabels : tipDoc.gapLabels, parsed.reason),
      skipRatedCheck: true,
    });
    next.stored = [...stored, ...next.stored];
    if (!next.data.plan.uniqueResources.length) {
      const label = gapLabels[0] || tipDoc.gapLabels[0] || "these gaps";
      next.text = [
        next.data.plan.stateNote || `I've shown all the tips I have for ${label}.`,
        "You can review your rejections or add interview notes for more signal.",
      ].join("\n\n");
      next.choices = [
        { label: "Review my rejections", value: "Review my rejections" },
        { label: "What should I learn next?", value: "What should I learn next?" },
      ];
      next.data.feedback = {
        ask: false,
        planId,
        resourceIds,
        formats,
        gapIds,
        gapLabels,
        pending: null,
        ratedPlanId: planId || undefined,
      };
    }
    return next;
  }

  let wrongTopicCtx: WrongTopicContext | undefined;
  if (parsed.reason === "wrong_topic") {
    const weaknesses = await ctx.store.list<WeaknessDoc>("weaknesses", { limit: 50 }).catch(() => [] as WeaknessDoc[]);
    const w = weaknesses.find((row) => gapIds.includes(row.skillId)) ?? weaknesses[0];
    const ev = w?.evidence?.[0];
    wrongTopicCtx = {
      origin: ev?.origin,
      company: ev?.company || focus?.lastCompany || undefined,
      stage: ev?.stage,
      label: w?.label || gapLabels[0],
    };
  }

  const text = feedbackAck(parsed, wrongTopicCtx);
  const wrongTopicChoices =
    parsed.reason === "wrong_topic"
      ? [
          { label: "Review my rejections", value: "Review my rejections" },
          { label: "What should I learn next?", value: "What should I learn next?" },
        ]
      : [];

  return {
    agent: "learningCoach",
    intent: "feedback",
    ok: true,
    text,
    data: {
      ...emptyData(buildLearningPlan({ weaknesses: [], rejectedCount: 0 })),
      feedback: {
        ask: false,
        planId,
        resourceIds,
        formats,
        gapIds,
        gapLabels,
        pending: null,
        ratedPlanId: planId || undefined,
      },
    },
    engine: "rules",
    where: "LOCAL",
    stored,
    choices: wrongTopicChoices,
  };
}

export const learningCoachAgent: Agent<AgentContext> = {
  meta: AGENT_META.learningCoach,
  async run(req, ctx) {
    if (req.intent === "recommend") return recommend(req, ctx);
    if (req.intent === "feedback") return feedback(req, ctx);
    return {
      agent: "learningCoach",
      intent: req.intent,
      ok: false,
      text: `Learning Coach doesn’t handle “${req.intent}”. Ask what to learn next.`,
      data: emptyData(buildLearningPlan({ weaknesses: [], rejectedCount: 0 })),
      engine: "none",
      where: "LOCAL",
      stored: [],
    };
  },
};
