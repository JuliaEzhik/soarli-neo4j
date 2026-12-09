/**
 * Part C — compute Insights from connected rejection evidence.
 * Never invent reasons; levels come only from evidence counts (+ optional note agreement).
 */
import { stableId } from "../agents/ids.ts";
import { dayInPeriod, finiteNumber, type ReviewPeriod, utcDay } from "../period.ts";
import { slug } from "../text.ts";
import { insightConfidence, insightLevelForEvidence } from "./evidence.ts";
import {
  deleteUserInsights,
  linkInsightAbout,
  linkInsightSupportedBy,
  mergeInsight,
} from "./merge.ts";
import { runAll, runOrThrow } from "./session.ts";
import { STAGE_OBSERVATION_TIPS } from "./stageTips.ts";
import type { GraphSession, GraphStageName, GraphStatement, InsightLevel } from "./types.ts";

export interface RejectionEvidenceRow {
  rejectionId: string;
  applicationId: string;
  stageId: string | null;
  stage: GraphStageName | null;
  roleFamilyId: string | null;
  roleFamily: string | null;
  industryId: string | null;
  industry: string | null;
  topicIds: string[];
  gapIds: string[];
  noteCount: number;
  /** UTC day the application was sent (appliedAt / applied_on). Null = undated. */
  appliedDay?: number | null;
  /** Epoch ms when known. */
  appliedAt?: number | null;
  /** Rejection date ISO day if known. */
  rejectionDate?: string | null;
}

export interface ComputedInsight {
  id: string;
  text: string;
  level: InsightLevel;
  confidence: number;
  evidenceCount: number;
  dimension: "stage" | "industry" | "roleFamily" | "topic" | "gap";
  key: string;
  label: string;
  rejectionIds: string[];
  about: Array<{ id: string; label: "Stage" | "Industry" | "RoleFamily" | "Topic" | "Skill" | "Weakness" }>;
  notesAgree: boolean;
}

const LIST_EVIDENCE: GraphStatement = {
  name: "insight.listEvidence",
  cypher: `
MATCH (u:User {id: $userId})-[:APPLIED_TO]->(a:Application)-[:ENDED_WITH]->(r:Rejection)
OPTIONAL MATCH (r)-[:AT_STAGE]->(st:Stage)
OPTIONAL MATCH (a)-[:FOR]->(j:Job)
OPTIONAL MATCH (j)-[:OF_ROLE]->(rf:RoleFamily)
OPTIONAL MATCH (j)-[:POSTED_BY]->(:Company)-[:IN_INDUSTRY]->(ind:Industry)
OPTIONAL MATCH (a)-[:HAS_STEP]->(:InterviewStep)-[:HAS_NOTE]->(n:Note)-[:MENTIONS]->(t:Topic)
OPTIONAL MATCH (r)-[:POINTS_TO]->(pointed:Skill|Weakness|Topic)
OPTIONAL MATCH (a)-[:REVEALED_GAP]->(revealed:Skill|Weakness)
RETURN r.id AS rejectionId,
       a.id AS applicationId,
       a.date AS applicationDate,
       a.appliedAt AS appliedAt,
       r.date AS rejectionDate,
       st.id AS stageId,
       st.name AS stage,
       rf.id AS roleFamilyId,
       rf.name AS roleFamily,
       ind.id AS industryId,
       ind.name AS industry,
       collect(DISTINCT t.id) AS topicIds,
       collect(DISTINCT pointed.id) AS pointedIds,
       collect(DISTINCT revealed.id) AS revealedIds,
       count(DISTINCT n) AS noteCount
`,
};

function asString(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function asStringList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.length > 0);
}

function appliedDayFromRow(row: Record<string, unknown>): number | null {
  if (finiteNumber(row.appliedAt)) return utcDay(row.appliedAt);
  const date = asString(row.applicationDate);
  if (date) {
    const ms = Date.parse(date.length <= 10 ? `${date}T12:00:00Z` : date);
    if (finiteNumber(ms)) return utcDay(ms);
  }
  return null;
}

export function parseEvidenceRows(rows: Array<Record<string, unknown>>): RejectionEvidenceRow[] {
  return rows.map((row) => {
    const gapIds = [...new Set([...asStringList(row.gapIds), ...asStringList(row.pointedIds), ...asStringList(row.revealedIds)])];
    const appliedAt = finiteNumber(row.appliedAt) ? row.appliedAt : null;
    return {
      rejectionId: String(row.rejectionId),
      applicationId: String(row.applicationId),
      stageId: asString(row.stageId),
      stage: asString(row.stage) as GraphStageName | null,
      roleFamilyId: asString(row.roleFamilyId),
      roleFamily: asString(row.roleFamily),
      industryId: asString(row.industryId),
      industry: asString(row.industry),
      topicIds: asStringList(row.topicIds),
      gapIds,
      noteCount: typeof row.noteCount === "number" ? row.noteCount : Number(row.noteCount) || 0,
      appliedDay: appliedDayFromRow(row),
      appliedAt,
      rejectionDate: asString(row.rejectionDate),
    };
  });
}

/** Undated rows count only in "all history". */
export function filterEvidenceByPeriod(
  rows: RejectionEvidenceRow[],
  period: ReviewPeriod,
  now = Date.now(),
): RejectionEvidenceRow[] {
  return rows.filter((r) => dayInPeriod(r.appliedDay ?? null, period, now));
}

/**
 * Insights for one period only — levels recomputed from the period's rejections,
 * never from stored all-history Insight nodes.
 */
export function computeInsightsForPeriod(
  userId: string,
  rows: RejectionEvidenceRow[],
  period: ReviewPeriod,
  now = Date.now(),
): ComputedInsight[] {
  return computeInsightsFromEvidence(userId, filterEvidenceByPeriod(rows, period, now));
}

export async function listRejectionEvidence(session: GraphSession, userId: string): Promise<RejectionEvidenceRow[]> {
  const env = await runOrThrow(session, { ...LIST_EVIDENCE, params: { userId } });
  return parseEvidenceRows(env.rows);
}

type Cluster = {
  dimension: ComputedInsight["dimension"];
  key: string;
  label: string;
  aboutId: string;
  aboutLabel: ComputedInsight["about"][number]["label"];
  rows: RejectionEvidenceRow[];
};

function clusterBy(
  rows: RejectionEvidenceRow[],
  dimension: Cluster["dimension"],
  pick: (r: RejectionEvidenceRow) => { key: string; label: string; aboutId: string; aboutLabel: Cluster["aboutLabel"] } | null,
): Cluster[] {
  const map = new Map<string, Cluster>();
  for (const row of rows) {
    const p = pick(row);
    if (!p) continue;
    const existing = map.get(p.key);
    if (existing) existing.rows.push(row);
    else map.set(p.key, { dimension, key: p.key, label: p.label, aboutId: p.aboutId, aboutLabel: p.aboutLabel, rows: [row] });
  }
  return [...map.values()];
}

/** True when ≥2 rejections in the cluster each mention the same topic via notes. */
export function notesAgreeInCluster(rows: RejectionEvidenceRow[]): boolean {
  const withNotes = rows.filter((r) => r.noteCount > 0 && r.topicIds.length > 0);
  if (withNotes.length < 2) return false;
  const counts = new Map<string, number>();
  for (const r of withNotes) {
    for (const t of new Set(r.topicIds)) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.values()].some((n) => n >= 2);
}

function humanDimension(dimension: string): string {
  if (dimension === "roleFamily") return "role type";
  if (dimension === "industry") return "industry";
  if (dimension === "stage") return "hiring stage";
  if (dimension === "topic") return "topic";
  if (dimension === "gap") return "skill gap";
  return dimension;
}

function observationText(stage: GraphStageName | null, _evidenceCount: number): string {
  const tips = stage ? STAGE_OBSERVATION_TIPS[stage] : null;
  const title = tips?.title ?? "Rejection recorded";
  const tip = tips?.tip ?? "One rejection is not enough to call a pattern — we won’t invent a reason.";
  const actions = tips?.actions?.length ? ` Next step: ${tips.actions[0]}` : "";
  return `${title}. ${tip}${actions}`;
}

function patternText(level: InsightLevel, label: string, dimension: string, evidenceCount: number, notesAgree: boolean): string {
  const dim = humanDimension(dimension);
  if (level === "possible_pattern") {
    return `A few rejections (${evidenceCount}) share the same ${dim}: “${label}”. Worth watching, but not a firm conclusion yet.`;
  }
  const noteBit = notesAgree ? " Your interview notes point the same way." : "";
  return `Many rejections (${evidenceCount}) share the same ${dim}: “${label}”.${noteBit} Practice and prep for this theme first.`;
}

export function computeInsightsFromEvidence(userId: string, rows: RejectionEvidenceRow[]): ComputedInsight[] {
  if (!rows.length) return [];

  const clusters: Cluster[] = [
    ...clusterBy(rows, "stage", (r) =>
      r.stageId && r.stage ? { key: r.stage, label: r.stage, aboutId: r.stageId, aboutLabel: "Stage" } : null,
    ),
    ...clusterBy(rows, "industry", (r) =>
      r.industryId && r.industry
        ? { key: r.industryId, label: r.industry, aboutId: r.industryId, aboutLabel: "Industry" }
        : null,
    ),
    ...clusterBy(rows, "roleFamily", (r) =>
      r.roleFamilyId && r.roleFamily
        ? { key: r.roleFamilyId, label: r.roleFamily, aboutId: r.roleFamilyId, aboutLabel: "RoleFamily" }
        : null,
    ),
  ];

  // Topic / gap clusters: each rejection may contribute multiple keys
  const topicMap = new Map<string, RejectionEvidenceRow[]>();
  const gapMap = new Map<string, RejectionEvidenceRow[]>();
  for (const r of rows) {
    for (const t of r.topicIds) {
      const list = topicMap.get(t) ?? [];
      list.push(r);
      topicMap.set(t, list);
    }
    for (const g of r.gapIds) {
      const list = gapMap.get(g) ?? [];
      list.push(r);
      gapMap.set(g, list);
    }
  }
  for (const [topicId, list] of topicMap) {
    clusters.push({
      dimension: "topic",
      key: topicId,
      label: topicId.replace(/^topic_/, "").replace(/-/g, " "),
      aboutId: topicId,
      aboutLabel: "Topic",
      rows: list,
    });
  }
  for (const [gapId, list] of gapMap) {
    clusters.push({
      dimension: "gap",
      key: gapId,
      label: gapId.replace(/^(sk_|gap_)/, "").replace(/-/g, " "),
      aboutId: gapId,
      aboutLabel: gapId.startsWith("gap_") ? "Weakness" : "Skill",
      rows: list,
    });
  }

  const out: ComputedInsight[] = [];
  for (const c of clusters) {
    const rejectionIds = [...new Set(c.rows.map((r) => r.rejectionId))];
    const evidenceCount = rejectionIds.length;
    if (evidenceCount < 1) continue;

    // Observations: only emit stage-dimension clusters (Part C: stage + general tips).
    // Other dimensions need ≥2 before they become a possible pattern / pattern.
    if (c.dimension !== "stage" && evidenceCount < 2) continue;

    const notesAgree = notesAgreeInCluster(c.rows);
    const level = insightLevelForEvidence(evidenceCount, notesAgree);
    if (c.dimension !== "stage" && level === "observation") continue;

    const confidence = insightConfidence(evidenceCount, level);
    const stageName = c.dimension === "stage" ? (c.key as GraphStageName) : c.rows[0]?.stage;
    const text =
      level === "observation"
        ? observationText(stageName ?? null, evidenceCount)
        : patternText(level, c.label, c.dimension, evidenceCount, notesAgree);

    const id = stableId("ins", userId, c.dimension, slug(c.key));
    out.push({
      id,
      text,
      level,
      confidence,
      evidenceCount,
      dimension: c.dimension,
      key: c.key,
      label: c.label,
      rejectionIds,
      about: [{ id: c.aboutId, label: c.aboutLabel }],
      notesAgree,
    });
  }

  // Prefer stronger insights first when consumers slice.
  out.sort((a, b) => {
    const rank = (l: InsightLevel) => (l === "pattern" ? 0 : l === "possible_pattern" ? 1 : 2);
    return rank(a.level) - rank(b.level) || b.evidenceCount - a.evidenceCount || b.confidence - a.confidence;
  });
  return out;
}

/** Wipe prior Insights for this user and write freshly computed ones with evidence links. */
export async function recomputeInsights(
  session: GraphSession,
  userId: string,
): Promise<{ insights: ComputedInsight[]; wrote: number }> {
  const rows = await listRejectionEvidence(session, userId);
  const insights = computeInsightsFromEvidence(userId, rows);

  await runOrThrow(session, deleteUserInsights(userId));

  let wrote = 0;
  for (const insight of insights) {
    await runOrThrow(
      session,
      mergeInsight({
        id: insight.id,
        text: insight.text,
        level: insight.level,
        confidence: insight.confidence,
        evidenceCount: insight.evidenceCount,
      }),
    );
    const links: GraphStatement[] = [
      ...insight.rejectionIds.map((rid) => linkInsightSupportedBy(insight.id, rid, "Rejection")),
      ...insight.about.map((a) => linkInsightAbout(insight.id, a.id, a.label)),
    ];
    await runAll(session, links);
    wrote += 1;
  }

  return { insights, wrote };
}

/** Insights that an application’s rejection supports (for UI “What Soarli sees”). */
export function insightsForApplication(insights: ComputedInsight[], applicationId: string, evidence: RejectionEvidenceRow[]): ComputedInsight[] {
  const rejIds = new Set(evidence.filter((e) => e.applicationId === applicationId).map((e) => e.rejectionId));
  return insights.filter((i) => i.rejectionIds.some((id) => rejIds.has(id)));
}
