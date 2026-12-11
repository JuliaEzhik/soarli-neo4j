/**
 * Learning Coach: match stored weaknesses to a curated catalog of real resources.
 * Only resources that passed `npm run verify:resources` are recommended — never invented URLs.
 */
import { normalizeSkill } from "../skills.ts";
import { skillId } from "./ids.ts";
import type { GapKind, LearningResourceDoc, WeaknessDoc } from "./model.ts";
import { formatLengthHint, type TipPreferences } from "./optimizer.ts";
import catalogJson from "./resources.json" with { type: "json" };
import verifiedJson from "./resources.verified.json" with { type: "json" };
import { distinctApplicationCount, levelForWeakness } from "./weaknessEvidence.ts";

export type ResourceFormat = LearningResourceDoc["format"];

export interface CatalogResource {
  id: string;
  title: string;
  url: string;
  expect: string;
  provider: string;
  format: ResourceFormat;
  free: boolean;
  skills: string[];
  why: string;
}

export interface ResourceCheck {
  ok: boolean;
  status: number | null;
  finalUrl: string | null;
  pageTitle?: string;
  checkedAt: string;
  error?: string;
}

export interface MatchedResource {
  resource: CatalogResource;
  verifiedAt: string;
  /** Weakness ids this resource addresses (skillId = WeaknessDoc.id). */
  weaknessIds: string[];
  /**
   * Reason for the first matched gap (backward compatible).
   * Prefer `whyByGap[gapId]` — never reuse another gap's sentence.
   */
  why: string;
  /** Per-gap catalogue reason: Addresses “{label}”: {resource.why} */
  whyByGap: Record<string, string>;
}

const CATALOG = catalogJson as CatalogResource[];
const VERIFIED = verifiedJson as Record<string, ResourceCheck>;

/** Verified catalog entries only. Unverified / failed URLs are never recommended. */
export function verifiedCatalog(
  catalog: CatalogResource[] = CATALOG,
  checks: Record<string, ResourceCheck> = VERIFIED,
): Array<CatalogResource & { verifiedAt: string }> {
  return catalog
    .map((r) => {
      const c = checks[r.id];
      return c?.ok ? { ...r, verifiedAt: c.checkedAt } : null;
    })
    .filter((r): r is CatalogResource & { verifiedAt: string } => Boolean(r));
}

/** skillId(s) a catalog entry can address (skills + communication gaps use the same id scheme). */
export function resourceSkillIds(r: CatalogResource): string[] {
  const ids = new Set<string>();
  for (const label of r.skills) {
    const skill = normalizeSkill(label);
    // Prefer skill kind when it's a known tool; otherwise treat as communication gap label.
    const asSkill = skillId(skill, "skill");
    const asGap = skillId(label, "communication");
    if (asSkill) ids.add(asSkill);
    if (asGap && asGap !== asSkill) ids.add(asGap);
    // Also id the normalized skill as a communication label in case Job Scout used that form.
    const asSkillGap = skillId(skill, "communication");
    if (asSkillGap) ids.add(asSkillGap);
  }
  return [...ids];
}

function kindOf(w: WeaknessDoc): GapKind {
  return w.kind === "communication" ? "communication" : "skill";
}

function levelRank(w: WeaknessDoc): number {
  const level = levelForWeakness(w);
  if (level === "pattern") return 0;
  if (level === "possible_pattern") return 1;
  return 2;
}

/** Rank weaknesses: stronger evidence level, then distinct apps / occurrences, then recency, then id. */
export function rankWeaknesses(rows: WeaknessDoc[], limit = 8): WeaknessDoc[] {
  return [...rows]
    .filter((w) => w.skillId && w.label)
    .sort(
      (a, b) =>
        levelRank(a) - levelRank(b) ||
        distinctApplicationCount(b) - distinctApplicationCount(a) ||
        b.occurrences - a.occurrences ||
        b.lastSeenAt - a.lastSeenAt ||
        a.skillId.localeCompare(b.skillId),
    )
    .slice(0, limit);
}

function sentenceForGap(_label: string, catalogueWhy: string): string {
  // "Helps with: X" already names the gap — do not prefix "For X:".
  return catalogueWhy
    .replace(/^Addresses [“"][^”"]+[”"]:?\s*/i, "")
    .replace(/^For [^:]+:\s*/i, "")
    .trim();
}

/** Preference score for one catalogue entry against one gap (higher = better). */
export function preferenceScoreForResource(
  r: Pick<CatalogResource, "format" | "free">,
  gapId: string,
  prefs: TipPreferences | null | undefined,
): number {
  if (!prefs) return 0;
  let s = (prefs.formatScore[r.format] ?? 0) * 10;
  const prefer = prefs.preferredFormat?.[gapId];
  if (prefer && r.format === prefer) s += 25;
  const len = formatLengthHint(r.format);
  const level = prefs.levelBias[gapId] ?? 0;
  if (level > 0) s += len === "long" ? 8 : len === "short" ? -8 : 0;
  if (level < 0) s += len === "short" ? 8 : len === "long" ? -8 : 0;
  const lengthB = prefs.lengthBias[gapId] ?? 0;
  if (lengthB < 0) s += len === "short" ? 8 : len === "long" ? -8 : 0;
  return s;
}

/**
 * Pick up to `perWeakness` verified resources per weakness, preferring free providers.
 * A resource may appear under several weaknesses; `whyByGap` keeps a correct sentence per gap.
 * Exclusions / format–level–length biases never change evidence levels.
 */
export function matchResources(
  weaknesses: WeaknessDoc[],
  opts: {
    perWeakness?: number;
    catalog?: CatalogResource[];
    checks?: Record<string, ResourceCheck>;
    preferences?: TipPreferences | null;
    excludeResourceIds?: string[];
  } = {},
): MatchedResource[] {
  const per = opts.perWeakness ?? 2;
  const excluded = new Set([
    ...(opts.preferences?.excludedResourceIds ?? []),
    ...(opts.excludeResourceIds ?? []),
  ]);
  const pool = verifiedCatalog(opts.catalog ?? CATALOG, opts.checks ?? VERIFIED).filter((r) => !excluded.has(r.id));
  const byId = new Map<string, MatchedResource>();
  const ranked = rankWeaknesses(weaknesses);
  const prefs = opts.preferences;

  for (const w of ranked) {
    const want = new Set([w.skillId, skillId(w.label, kindOf(w)), skillId(normalizeSkill(w.label), "skill")].filter(Boolean));
    const hits = pool
      .map((r) => {
        const ids = resourceSkillIds(r);
        const hit = ids.some((id) => want.has(id));
        return hit ? r : null;
      })
      .filter((r): r is CatalogResource & { verifiedAt: string } => Boolean(r))
      .sort(
        (a, b) =>
          preferenceScoreForResource(b, w.skillId, prefs) - preferenceScoreForResource(a, w.skillId, prefs) ||
          Number(b.free) - Number(a.free) ||
          a.title.localeCompare(b.title) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, per);

    for (const r of hits) {
      const gapWhy = sentenceForGap(w.label, r.why);
      const prev = byId.get(r.id);
      if (prev) {
        if (!prev.weaknessIds.includes(w.skillId)) prev.weaknessIds.push(w.skillId);
        prev.whyByGap[w.skillId] = gapWhy;
        continue;
      }
      byId.set(r.id, {
        resource: r,
        verifiedAt: r.verifiedAt,
        weaknessIds: [w.skillId],
        why: gapWhy,
        whyByGap: { [w.skillId]: gapWhy },
      });
    }
  }

  // Prefer resources that cover more of her ranked gaps, then preference score, free, title.
  return [...byId.values()].sort(
    (a, b) =>
      b.weaknessIds.length - a.weaknessIds.length ||
      Math.max(...b.weaknessIds.map((id) => preferenceScoreForResource(b.resource, id, prefs))) -
        Math.max(...a.weaknessIds.map((id) => preferenceScoreForResource(a.resource, id, prefs))) ||
      Number(b.resource.free) - Number(a.resource.free) ||
      a.resource.title.localeCompare(b.resource.title) ||
      a.resource.id.localeCompare(b.resource.id),
  );
}

/** How many verified catalogue hits exist for a gap before exclusions. */
export function catalogHitCountForGap(
  weakness: WeaknessDoc,
  opts: { catalog?: CatalogResource[]; checks?: Record<string, ResourceCheck>; excludeResourceIds?: string[] } = {},
): number {
  const excluded = new Set(opts.excludeResourceIds ?? []);
  const pool = verifiedCatalog(opts.catalog ?? CATALOG, opts.checks ?? VERIFIED).filter((r) => !excluded.has(r.id));
  const want = new Set(
    [weakness.skillId, skillId(weakness.label, kindOf(weakness)), skillId(normalizeSkill(weakness.label), "skill")].filter(
      Boolean,
    ),
  );
  return pool.filter((r) => resourceSkillIds(r).some((id) => want.has(id))).length;
}

/** Group matches for the Learn next screen (weakness → resources with that gap’s why). */
export function groupByWeakness(
  weaknesses: WeaknessDoc[],
  matches: MatchedResource[],
): Array<{ weakness: WeaknessDoc; resources: MatchedResource[] }> {
  const ranked = rankWeaknesses(weaknesses);
  return ranked
    .map((w) => ({
      weakness: w,
      resources: matches
        .filter((m) => m.weaknessIds.includes(w.skillId))
        .map((m) => ({
          ...m,
          why: m.whyByGap[w.skillId] ?? sentenceForGap(w.label, m.resource.why),
        })),
    }))
    .filter((g) => g.resources.length > 0);
}

/**
 * Legacy markdown for grouped matches. Prefer `formatLearningPlanMarkdown` for chat / Learn next.
 * Plain-English wording only — no agent ids, no “local graph”, no freemium jargon.
 */
export function formatRecommendationMarkdown(
  groups: Array<{ weakness: WeaknessDoc; resources: MatchedResource[] }>,
): string {
  if (!groups.length) {
    return "Nothing to base this on yet — add applications or interview notes, or run Top matches.";
  }
  const checkedAt = groups
    .flatMap((g) => g.resources.map((m) => m.verifiedAt))
    .filter(Boolean)
    .sort()
    .at(-1);
  const lines = [
    "Here’s what could help with gaps from your applications and interview notes:",
    "",
  ];
  for (const g of groups) {
    const count = g.weakness.evidence?.length
      ? new Set(g.weakness.evidence.map((e) => e.applicationId)).size || g.weakness.occurrences
      : g.weakness.occurrences;
    const noun = count === 1 ? "application" : "applications";
    lines.push(`### ${g.weakness.label}`);
    lines.push(`*Observation · ${count} ${noun}.*`);
    for (const m of g.resources) {
      const free = m.resource.free ? "free" : "free to start, may be limited";
      const why = m.whyByGap?.[g.weakness.skillId] ?? m.why;
      lines.push(`- [${m.resource.title}](${m.resource.url}) — ${m.resource.provider} · ${m.resource.format} · ${free}`);
      lines.push(`  ${why}`);
    }
    lines.push("");
  }
  if (checkedAt) {
    const d = new Date(checkedAt);
    const stamp = Number.isNaN(d.getTime())
      ? checkedAt.slice(0, 10)
      : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    lines.push(`Links last checked ${stamp}.`);
  }
  return lines.join("\n").trim();
}
