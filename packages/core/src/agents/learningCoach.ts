/**
 * Learning Coach: match stored weaknesses to a curated catalog of real resources.
 * Only resources that passed `npm run verify:resources` are recommended — never invented URLs.
 */
import { normalizeSkill } from "../skills.ts";
import { skillId } from "./ids.ts";
import type { GapKind, LearningResourceDoc, WeaknessDoc } from "./model.ts";
import catalogJson from "./resources.json";
import verifiedJson from "./resources.verified.json";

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
  /** One-line reason tied to the user's weakness labels. */
  why: string;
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

/** Rank weaknesses: more reports first, then most recent. */
export function rankWeaknesses(rows: WeaknessDoc[], limit = 8): WeaknessDoc[] {
  return [...rows]
    .filter((w) => w.skillId && w.label)
    .sort((a, b) => b.occurrences - a.occurrences || b.lastSeenAt - a.lastSeenAt)
    .slice(0, limit);
}

/**
 * Pick up to `perWeakness` verified resources per weakness, preferring free providers.
 * A resource may appear under several weaknesses; the UI groups by weakness.
 */
export function matchResources(
  weaknesses: WeaknessDoc[],
  opts: { perWeakness?: number; catalog?: CatalogResource[]; checks?: Record<string, ResourceCheck> } = {},
): MatchedResource[] {
  const per = opts.perWeakness ?? 2;
  const pool = verifiedCatalog(opts.catalog ?? CATALOG, opts.checks ?? VERIFIED);
  const byId = new Map<string, MatchedResource>();

  for (const w of rankWeaknesses(weaknesses)) {
    const want = new Set([w.skillId, skillId(w.label, kindOf(w)), skillId(normalizeSkill(w.label), "skill")].filter(Boolean));
    const hits = pool
      .map((r) => {
        const ids = resourceSkillIds(r);
        const hit = ids.some((id) => want.has(id));
        return hit ? r : null;
      })
      .filter((r): r is CatalogResource & { verifiedAt: string } => Boolean(r))
      .sort((a, b) => Number(b.free) - Number(a.free) || a.title.localeCompare(b.title))
      .slice(0, per);

    for (const r of hits) {
      const prev = byId.get(r.id);
      if (prev) {
        if (!prev.weaknessIds.includes(w.skillId)) prev.weaknessIds.push(w.skillId);
        continue;
      }
      byId.set(r.id, {
        resource: r,
        verifiedAt: r.verifiedAt,
        weaknessIds: [w.skillId],
        why: `Addresses “${w.label}”: ${r.why}`,
      });
    }
  }
  return [...byId.values()];
}

/** Group matches for the Learn next screen (weakness → resources). */
export function groupByWeakness(
  weaknesses: WeaknessDoc[],
  matches: MatchedResource[],
): Array<{ weakness: WeaknessDoc; resources: MatchedResource[] }> {
  const ranked = rankWeaknesses(weaknesses);
  return ranked
    .map((w) => ({ weakness: w, resources: matches.filter((m) => m.weaknessIds.includes(w.skillId)) }))
    .filter((g) => g.resources.length > 0);
}

export function formatRecommendationMarkdown(
  groups: Array<{ weakness: WeaknessDoc; resources: MatchedResource[] }>,
): string {
  if (!groups.length) {
    return "I don’t have stored weaknesses to coach from yet. Run **Top matches**, paste interview notes or score a reply in **Coach** first — then ask me again.";
  }
  const lines = ["Here’s what could help with the gaps we’ve already recorded (every link was checked and works):", ""];
  for (const g of groups) {
    const who = Object.keys(g.weakness.reportedBy).join(", ") || "agents";
    lines.push(`### ${g.weakness.label}`);
    lines.push(`*Seen ${g.weakness.occurrences}× (${who}).*`);
    for (const m of g.resources) {
      const free = m.resource.free ? "free" : "freemium / limited free";
      lines.push(`- **[${m.resource.title}](${m.resource.url})** — ${m.resource.provider} · ${m.resource.format} · ${free}`);
      lines.push(`  ${m.why}`);
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}
