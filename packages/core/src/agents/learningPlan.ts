/**
 * Single evidence model for "What should I learn next?" (chat + Learn next screen).
 * Pure — no I/O. Graph rows (optional) merge into the same plan, never a second block.
 */
import type { AnswerScope } from "../answerScope.ts";
import { stageLabel } from "../graph/stages.ts";
import { scopePeriodLabel } from "../answerScope.ts";
import { insightLevelForEvidence } from "../graph/evidence.ts";
import type { InsightLevel } from "../graph/types.ts";
import { stableId } from "./ids.ts";
import type { CatalogResource, MatchedResource, ResourceCheck } from "./learningCoach.ts";
import { catalogHitCountForGap, matchResources, preferenceScoreForResource, verifiedCatalog } from "./learningCoach.ts";
import { isCatalogueSkill, normalizeSkill } from "../skills.ts";
import type { GapKind, WeaknessDoc, WeaknessEvidenceOrigin } from "./model.ts";
import type { TipPreferences } from "./optimizer.ts";
import {
  distinctApplicationCount,
  dominantOrigin,
  levelForWeakness,
} from "./weaknessEvidence.ts";

/** Strongest theme in the current AnswerScope (from period insights). */
export interface ScopeThemeFinding {
  label: string;
  dimension: "stage" | "industry" | "roleFamily" | "topic" | "gap";
  level: InsightLevel;
  evidenceCount: number;
  rejectionTotal: number;
}

/** One evidence picture for intro + tips — never contradict across sentences. */
export interface EvidenceSummary {
  scopeLabel: string;
  rejectionCount: number;
  strongest?: ScopeThemeFinding | null;
  /** Role-family Pattern in the same scope (when strongest is a gap). */
  roleTheme?: ScopeThemeFinding | null;
  items: PlanItem[];
  examples?: Array<{ company: string; role: string; stage?: string }>;
  period?: AnswerScope["period"];
}

export interface GapEvidence {
  gapId: string;
  label: string;
  kind: GapKind;
  origin: WeaknessEvidenceOrigin;
  applications: { id: string; company: string; stage?: string }[];
}

export interface PlanResource {
  resource: CatalogResource;
  verifiedAt: string;
  /** Gaps this resource helps (labels). */
  helpsWith: string[];
  gapIds: string[];
  /** Per-gap reason — never reuse another gap's sentence. */
  whyByGap: Record<string, string>;
}

export interface PlanItem {
  gap: GapEvidence;
  level: InsightLevel;
  count: number;
  resources: Array<{ resource: CatalogResource; verifiedAt: string; why: string }>;
}

export interface LearningPlan {
  /** Stable id for tip-feedback (gap + resource set). */
  id: string;
  rejectedCount: number;
  items: PlanItem[];
  /** Highest-priority gaps to lead with (chat: ≤2 gaps). */
  startHere: PlanItem[];
  stateNote: string;
  checkedAt: string;
  /** Deduped resources across the plan (chat: ≤5). */
  uniqueResources: PlanResource[];
  /** Optional lead-in (e.g. different tips after feedback). */
  introNote?: string;
  /** Gaps where every verified tip was already shown/excluded. */
  exhaustedLabels?: string[];
  /** Period / filter this plan was built for. */
  scope?: AnswerScope | null;
  /** One-line intro that matches the same scope as items. */
  scopeIntro?: string;
  /** Strongest in-scope theme (may lack catalogue resources). */
  strongestTheme?: ScopeThemeFinding | null;
  /** When a theme has no catalogue match. */
  themeCatalogNote?: string;
  /** Unified evidence picture used to build intro / state / theme copy. */
  evidenceSummary?: EvidenceSummary;
  /** Stage-template tips demoted out of the lead when a theme has no catalogue match. */
  otherTips?: PlanItem[];
}

export interface GraphLearnRow {
  gapId: string;
  label: string;
  level?: string;
  count?: number;
  company?: string;
  stage?: string;
}

export interface BuildLearningPlanInput {
  weaknesses: WeaknessDoc[];
  rejectedCount: number;
  /** Optional enrichment from whatToLearnNext Cypher — merged into items, not a second section. */
  graphRows?: GraphLearnRow[];
  catalog?: CatalogResource[];
  checks?: Record<string, ResourceCheck>;
  /** Max resources listed under each gap (chat default 2). */
  maxResourcesPerGap?: number;
  /** Max unique resources in the plan (chat default 5; Learn next can pass Infinity). */
  maxResourcesTotal?: number;
  /** When true, trim startHere / totals for chat. */
  forChat?: boolean;
  /** From Optimizer `deriveTipPreferences` — ranking only, never evidence levels. */
  preferences?: TipPreferences | null;
  /** Extra ids to skip (e.g. the set just rated “different”). */
  excludeResourceIds?: string[];
  /** Prefixed to the markdown answer. */
  introNote?: string;
  /** Conversation AnswerScope — intro, counts and ranking must match this. */
  scope?: AnswerScope | null;
  /** Named rejections for the intro (company — role). */
  rejectionExamples?: Array<{ company: string; role: string; stage?: string }>;
  /** Strongest recomputed theme inside the scope (optional). */
  strongestTheme?: ScopeThemeFinding | null;
  /** Role-family Pattern in the same scope (when strongest is a gap). */
  roleTheme?: ScopeThemeFinding | null;
}

function levelRankValue(level: InsightLevel): number {
  if (level === "pattern") return 0;
  if (level === "possible_pattern") return 1;
  return 2;
}

function gapFromWeakness(w: WeaknessDoc): GapEvidence {
  const origin = dominantOrigin(w);
  const applications =
    w.evidence?.map((e) => ({
      id: e.applicationId,
      company: e.company,
      ...(e.stage ? { stage: e.stage } : {}),
    })) ?? [];
  return {
    gapId: w.skillId,
    label: w.label,
    kind: w.kind === "communication" ? "communication" : "skill",
    origin,
    applications,
  };
}

function parseGraphLevel(raw: string | undefined): InsightLevel | null {
  if (raw === "pattern" || raw === "possible_pattern" || raw === "observation") return raw;
  return null;
}

/** Merge optional graph rows into weakness-derived gaps (graph can raise count/level, not invent catalogue). */
function mergeGraphIntoWeaknesses(weaknesses: WeaknessDoc[], graphRows: GraphLearnRow[] | undefined): WeaknessDoc[] {
  if (!graphRows?.length) return weaknesses;
  const byId = new Map<string, WeaknessDoc>(
    weaknesses.map((w) => [w.skillId, { ...w, evidence: w.evidence ? [...w.evidence] : undefined }]),
  );
  for (const row of graphRows) {
    const id = row.gapId;
    if (!id) continue;
    const prev = byId.get(id);
    const company = row.company?.trim() || "your applications";
    const appId = `graph:${id}:${company}`;
    const extra = {
      applicationId: appId,
      company,
      ...(row.stage ? { stage: row.stage } : {}),
      origin: "your_notes" as const,
      at: Date.now(),
    };
    if (!prev) {
      const created: WeaknessDoc = {
        id,
        uid: "graph",
        createdAt: Date.now(),
        source: "learningCoach",
        engine: "rules",
        skillId: id,
        label: row.label || id,
        kind: "skill",
        reportedBy: { learningCoach: 1 },
        occurrences: Math.max(1, row.count ?? 1),
        lastSeenAt: Date.now(),
        refs: [],
        evidence: [extra],
      };
      byId.set(id, created);
      continue;
    }
    const evidence = [...(prev.evidence ?? [])];
    if (!evidence.some((e) => e.company === company && e.origin !== "stage_template")) {
      evidence.push(extra);
    }
    const graphLevel = parseGraphLevel(row.level);
    let next: WeaknessDoc = { ...prev, evidence, lastSeenAt: Date.now() };
    // If graph already says pattern/possible_pattern, ensure countable evidence length matches.
    if (graphLevel && graphLevel !== "observation" && distinctApplicationCount(next) < (row.count ?? 2)) {
      const need = (row.count ?? 2) - distinctApplicationCount(next);
      for (let i = 0; i < need; i++) {
        evidence.push({
          applicationId: `graph:${id}:pad${i}`,
          company,
          origin: "your_notes",
          at: Date.now(),
        });
      }
      next = { ...next, evidence };
    }
    byId.set(id, next);
  }
  return [...byId.values()];
}

function whyForGap(label: string, catalogueWhy: string, gap: GapEvidence): string {
  const apps = gap.applications.filter((a) => a.company);
  if (gap.origin === "stage_template") {
    const co = apps[0]?.company;
    const stage = apps[0]?.stage || "this stage";
    const where = co ? `your ${co} application ended at ${stage}` : `a rejection at ${stage}`;
    return `${where}; typical for this stage. ${catalogueWhy}`;
  }
  if (gap.origin === "cv_analysis") {
    const co = apps[0]?.company;
    return co
      ? `from comparing your CV with the ${co} posting. ${catalogueWhy}`
      : `from comparing your CV with a posting. ${catalogueWhy}`;
  }
  if (apps.length >= 2) {
    const names = apps
      .slice(0, 3)
      .map((a) => a.company)
      .join(", ");
    return `${gap.label} came up across ${apps.length} applications (${names}). ${catalogueWhy}`;
  }
  if (apps[0]?.company) {
    return `from your interview notes on ${apps[0].company}. ${catalogueWhy}`;
  }
  return `from your interview notes. ${catalogueWhy}`;
}

function dimKind(dimension: ScopeThemeFinding["dimension"]): string {
  if (dimension === "roleFamily") return "type of role";
  if (dimension === "industry") return "industry";
  if (dimension === "stage") return "hiring stage";
  if (dimension === "topic") return "topic";
  return "skill gap";
}

export function levelLabelPlain(level: InsightLevel): string {
  if (level === "pattern") return "Pattern";
  if (level === "possible_pattern") return "Possible pattern";
  return "Observation";
}

/** Spoken period for grammar: "the last 30 days", not "last 30 days". */
export function spokenScopePeriod(scope: AnswerScope | null | undefined): string {
  if (!scope || scope.period === "all history") return "across all your applications";
  if (scope.period === "last 30 days") return "the last 30 days";
  return "last week";
}

/** Skill / theme display — keep catalogue casing (dbt, SQL, Power BI), never force DBT. */
export function skillDisplayName(label: string): string {
  const t = label.trim();
  if (!t) return t;
  if (isCatalogueSkill(t)) return normalizeSkill(t);
  // Multi-word themes (role/industry): keep as authored.
  if (/\s/.test(t)) return t;
  return t;
}

function themeDisplayName(t: ScopeThemeFinding): string {
  if (t.dimension === "stage") return stageLabel(t.label);
  if (t.dimension === "gap") return skillDisplayName(t.label);
  return t.label;
}

function formatExampleList(
  examples: Array<{ company: string; role: string; stage?: string }> | undefined,
): string {
  return (examples ?? [])
    .slice(0, 3)
    .map((e) => `${e.company} — ${e.role}${e.stage ? `, ${e.stage}` : ""}`)
    .filter(Boolean)
    .join("; ");
}

function hasRepeatFinding(summary: Pick<EvidenceSummary, "items" | "strongest">): boolean {
  if (summary.items.some((i) => i.level === "pattern" || i.level === "possible_pattern")) return true;
  const s = summary.strongest;
  return Boolean(s && (s.level === "pattern" || s.level === "possible_pattern"));
}

/**
 * Build every intro sentence from one EvidenceSummary so counts, themes and tips agree.
 */
export function copyFromEvidenceSummary(summary: EvidenceSummary): {
  scopeIntro?: string;
  stateNote: string;
  themeCatalogNote?: string;
  leadStageAsOther: boolean;
} {
  const { rejectionCount, items, strongest, examples } = summary;
  const spoken = spokenScopePeriod(
    summary.period ? ({ period: summary.period } as AnswerScope) : null,
  );
  const named = formatExampleList(examples);

  if (rejectionCount <= 0) {
    return {
      stateNote: "Nothing to base this on yet — add applications or interview notes, or run Top matches.",
      leadStageAsOther: false,
    };
  }

  if (rejectionCount === 1) {
    const where =
      summary.period && summary.period !== "all history"
        ? `from ${spoken}`
        : "in your tracker";
    const namedBit = named ? ` (${named})` : "";
    const scopeIntro = `I looked at your 1 rejection ${where}${namedBit}. That’s one data point, so I can’t say why it happened yet.`;
    return {
      scopeIntro,
      stateNote: items.length
        ? "Here are a couple of short reads to start; add more applications or interview notes and I’ll tell you what repeats."
        : "Add interview notes or run Top matches, then ask again.",
      leadStageAsOther: false,
    };
  }

  let scopeIntro: string;
  if (summary.period && summary.period !== "all history") {
    scopeIntro = named
      ? `I looked at your ${rejectionCount} rejection${rejectionCount === 1 ? "" : "s"} from ${spoken} (${named}).`
      : `I looked at your ${rejectionCount} rejection${rejectionCount === 1 ? "" : "s"} from ${spoken}.`;
  } else if (named) {
    scopeIntro = `I looked at your ${rejectionCount} rejected application${rejectionCount === 1 ? "" : "s"} (${named}).`;
  } else {
    scopeIntro = `I looked at your ${rejectionCount} rejected application${rejectionCount === 1 ? "" : "s"}.`;
  }

  if (!items.length) {
    return {
      scopeIntro,
      stateNote:
        "I don’t have a clear skill gap to recommend from yet. Add interview notes or run Top matches, then ask again.",
      leadStageAsOther: false,
    };
  }

  const gapPattern = items.find((i) => i.level === "pattern" || i.level === "possible_pattern");
  const themeIsRepeat =
    strongest && (strongest.level === "pattern" || strongest.level === "possible_pattern");
  const leadStageAsOther = Boolean(
    themeIsRepeat &&
      strongest &&
      strongest.dimension !== "gap" &&
      !gapPattern &&
      items.some((i) => i.gap.origin === "stage_template"),
  );

  if (hasRepeatFinding(summary)) {
    if (gapPattern) {
      const gapName = skillDisplayName(gapPattern.gap.label);
      const ofTotal = Math.max(gapPattern.count, rejectionCount);
      // Prefer an explicit role-family theme when strongest is a skill gap.
      const roleThemeFinding =
        strongest?.dimension === "roleFamily" &&
        (strongest.level === "pattern" || strongest.level === "possible_pattern")
          ? strongest
          : summary.roleTheme &&
              (summary.roleTheme.level === "pattern" || summary.roleTheme.level === "possible_pattern")
            ? summary.roleTheme
            : null;
      const roleTheme = roleThemeFinding
        ? ` Most of these were ${roleThemeFinding.label} roles (${levelLabelPlain(roleThemeFinding.level)} · ${roleThemeFinding.evidenceCount} of ${roleThemeFinding.rejectionTotal} rejections).`
        : "";
      return {
        scopeIntro,
        stateNote: `Here’s what repeats across these rejections: **${gapName}** · ${levelLabelPlain(gapPattern.level)} · ${gapPattern.count} of ${ofTotal} rejections.${roleTheme}`,
        leadStageAsOther: false,
      };
    }
    if (themeIsRepeat && strongest) {
      const themeName = themeDisplayName(strongest);
      return {
        scopeIntro,
        stateNote: `Here’s what repeats across these rejections: **${themeName}** (${dimKind(strongest.dimension)}) · ${levelLabelPlain(strongest.level)} · ${strongest.evidenceCount} of ${strongest.rejectionTotal} rejections.`,
        themeCatalogNote: leadStageAsOther
          ? `I don’t have a verified resource mapped to **${themeName}** yet — stage tips are listed under Other tips.`
          : `I don’t have a verified resource mapped to **${themeName}** yet.`,
        leadStageAsOther,
      };
    }
  }

  return {
    scopeIntro,
    stateNote:
      "Nothing repeats enough yet across these rejections — here are tips matched to what I can see. Add interview notes and I’ll tell you what shows up more than once.",
    leadStageAsOther: false,
  };
}

/** Prefer copyFromEvidenceSummary — kept for call sites/tests. */
export function learningEmptyState(
  plan: Pick<LearningPlan, "rejectedCount" | "items"> & { strongestTheme?: ScopeThemeFinding | null },
): string {
  return copyFromEvidenceSummary({
    scopeLabel: "All history",
    rejectionCount: plan.rejectedCount,
    items: plan.items,
    strongest: plan.strongestTheme,
  }).stateNote;
}

function checkedAtFrom(checks: Record<string, ResourceCheck>, matches: MatchedResource[]): string {
  const dates = matches.map((m) => m.verifiedAt).filter(Boolean).sort();
  if (dates.length) return dates[dates.length - 1]!;
  const any = Object.values(checks)
    .map((c) => c.checkedAt)
    .filter(Boolean)
    .sort();
  return any[any.length - 1] ?? "";
}

function formatCheckedAt(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export { formatCheckedAt };

/**
 * Build one learning plan from Firestore weaknesses (+ optional graph enrichment).
 */
export function buildLearningPlan(input: BuildLearningPlanInput): LearningPlan {
  const forChat = input.forChat ?? false;
  const maxPerGap = input.maxResourcesPerGap ?? 2;
  const maxTotal = input.maxResourcesTotal ?? (forChat ? 5 : Number.POSITIVE_INFINITY);
  const checks = input.checks;
  const merged = mergeGraphIntoWeaknesses(input.weaknesses, input.graphRows);
  const excludeIds = [
    ...(input.preferences?.excludedResourceIds ?? []),
    ...(input.excludeResourceIds ?? []),
  ];
  const matches = matchResources(merged, {
    perWeakness: Math.max(maxPerGap, 3),
    catalog: input.catalog,
    checks,
    preferences: input.preferences,
    excludeResourceIds: input.excludeResourceIds,
  });

  const labelById = new Map(merged.map((w) => [w.skillId, w.label]));

  // Rank unique resources: covers more of her gaps, higher gap level, then preferences, free, title.
  const levelByGap = new Map<string, InsightLevel>(merged.map((w) => [w.skillId, levelForWeakness(w)]));
  const scored = matches.map((m) => {
    let bestLevel: InsightLevel = "observation";
    let pref = 0;
    for (const id of m.weaknessIds) {
      const lv = levelByGap.get(id) ?? "observation";
      if (levelRankValue(lv) < levelRankValue(bestLevel)) bestLevel = lv;
      pref = Math.max(pref, preferenceScoreForResource(m.resource, id, input.preferences));
    }
    return { m, covers: m.weaknessIds.length, bestLevel, pref, free: m.resource.free ? 1 : 0 };
  });
  scored.sort(
    (a, b) =>
      b.covers - a.covers ||
      levelRankValue(a.bestLevel) - levelRankValue(b.bestLevel) ||
      b.pref - a.pref ||
      b.free - a.free ||
      a.m.resource.title.localeCompare(b.m.resource.title) ||
      a.m.resource.id.localeCompare(b.m.resource.id),
  );
  const capped = scored.slice(0, Number.isFinite(maxTotal) ? maxTotal : scored.length).map((s) => s.m);

  const uniqueResources: PlanResource[] = capped.map((m) => ({
    resource: m.resource,
    verifiedAt: m.verifiedAt,
    gapIds: [...m.weaknessIds],
    helpsWith: m.weaknessIds.map((id) => labelById.get(id) ?? id),
    whyByGap: { ...m.whyByGap },
  }));

  const allowedIds = new Set(uniqueResources.map((r) => r.resource.id));

  const items: PlanItem[] = merged
    .map((w) => {
      const gap = gapFromWeakness(w);
      const level = levelForWeakness(w);
      const count = distinctApplicationCount(w);
      const resources = uniqueResources
        .filter((r) => r.gapIds.includes(w.skillId))
        .slice(0, maxPerGap)
        .map((r) => ({
          resource: r.resource,
          verifiedAt: r.verifiedAt,
          why: r.whyByGap[w.skillId] ?? whyForGap(w.label, r.resource.why, gap),
        }));
      return { gap, level, count, resources };
    })
    .filter((it) => it.gap.label)
    .sort((a, b) => {
      // Pattern / possible pattern always beat stage-template observations in the same scope.
      const aStage = a.gap.origin === "stage_template" ? 1 : 0;
      const bStage = b.gap.origin === "stage_template" ? 1 : 0;
      return (
        levelRankValue(a.level) - levelRankValue(b.level) ||
        aStage - bStage ||
        b.count - a.count ||
        a.gap.label.localeCompare(b.gap.label) ||
        a.gap.gapId.localeCompare(b.gap.gapId)
      );
    });

  // Enrich why with application context (matchResources has catalogue-only sentences).
  for (const item of items) {
    for (const r of item.resources) {
      const base = r.why.replace(/^Addresses “[^”]+”: /, "").replace(/^Addresses "[^"]+": /, "");
      r.why = whyForGap(item.gap.label, base.includes(item.gap.label) ? r.resource.why : base || r.resource.why, item.gap);
    }
  }

  const strongestTheme = input.strongestTheme ?? null;
  const roleTheme = input.roleTheme ?? null;
  const evidenceSummary: EvidenceSummary = {
    scopeLabel: input.scope ? scopePeriodLabel(input.scope) : "All history",
    rejectionCount: input.rejectedCount,
    strongest: strongestTheme,
    ...(roleTheme ? { roleTheme } : {}),
    items,
    ...(input.rejectionExamples?.length ? { examples: input.rejectionExamples } : {}),
    ...(input.scope?.period ? { period: input.scope.period } : {}),
  };
  const copy = copyFromEvidenceSummary(evidenceSummary);

  const hasStrongGap = items.some((i) => i.level === "pattern" || i.level === "possible_pattern");
  const startPool = items.filter((it) => {
    if (!it.resources.length) return false;
    // Stage-template gaps never override a Pattern/Possible pattern in the same scope.
    if (hasStrongGap && it.gap.origin === "stage_template") return false;
    // Theme without catalogue match → demote stage CV tips out of the lead.
    if (copy.leadStageAsOther && it.gap.origin === "stage_template") return false;
    return true;
  });
  // Never fall back to stage tips as "Start here" when Pattern gaps are exhausted.
  let startHere = startPool.slice(0, forChat ? 2 : items.length);
  let otherTips: PlanItem[] | undefined;
  if (copy.leadStageAsOther || (hasStrongGap && !startPool.length)) {
    otherTips = items.filter((it) => it.gap.origin === "stage_template" && it.resources.length);
  } else if (!startPool.length) {
    startHere = items.filter((it) => it.resources.length).slice(0, forChat ? 2 : items.length);
  }

  const checkedRaw = checkedAtFrom(checks ?? {}, matches);
  const finalResources = uniqueResources.filter((r) => allowedIds.has(r.resource.id));
  const exhaustedLabels = merged
    .filter((w) => {
      const inPlan = finalResources.some((r) => r.gapIds.includes(w.skillId));
      if (inPlan) return false;
      const total = catalogHitCountForGap(w, { catalog: input.catalog, checks });
      const left = catalogHitCountForGap(w, {
        catalog: input.catalog,
        checks,
        excludeResourceIds: excludeIds,
      });
      return total > 0 && left === 0;
    })
    .map((w) => w.label);

  // Exhausted line is appended at the end of the markdown (not before tips).
  let stateNote = copy.stateNote;
  if (exhaustedLabels.length && !finalResources.length && !otherTips?.length) {
    stateNote = exhaustedTipsMessage(exhaustedLabels);
  }

  const planId = stableId(
    "plan",
    input.rejectedCount,
    input.scope?.period ?? "all",
    ...items.map((i) => i.gap.gapId).sort(),
    ...finalResources.map((r) => r.resource.id).sort(),
  );
  const plan: LearningPlan = {
    id: planId,
    rejectedCount: input.rejectedCount,
    items,
    startHere,
    stateNote,
    checkedAt: formatCheckedAt(checkedRaw) || checkedRaw.slice(0, 10),
    uniqueResources: finalResources,
    evidenceSummary,
    ...(input.introNote ? { introNote: input.introNote } : {}),
    ...(exhaustedLabels.length ? { exhaustedLabels } : {}),
    ...(input.scope ? { scope: input.scope } : {}),
    ...(copy.scopeIntro ? { scopeIntro: copy.scopeIntro } : {}),
    ...(strongestTheme ? { strongestTheme } : {}),
    ...(copy.themeCatalogNote ? { themeCatalogNote: copy.themeCatalogNote } : {}),
    ...(otherTips?.length ? { otherTips } : {}),
  };
  return plan;
}

/** Honest message when every verified tip for a gap was already shown or rejected. */
export function exhaustedTipsMessage(labels: string[]): string {
  const named = labels.map(skillDisplayName);
  if (!named.length) return "I've shown all my tips for these gaps.";
  if (named.length === 1) return `I've shown all my ${named[0]} tips.`;
  if (named.length === 2) return `I've shown all my ${named[0]} and ${named[1]} tips.`;
  return `I've shown all my ${named.slice(0, -1).join(", ")}, and ${named[named.length - 1]} tips.`;
}

/** Latest verification date across the verified catalog (for footers). */
export function catalogCheckedAt(checks?: Record<string, ResourceCheck>): string {
  const pool = verifiedCatalog(undefined, checks);
  const dates = pool.map((r) => r.verifiedAt).filter(Boolean).sort();
  return formatCheckedAt(dates[dates.length - 1] ?? "") || (dates[dates.length - 1] ?? "").slice(0, 10);
}

/** Always show label AND count: "Pattern · 5 of 12 rejections" (or Observation · 1 of 1). */
export function levelLabelWithCount(level: InsightLevel, count: number, rejectionTotal?: number): string {
  const n = Math.max(1, count);
  const total = Math.max(n, rejectionTotal ?? n);
  return `${levelLabelPlain(level)} · ${n} of ${total} rejections`;
}

function originWording(origin: WeaknessEvidenceOrigin): string {
  if (origin === "your_notes") return "from your interview notes";
  if (origin === "cv_analysis") return "from comparing your CV with the posting";
  return "typical for a rejection at this stage";
}

function freeLabel(free: boolean): string {
  return free ? "free" : "free to start, may be limited";
}

function headlineForGap(item: PlanItem): string {
  const { gap, level } = item;
  if (gap.origin === "stage_template") {
    return gap.label === "Tailoring to the job" || gap.label === "Quantifying impact"
      ? "make your CV and letter match the posting"
      : gap.label;
  }
  if (level === "pattern" || level === "possible_pattern") return gap.label;
  return gap.label;
}

/** Strip legacy “Addresses …:” prefixes; keep one clean why sentence. */
export function cleanWhyText(why: string): string {
  return why
    .replace(/^Addresses [“"][^”"]+[”"]:?\s*/i, "")
    .replace(/\bAddresses [“"][^”"]+[”"]:?\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Merge startHere items that share the same display headline (e.g. two CV stage gaps → one "Start here").
 */
export function mergeLeadGroups(items: PlanItem[]): Array<{
  headline: string;
  focus: string;
  level: InsightLevel;
  count: number;
  origin: WeaknessEvidenceOrigin;
  labels: string[];
  resources: PlanItem["resources"];
}> {
  const groups: Array<{
    key: string;
    headline: string;
    focus: string;
    level: InsightLevel;
    count: number;
    origin: WeaknessEvidenceOrigin;
    labels: string[];
    resources: PlanItem["resources"];
    seen: Set<string>;
  }> = [];

  for (const item of items) {
    if (!item.resources.length) continue;
    const headline = headlineForGap(item);
    const focus = levelRankValue(item.level) <= 1 ? "Focus first" : "Start here";
    const key = `${focus}\0${headline}\0${originWording(item.gap.origin)}`;
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = {
        key,
        headline,
        focus,
        level: item.level,
        count: item.count,
        origin: item.gap.origin,
        labels: [item.gap.label],
        resources: [],
        seen: new Set(),
      };
      groups.push(g);
    } else {
      if (!g.labels.includes(item.gap.label)) g.labels.push(item.gap.label);
      g.count = Math.max(g.count, item.count);
      if (levelRankValue(item.level) < levelRankValue(g.level)) g.level = item.level;
    }
    for (const r of item.resources) {
      if (g.seen.has(r.resource.id)) continue;
      g.seen.add(r.resource.id);
      g.resources.push({ ...r, why: cleanWhyText(r.why) });
    }
  }

  return groups.map(({ key: _k, seen: _s, ...rest }) => rest);
}

/**
 * One markdown answer for chat (and Learn next copy). No "---", no developer terms,
 * no second empty-graph block. Dedupes resources across startHere gaps.
 */
export function formatLearningPlanMarkdown(
  plan: LearningPlan,
  opts: { forChat?: boolean } = {},
): string {
  const forChat = opts.forChat ?? true;
  const hasLeadTips = plan.startHere.some((i) => i.resources.length) || plan.uniqueResources.length > 0;
  if ((!plan.items.length || !hasLeadTips) && !plan.otherTips?.length) {
    // One block only — intro already includes "one data point" when relevant.
    const bits = [plan.introNote, plan.scopeIntro, plan.stateNote].filter(Boolean);
    return bits.join("\n\n") || plan.stateNote;
  }

  const lines: string[] = ["**What to learn next**", ""];
  if (plan.introNote) {
    lines.push(plan.introNote, "");
  }
  if (plan.scopeIntro) {
    lines.push(plan.scopeIntro);
  }
  // Strongest theme line only when it isn't already the "Here's what repeats" stateNote.
  if (
    plan.strongestTheme &&
    (plan.strongestTheme.level === "pattern" || plan.strongestTheme.level === "possible_pattern") &&
    plan.items.some((i) => i.level === "pattern" || i.level === "possible_pattern")
  ) {
    const t = plan.strongestTheme;
    const themeName = themeDisplayName(t);
    if (!plan.stateNote.includes(themeName)) {
      lines.push(
        `Strongest in this scope: **${themeName}** (${dimKind(t.dimension)}) · ${levelLabelPlain(t.level)} · ${t.evidenceCount} of ${t.rejectionTotal} rejections.`,
      );
    }
  }
  if (plan.themeCatalogNote) {
    lines.push(plan.themeCatalogNote);
  }
  if (plan.stateNote) lines.push(plan.stateNote);
  lines.push("");

  const shown = new Set<string>();
  const lead = (plan.startHere.length ? plan.startHere : plan.otherTips?.length ? [] : plan.items).filter(
    (i) => i.resources.length,
  );
  const leadSlice = forChat ? lead.slice(0, 4) : lead;
  const groups = mergeLeadGroups(leadSlice).slice(0, forChat ? 2 : 20);

  // When Pattern tips are exhausted, say so before any Observation fallbacks.
  if (plan.exhaustedLabels?.length && plan.otherTips?.length) {
    lines.push(exhaustedTipsMessage(plan.exhaustedLabels), "");
  }

  for (const g of groups) {
    lines.push(
      `**${g.focus} — ${g.headline}** · ${levelLabelWithCount(g.level, g.count, plan.rejectedCount)} · ${originWording(g.origin)}`,
    );
    for (const r of g.resources) {
      if (shown.has(r.resource.id)) continue;
      shown.add(r.resource.id);
      const ur = plan.uniqueResources.find((u) => u.resource.id === r.resource.id);
      const helps = ur?.helpsWith?.length ? ur.helpsWith.join(", ") : g.labels.join(", ");
      const why = cleanWhyText(r.why);
      lines.push(
        `- [${r.resource.title}](${r.resource.url}) — ${r.resource.provider} · ${r.resource.format} · ${freeLabel(r.resource.free)}`,
      );
      lines.push(`  Helps with: ${helps}. Why: ${why}`);
    }
    lines.push("");
  }

  if (plan.otherTips?.length) {
    const otherGroups = mergeLeadGroups(plan.otherTips);
    for (const g of otherGroups) {
      const company =
        plan.otherTips
          .flatMap((it) => it.gap.applications.map((a) => a.company).filter(Boolean))
          .find(Boolean) || "";
      const companyBit = company ? ` (${company})` : "";
      lines.push(
        `**Other tips** · ${levelLabelWithCount(g.level, g.count, plan.rejectedCount)}${companyBit} — ${g.headline}`,
      );
      for (const r of g.resources) {
        if (shown.has(r.resource.id)) continue;
        shown.add(r.resource.id);
        const ur = plan.uniqueResources.find((u) => u.resource.id === r.resource.id);
        const helps = ur?.helpsWith?.length ? ur.helpsWith.join(", ") : g.labels.join(", ");
        const why = cleanWhyText(r.why);
        lines.push(
          `- [${r.resource.title}](${r.resource.url}) — ${r.resource.provider} · ${r.resource.format} · ${freeLabel(r.resource.free)}`,
        );
        lines.push(`  Helps with: ${helps}. Why: ${why}`);
      }
      lines.push("");
    }
  }

  const extras = plan.uniqueResources.filter((u) => !shown.has(u.resource.id)).slice(0, forChat ? 2 : 20);
  if (extras.length) {
    lines.push("**If you want more:**");
    for (const u of extras) {
      shown.add(u.resource.id);
      const helps = u.helpsWith.join(", ");
      const why = cleanWhyText(u.whyByGap[u.gapIds[0]!] ?? u.resource.why);
      lines.push(
        `- [${u.resource.title}](${u.resource.url}) — ${u.resource.provider} · ${u.resource.format} · ${freeLabel(u.resource.free)}`,
      );
      lines.push(`  Helps with: ${helps}. Why: ${why}`);
    }
    lines.push("");
  }

  if (plan.exhaustedLabels?.length && plan.uniqueResources.length && !plan.otherTips?.length) {
    lines.push(exhaustedTipsMessage(plan.exhaustedLabels), "");
  }

  if (plan.checkedAt) lines.push(`Links last checked ${plan.checkedAt}.`);
  return lines.join("\n").trim();
}

/** Re-export for callers that only need the evidence rule helper. */
export { insightLevelForEvidence };
