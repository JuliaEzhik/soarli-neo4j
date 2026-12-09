/**
 * Single evidence model for "What should I learn next?" (chat + Learn next screen).
 * Pure — no I/O. Graph rows (optional) merge into the same plan, never a second block.
 */
import { insightLevelForEvidence } from "../graph/evidence.ts";
import type { InsightLevel } from "../graph/types.ts";
import { stableId } from "./ids.ts";
import type { CatalogResource, MatchedResource, ResourceCheck } from "./learningCoach.ts";
import { catalogHitCountForGap, matchResources, preferenceScoreForResource, verifiedCatalog } from "./learningCoach.ts";
import type { GapKind, WeaknessDoc, WeaknessEvidenceOrigin } from "./model.ts";
import type { TipPreferences } from "./optimizer.ts";
import {
  distinctApplicationCount,
  dominantOrigin,
  levelForWeakness,
} from "./weaknessEvidence.ts";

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

export function learningEmptyState(plan: Pick<LearningPlan, "rejectedCount" | "items">): string {
  if (!plan.items.length && plan.rejectedCount <= 0) {
    return "Nothing to base this on yet — add applications or interview notes, or run Top matches.";
  }
  if (!plan.items.length) {
    return "I looked at your rejected applications but don’t have a clear skill gap to recommend from yet. Add interview notes or run Top matches, then ask again.";
  }
  if (plan.rejectedCount <= 1) {
    return "That’s one data point, so I can’t say why it happened yet. Here are a couple of short reads to start; add more applications or interview notes and I’ll tell you what repeats.";
  }
  return "Here’s what repeats across your rejected applications, with resources matched to those gaps.";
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
    .sort(
      (a, b) =>
        levelRankValue(a.level) - levelRankValue(b.level) ||
        b.count - a.count ||
        a.gap.label.localeCompare(b.gap.label) ||
        a.gap.gapId.localeCompare(b.gap.gapId),
    );

  // Enrich why with application context (matchResources has catalogue-only sentences).
  for (const item of items) {
    for (const r of item.resources) {
      const base = r.why.replace(/^Addresses “[^”]+”: /, "").replace(/^Addresses "[^"]+": /, "");
      r.why = whyForGap(item.gap.label, base.includes(item.gap.label) ? r.resource.why : base || r.resource.why, item.gap);
    }
  }

  const startHere = items.filter((it) => it.resources.length > 0).slice(0, forChat ? 2 : items.length);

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

  let stateNote = learningEmptyState({ rejectedCount: input.rejectedCount, items });
  if (exhaustedLabels.length && !finalResources.length) {
    stateNote = exhaustedTipsMessage(exhaustedLabels);
  } else if (exhaustedLabels.length) {
    stateNote = `${stateNote}\n\n${exhaustedTipsMessage(exhaustedLabels)}`.trim();
  }

  const planId = stableId(
    "plan",
    input.rejectedCount,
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
    ...(input.introNote ? { introNote: input.introNote } : {}),
    ...(exhaustedLabels.length ? { exhaustedLabels } : {}),
  };
  return plan;
}

/** Honest message when every verified tip for a gap was already shown or rejected. */
export function exhaustedTipsMessage(labels: string[]): string {
  if (!labels.length) return "I've shown all the tips I have for these gaps.";
  if (labels.length === 1) return `I've shown all the tips I have for ${labels[0]}.`;
  if (labels.length === 2) return `I've shown all the tips I have for ${labels[0]} and ${labels[1]}.`;
  return `I've shown all the tips I have for ${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}.`;
}

/** Latest verification date across the verified catalog (for footers). */
export function catalogCheckedAt(checks?: Record<string, ResourceCheck>): string {
  const pool = verifiedCatalog(undefined, checks);
  const dates = pool.map((r) => r.verifiedAt).filter(Boolean).sort();
  return formatCheckedAt(dates[dates.length - 1] ?? "") || (dates[dates.length - 1] ?? "").slice(0, 10);
}

export function levelLabelPlain(level: InsightLevel): string {
  if (level === "pattern") return "Pattern";
  if (level === "possible_pattern") return "Possible pattern";
  return "Observation";
}

/** Always show label AND count: "Observation · 1 application". */
export function levelLabelWithCount(level: InsightLevel, count: number): string {
  const n = Math.max(1, count);
  const noun = n === 1 ? "application" : "applications";
  return `${levelLabelPlain(level)} · ${n} ${noun}`;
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

/**
 * One markdown answer for chat (and Learn next copy). No "---", no developer terms,
 * no second empty-graph block. Dedupes resources across startHere gaps.
 */
export function formatLearningPlanMarkdown(
  plan: LearningPlan,
  opts: { forChat?: boolean } = {},
): string {
  const forChat = opts.forChat ?? true;
  if (!plan.items.length || !plan.uniqueResources.length) {
    const bits = [plan.introNote, plan.stateNote].filter(Boolean);
    return bits.join("\n\n") || plan.stateNote;
  }

  const lines: string[] = ["**What to learn next**", ""];
  if (plan.introNote) {
    lines.push(plan.introNote, "");
  }
  const apps = new Map<string, { company: string; stage?: string }>();
  for (const it of plan.items) {
    for (const a of it.gap.applications) {
      if (a.id && a.company) apps.set(a.id, { company: a.company, stage: a.stage });
    }
  }
  const appList = [...apps.values()];
  if (plan.rejectedCount > 0 && appList.length) {
    const named = appList
      .slice(0, 3)
      .map((a) => (a.stage ? `**${a.company}**, which stopped at **${a.stage}**` : `**${a.company}**`))
      .join("; ");
    lines.push(`I looked at your ${plan.rejectedCount} rejected application${plan.rejectedCount === 1 ? "" : "s"} — ${named}.`);
  } else if (plan.rejectedCount > 0) {
    lines.push(`I looked at your ${plan.rejectedCount} rejected application${plan.rejectedCount === 1 ? "" : "s"}.`);
  }
  lines.push(plan.stateNote, "");

  const shown = new Set<string>();
  const lead = (plan.startHere.length ? plan.startHere : plan.items).filter((i) => i.resources.length);
  const leadSlice = forChat ? lead.slice(0, 2) : lead;

  for (const item of leadSlice) {
    const focus = levelRankValue(item.level) <= 1 ? "Focus first" : "Start here";
    lines.push(
      `**${focus} — ${headlineForGap(item)}** · ${levelLabelWithCount(item.level, item.count)} · ${originWording(item.gap.origin)}`,
    );
    for (const r of item.resources) {
      if (shown.has(r.resource.id)) continue;
      shown.add(r.resource.id);
      const ur = plan.uniqueResources.find((u) => u.resource.id === r.resource.id);
      const helps = ur?.helpsWith?.length ? ur.helpsWith.join(", ") : item.gap.label;
      lines.push(
        `- [${r.resource.title}](${r.resource.url}) — ${r.resource.provider} · ${r.resource.format} · ${freeLabel(r.resource.free)}`,
      );
      lines.push(`  Helps with: ${helps}. Why: ${r.why}`);
    }
    lines.push("");
  }

  const extras = plan.uniqueResources.filter((u) => !shown.has(u.resource.id)).slice(0, forChat ? 2 : 20);
  if (extras.length) {
    lines.push("**If you want more:**");
    for (const u of extras) {
      shown.add(u.resource.id);
      const helps = u.helpsWith.join(", ");
      const why = u.whyByGap[u.gapIds[0]!] ?? u.resource.why;
      lines.push(
        `- [${u.resource.title}](${u.resource.url}) — ${u.resource.provider} · ${u.resource.format} · ${freeLabel(u.resource.free)}`,
      );
      lines.push(`  Helps with: ${helps}. Why: ${why}`);
    }
    lines.push("");
  }

  if (plan.checkedAt) lines.push(`Links last checked ${plan.checkedAt}.`);
  return lines.join("\n").trim();
}

/** Re-export for callers that only need the evidence rule helper. */
export { insightLevelForEvidence };
