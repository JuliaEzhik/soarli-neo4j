import {
  AGENT_META,
  appendFeedbackQuestion,
  appsInScope,
  buildAnswerScope,
  buildLearningFeedbackDoc,
  buildLearningPlan,
  classifyRejectionStage,
  computePeriodInsightsFromApplications,
  deriveTipPreferences,
  differentTipsIntro,
  exhaustedTipsMessage,
  feedbackAck,
  feedbackFormatChips,
  feedbackRatingChips,
  feedbackReasonChips,
  formatLearningPlanMarkdown,
  isAnswerScopeFresh,
  isFinalLearningFeedback,
  isAllowedLearningSearchGap,
  learningSearchNeedTag,
  parsePeriodFromText,
  planFormats,
  planResourceIds,
  REJECTION_STAGE_SHORT,
  rejectedInScope,
  scopeHasThinRejectionData,
  scopePeriodLabel,
  scopeWeaknessesToApplications,
  shouldAskTipFeedback,
  stableId,
  syncLearningFeedback,
  type ScopeThemeFinding,
  type Agent,
  type AgentRequest,
  type AgentResult,
  type AnswerScope,
  type FeedbackPendingStep,
  type GraphLearnRow,
  type LearningFeedbackDoc,
  type LearningPlan,
  type LearningResourceDoc,
  type MatchedResource,
  type ParsedLearningFeedback,
  type ResourceFormat,
  type ReviewPeriod,
  type StoredRef,
  type TipPreferences,
  type TipRating,
  type TipReason,
  type WeaknessDoc,
  type WrongTopicContext,
} from "@soarli/core";
import { CloudDeclined, searchLearningResources } from "../../cloud.ts";
import { plainCloudError } from "../../cloudErrors.ts";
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
  /** Scope used for this answer (saved on ConversationFocus). */
  scope?: AnswerScope | null;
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
    const rows: GraphLearnRow[] = [];
    fromGraph.forEach((g, i) => {
      const count = Number(g.evidenceCount);
      if (!Number.isFinite(count) || count < 1) return;
      rows.push({
        gapId: `graph_insight_${i}`,
        label: g.insight.slice(0, 80) || `Insight ${i + 1}`,
        level: g.level,
        count,
      });
    });
    return rows;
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

function allowedWeaknessSearchLabels(weaknesses: WeaknessDoc[]): string[] {
  return weaknesses
    .filter((w) => (w.evidence ?? []).some((e) => e.origin === "cv_analysis" || e.origin === "stage_template"))
    .map((w) => w.label)
    .filter(Boolean);
}

function topSearchGap(
  plan: LearningPlan,
  opts: { weaknessLabels?: string[]; companies?: string[]; cvText?: string } = {},
): { label: string; origin: string; stage?: string } | null {
  const lead =
    plan.startHere.find((i) => i.gap.label) ||
    plan.items.find((i) => i.level === "pattern" || i.level === "possible_pattern") ||
    plan.items.find((i) => i.resources.length > 0) ||
    plan.items[0];
  if (!lead?.gap.label) return null;
  if (
    !isAllowedLearningSearchGap(lead.gap.label, {
      weaknessLabels: opts.weaknessLabels,
      companies: opts.companies,
      cvText: opts.cvText,
    })
  ) {
    return null;
  }
  // Note-extracted topics are not searchable unless they match a catalogue skill (checked above).
  if (lead.gap.origin === "your_notes" && !isAllowedLearningSearchGap(lead.gap.label, {})) return null;
  const stage = lead.gap.applications.map((a) => a.stage).find(Boolean);
  return { label: lead.gap.label, origin: lead.gap.origin, stage };
}

function actionChoices(plan: LearningPlan): Array<{ label: string; value: string }> {
  const periodLabel = plan.scope ? scopePeriodLabel(plan.scope) : null;
  const reviewValue = periodLabel
    ? `Review my rejections for ${periodLabel}`
    : "Review my rejections";
  const choices = [{ label: "Review my rejections", value: reviewValue }];
  const companies = [
    ...new Set(plan.items.flatMap((i) => i.gap.applications.map((a) => a.company).filter(Boolean))),
  ];
  if (companies[0]) {
    choices.push({ label: `Open ${companies[0]}`, value: `Open ${companies[0]}` });
  }
  const searchGap = topSearchGap(plan, {
    companies: companies.filter(Boolean) as string[],
  });
  if (searchGap) {
    choices.push({
      label: `Search online for ${searchGap.label}`,
      value: `Search online for ${searchGap.label}`,
    });
  }
  return choices;
}

function parseSearchGapFromText(text: string): string | null {
  const m = text.match(
    /(?:search online for|find courses? for|online (?:courses?|resources?) for)\s+(.+?)(?:\?|$)/i,
  );
  const raw = m?.[1]?.trim().replace(/[.?]$/, "") || "";
  return raw || null;
}

function formatOnlineSearchAnswer(
  gaps: string[],
  result: { text: string; sources: Array<{ uri: string; title: string }> },
): string {
  const label = gaps.map((g) => `**${g}**`).join(", ");
  const lines = [
    `Online finds for ${label} (Google Search; you approved this query):`,
    "",
    "_Grounded links — not checked by Soarli (separate from the verified catalogue):_",
    "",
  ];
  const seen = new Set<string>();
  for (const s of result.sources.slice(0, 5)) {
    if (!s.uri || seen.has(s.uri)) continue;
    seen.add(s.uri);
    const title = s.title || s.uri;
    lines.push(`- [${title}](${s.uri})`);
  }
  if (seen.size === 0 && result.text.trim()) {
    lines.push(result.text.trim().slice(0, 1200));
  } else if (seen.size === 0) {
    lines.push("No web sources came back. The on-device catalog tips above still apply.");
  }
  lines.push(
    "",
    "_Already on device:_ keep the catalog tips from the previous answer — these links are extras and are not stored as learning resources.",
  );
  return lines.join("\n");
}

function gapMeta(plan: LearningPlan): { gapIds: string[]; gapLabels: string[] } {
  return {
    gapIds: plan.items.map((i) => i.gap.gapId),
    gapLabels: plan.items.map((i) => i.gap.label),
  };
}

function resolveLearningScope(req: AgentRequest, ctx: AgentContext): { scope: AnswerScope; statedDefault: boolean } {
  const focus = ctx.legacy?.runtime?.conversationFocus;
  const text = String(req.text ?? "");
  const fromArgs = typeof req.args?.period === "string" ? parsePeriodFromText(req.args.period) : null;
  const fromText = parsePeriodFromText(text);
  const stayThin = /\bstay with\b/i.test(text);
  const useAll = /\buse all history\b/i.test(text) || fromArgs === "all history";

  let period: ReviewPeriod | null =
    useAll ? "all history" : fromArgs || fromText || null;
  if (!period && isAnswerScopeFresh(focus?.turnsSinceFocus) && focus?.lastScope) {
    period = stayThin ? focus.lastScope.period : focus.lastScope.period;
  }
  if (!period && isAnswerScopeFresh(focus?.turnsSinceFocus) && focus?.lastPeriod) {
    period = parsePeriodFromText(focus.lastPeriod);
  }

  const statedDefault = !period;
  const resolved: ReviewPeriod = period ?? "all history";
  const industry =
    (typeof req.args?.industry === "string" && req.args.industry) ||
    (isAnswerScopeFresh(focus?.turnsSinceFocus) ? focus?.lastScope?.industry : undefined) ||
    null;

  const previous = focus?.lastScope;
  if (industry && isAnswerScopeFresh(focus?.turnsSinceFocus) &&
      previous?.industry === industry && previous.period === resolved) {
    return { scope: { ...previous, source: "learning" }, statedDefault };
  }
  return {
    scope: buildAnswerScope({
      apps: ctx.applications,
      period: resolved,
      now: ctx.now.getTime(),
      industry,
      source: "learning",
    }),
    statedDefault,
  };
}

function emptyScopeMessage(scope: AnswerScope): string {
  const label = scopePeriodLabel(scope);
  if (scope.period === "last week") {
    return `${label} has no rejections, so there’s nothing to learn from this week yet.`;
  }
  if (scope.period === "last 30 days") {
    return `${label} has no rejections, so there’s nothing to learn from this period yet.`;
  }
  return `${label} has no rejections, so there’s nothing to learn from this period yet.`;
}

function thinScopeChips(
  ctx: AgentContext,
  scope: AnswerScope,
  empty: boolean,
): Array<{ label: string; value: string }> {
  const chips: Array<{ label: string; value: string }> = [
    { label: "Use all history", value: "Use all history for tips" },
  ];
  if (empty) {
    const month = buildAnswerScope({
      apps: ctx.applications,
      period: "last 30 days",
      now: ctx.now.getTime(),
      source: "learning",
    });
    if (scope.period !== "last 30 days" && month.rejectionIds.length > 0) {
      chips.push({ label: "Last 30 days", value: "What should I learn next? (Last 30 days)" });
    }
    return chips;
  }
  chips.push({
    label: `Stay with ${scopePeriodLabel(scope).toLowerCase()}`,
    value: `Stay with ${scopePeriodLabel(scope).toLowerCase()} for tips`,
  });
  return chips;
}

function themeDimensionRank(dimension: string): number {
  if (dimension === "gap") return 0;
  if (dimension === "topic") return 1;
  if (dimension === "roleFamily") return 2;
  if (dimension === "industry") return 3;
  if (dimension === "stage") return 4;
  return 5;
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
    scope?: AnswerScope;
    statedDefault?: boolean;
    acceptThin?: boolean;
  },
): Promise<Result> {
  const weaknesses = await ctx.store.list<WeaknessDoc>("weaknesses", { limit: 50 });
  const scope =
    opts.scope ??
    buildAnswerScope({
      apps: ctx.applications,
      period: "all history",
      now: ctx.now.getTime(),
      source: "learning",
    });
  const scopedRejected = rejectedInScope(ctx.applications, scope);
  const rejectedCount =
    scope.period === "all history" && !scope.industry
      ? ctx.applications.filter((a) => a.status === "rejected").length
      : scopedRejected.length;
  const screen = Boolean(opts.screen);
  const graphRows = await graphRowsForPlan(ctx);
  const tipFeedback = await loadFeedback(ctx);
  const preferences =
    opts.preferences ??
    deriveTipPreferences(tipFeedback, {
      scopePeriod: scope.period,
      scopeIndustry: scope.industry ?? null,
    });

  // Gaps must be evidenced by applications in this scope (map jobId → application). Never use legacy refs.
  const scopeAppIds = new Set(scope.rejectionIds.length ? scope.rejectionIds : scope.applicationIds);
  const useAllHistory = scope.period === "all history" && !scope.industry;
  let scopedWeaknesses = useAllHistory
    ? weaknesses
    : scopeWeaknessesToApplications(weaknesses, scopeAppIds, ctx.applications);

  // One rejection, no evidenced gaps → stage-template tips for that application only.
  if (!useAllHistory && scopedRejected.length === 1 && scopedWeaknesses.length === 0) {
    const onlyId = scopedRejected[0]!.id;
    scopedWeaknesses = scopeWeaknessesToApplications(
      weaknesses.filter((w) => (w.evidence ?? []).some((e) => e.origin === "stage_template")),
      new Set([onlyId]),
      ctx.applications,
    );
  }

  let introNote = opts.introNote;
  if (!introNote) {
    const latest = tipFeedback[0];
    const reason = latest?.reason;
    if (
      latest &&
      (reason === "too_basic" || reason === "too_advanced" || reason === "too_long") &&
      preferences.excludedResourceIds.length &&
      latest.gapIds.some((id) => scopedWeaknesses.some((w) => w.skillId === id))
    ) {
      introNote = differentTipsIntro(latest.gapLabels.length ? latest.gapLabels : ["these gaps"], reason);
    }
  }

  const emptyPeriod = !useAllHistory && rejectedCount === 0;
  const thin = !opts.acceptThin && !screen && !emptyPeriod && scopeHasThinRejectionData(scope);
  // Never leak all-history gaps into a thinner period.
  const planWeaknesses = emptyPeriod ? [] : scopedWeaknesses;

  const periodInsights = computePeriodInsightsFromApplications(
    ctx.uid,
    scope.industry ? appsInScope(ctx.applications, scope) : ctx.applications,
    scope.period,
    ctx.now.getTime(),
  );
  const sortedThemes = [...periodInsights.insights].sort((a, b) => {
    const rank = (l: string) => (l === "pattern" ? 0 : l === "possible_pattern" ? 1 : 2);
    return (
      rank(a.level) - rank(b.level) ||
      themeDimensionRank(a.dimension) - themeDimensionRank(b.dimension) ||
      b.evidenceCount - a.evidenceCount
    );
  });
  const topTheme =
    sortedThemes.find((t) => t.dimension !== "stage") ??
    sortedThemes[0];
  const strongestTheme: ScopeThemeFinding | null =
    !emptyPeriod && topTheme && (topTheme.level === "pattern" || topTheme.level === "possible_pattern")
      ? {
          label: topTheme.label,
          dimension: topTheme.dimension,
          level: topTheme.level,
          evidenceCount: topTheme.evidenceCount,
          rejectionTotal: periodInsights.rejectedInPeriod.length || rejectedCount,
        }
      : null;
  const roleFamilyTheme = sortedThemes.find(
    (t) =>
      t.dimension === "roleFamily" && (t.level === "pattern" || t.level === "possible_pattern"),
  );
  const roleTheme: ScopeThemeFinding | null =
    !emptyPeriod && roleFamilyTheme
      ? {
          label: roleFamilyTheme.label,
          dimension: "roleFamily",
          level: roleFamilyTheme.level,
          evidenceCount: roleFamilyTheme.evidenceCount,
          rejectionTotal: periodInsights.rejectedInPeriod.length || rejectedCount,
        }
      : null;

  const rejectionExamples = scopedRejected.slice(0, 3).map((a) => ({
    company: a.company_name || "Unknown company",
    role: a.vacancy_title || "role",
    stage: REJECTION_STAGE_SHORT[classifyRejectionStage(a)],
  }));

  const defaultNote =
    opts.statedDefault && scope.period === "all history"
      ? "No recent period in this chat — using all history."
      : undefined;

  const plan = emptyPeriod
    ? buildLearningPlan({
        weaknesses: [],
        rejectedCount: 0,
        forChat: !screen,
        introNote: emptyScopeMessage(scope),
        scope,
      })
    : buildLearningPlan({
        weaknesses: planWeaknesses,
        rejectedCount,
        graphRows: useAllHistory ? graphRows : [],
        forChat: !screen,
        maxResourcesPerGap: screen ? 4 : 2,
        maxResourcesTotal: screen ? Number.POSITIVE_INFINITY : 5,
        preferences,
        excludeResourceIds: opts.excludeResourceIds,
        introNote: introNote || defaultNote,
        scope,
        rejectionExamples,
        strongestTheme,
        ...(roleTheme ? { roleTheme } : {}),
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
  let text = emptyPeriod
    ? emptyScopeMessage(scope)
    : formatLearningPlanMarkdown(plan, { forChat: !screen });

  // Chips only — EvidenceSummary already says "one data point" / empty once in the plan text.
  const scopeChoiceChips =
    emptyPeriod || thin ? thinScopeChips(ctx, scope, emptyPeriod) : [];

  const ask =
    plan.uniqueResources.length > 0 &&
    (opts.skipRatedCheck || shouldAskTipFeedback(plan, await ratedPlanIds(ctx)));
  const resourceIds = planResourceIds(plan);
  const formats = planFormats(plan);
  const gaps = gapMeta(plan);
  const choices = [
    ...scopeChoiceChips,
    ...(ask ? feedbackRatingChips() : []),
    ...actionChoices(plan),
  ];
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
      weaknessCount: scopedWeaknesses.length,
      resourceCount: plan.uniqueResources.length,
      scope,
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

function targetLead(args: Record<string, unknown> | undefined): string | null {
  const target = args?.target;
  if (!target || typeof target !== "object") return null;
  const t = target as Record<string, unknown>;
  if (typeof t.title === "string" && t.title.trim()) {
    const company = typeof t.company === "string" && t.company.trim() ? t.company.trim() : null;
    const industry = typeof t.industry === "string" && t.industry.trim() ? t.industry.trim() : null;
    const where = [company, industry].filter(Boolean).join(", ");
    return where
      ? `For **${t.title.trim()}** roles (like ${where})…`
      : `For **${t.title.trim()}** roles…`;
  }
  if (Array.isArray(t.titles) && t.titles.length) {
    const names = t.titles.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 3);
    if (names.length) return `For these roles (**${names.join("**, **")}**)…`;
  }
  return null;
}

async function recommend(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const text = String(req.text ?? "");
  const acceptThin = /\bstay with\b/i.test(text);
  const { scope, statedDefault } = resolveLearningScope(req, ctx);
  const lead = targetLead(req.args);
  const result = await buildRecommendResult(ctx, {
    intent: "recommend",
    screen: req.args?.screen === "learnNext",
    scope,
    statedDefault,
    acceptThin,
    introNote: lead ?? undefined,
  });
  if (lead && !result.data.plan.introNote) {
    result.data.plan.introNote = lead;
    result.text = formatLearningPlanMarkdown(result.data.plan, { forChat: true });
  } else if (lead && result.data.plan.introNote && !result.text.startsWith(lead.slice(0, 12))) {
    result.text = `${lead}\n\n${result.text}`;
  }
  return result;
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
  const focusScope = focus?.lastScope;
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
      scopePeriod: focusScope?.period,
      scopeIndustry: focusScope?.industry,
      scopeRejectionIds: focusScope?.rejectionIds,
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
    const preferences = deriveTipPreferences(prior, {
      scopePeriod: tipDoc.scopePeriod ?? focusScope?.period ?? null,
      scopeIndustry: tipDoc.scopeIndustry ?? focusScope?.industry ?? null,
    });
    const next = await buildRecommendResult(ctx, {
      intent: "feedback",
      preferences,
      excludeResourceIds: resourceIds,
      skipRatedCheck: true,
      scope: focusScope ?? undefined,
      acceptThin: true,
    });
    next.stored = [...stored, ...next.stored];
    const freshLabels = next.data.plan.items
      .filter((i) => i.resources.length && i.gap.origin !== "stage_template")
      .map((i) => i.gap.label);
    if (freshLabels.length) {
      next.data.plan.introNote = differentTipsIntro(freshLabels, parsed.reason);
    } else if (next.data.plan.otherTips?.length || next.data.plan.uniqueResources.length) {
      next.data.plan.introNote = "Here are other tips from this scope:";
    }
    next.text = formatLearningPlanMarkdown(next.data.plan, { forChat: true });
    if (shouldAskTipFeedback(next.data.plan, await ratedPlanIds(ctx))) {
      next.text = appendFeedbackQuestion(next.text);
    }
    if (!next.data.plan.uniqueResources.length && !next.data.plan.otherTips?.length) {
      const labels = next.data.plan.exhaustedLabels?.length
        ? next.data.plan.exhaustedLabels
        : gapLabels.length
          ? gapLabels
          : tipDoc.gapLabels;
      next.text = [
        exhaustedTipsMessage(labels.length ? labels : ["these gaps"]),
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

async function searchOnline(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const focus = ctx.legacy?.runtime?.conversationFocus;
  const fromArgs = typeof req.args?.gap === "string" ? req.args.gap.trim() : "";
  const fromText = parseSearchGapFromText(String(req.text ?? ""));
  const fromFocus = focus?.lastLearningGapLabels?.[0] ?? "";
  const gapLabel = fromArgs || fromText || fromFocus;
  const empty = emptyData(buildLearningPlan({ weaknesses: [], rejectedCount: 0 }));
  const weaknesses = await ctx.store.list<WeaknessDoc>("weaknesses", { limit: 50 }).catch(() => [] as WeaknessDoc[]);
  const companies = [...new Set(ctx.applications.map((a) => a.company_name).filter(Boolean))] as string[];
  const weaknessLabels = allowedWeaknessSearchLabels(weaknesses);
  const inScopeGaps = [
    ...new Set([...(focus?.lastLearningGapLabels ?? []), ...weaknessLabels].filter(Boolean)),
  ].filter((g) => isAllowedLearningSearchGap(g, { weaknessLabels, companies, cvText: ctx.app.profile.cvText }));

  const refuse = (chips: string[]) => ({
    agent: "learningCoach" as const,
    intent: "search_online",
    ok: true,
    text: "I can only search for a skill name, e.g. dbt or SQL. Which skill?",
    data: empty,
    engine: "rules" as const,
    where: "LOCAL" as const,
    stored: [] as StoredRef[],
    choices: chips.slice(0, 3).map((g) => ({ label: `Search online for ${g}`, value: `Search online for ${g}` })),
  });

  if (!gapLabel) {
    return {
      ...refuse(inScopeGaps.length ? inScopeGaps : ["dbt", "SQL"]),
      text: "Tell me which skill to search for — for example “Search online for dbt” — or ask what to learn next first.",
      choices: [{ label: "What should I learn next?", value: "What should I learn next?" }],
    };
  }

  if (
    !isAllowedLearningSearchGap(gapLabel, {
      weaknessLabels,
      companies,
      cvText: ctx.app.profile.cvText,
    })
  ) {
    return refuse(inScopeGaps.length ? inScopeGaps : ["dbt", "SQL"]);
  }

  const match =
    weaknesses.find((w) => w.label.toLowerCase() === gapLabel.toLowerCase()) ||
    weaknesses.find((w) => w.label.toLowerCase().includes(gapLabel.toLowerCase()) || gapLabel.toLowerCase().includes(w.label.toLowerCase()));
  if (match?.evidence?.every((e) => e.origin === "your_notes") && !isAllowedLearningSearchGap(gapLabel, {})) {
    return refuse(inScopeGaps.length ? inScopeGaps : ["dbt", "SQL"]);
  }
  const needTag = learningSearchNeedTag({
    origin: match?.evidence?.[0]?.origin,
    stage: match?.evidence?.[0]?.stage,
  });

  try {
    const grounded = await searchLearningResources(ctx.app, {
      gaps: [gapLabel],
      needTag,
      weaknessLabels,
      companies,
    });
    return {
      agent: "learningCoach",
      intent: "search_online",
      ok: true,
      text: formatOnlineSearchAnswer([gapLabel], grounded),
      data: empty,
      engine: "cloud",
      where: "CLOUD",
      stored: [],
      choices: [
        { label: "What should I learn next?", value: "What should I learn next?" },
        { label: "Review my rejections", value: "Review my rejections" },
      ],
    };
  } catch (e) {
    const note =
      e instanceof CloudDeclined
        ? "Cloud declined — nothing was sent. The on-device catalog tips still apply."
        : `${plainCloudError(e)} The on-device catalog tips still apply.`;
    return {
      agent: "learningCoach",
      intent: "search_online",
      ok: true,
      text: note,
      data: empty,
      engine: "rules",
      where: "LOCAL",
      stored: [],
      choices: [{ label: "What should I learn next?", value: "What should I learn next?" }],
    };
  }
}

export const learningCoachAgent: Agent<AgentContext> = {
  meta: AGENT_META.learningCoach,
  async run(req, ctx) {
    if (req.intent === "recommend") return recommend(req, ctx);
    if (req.intent === "feedback") return feedback(req, ctx);
    if (req.intent === "search_online") return searchOnline(req, ctx);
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
