/**
 * Part E/F — read-only Relate answers for Manager chat and UI panels.
 * Never invent reasons; surface level + evidence counts from the graph.
 */
import {
  detectGraphRead as detectGraphReadFromNl,
  everythingForCompany,
  rejectionsByIndustry,
  whatToLearnNext,
  whatWentWrong,
  whereToFocus,
  type GraphReadKind as CoreGraphReadKind,
  type GraphSession,
  type GraphStatement,
} from "@soarli/core";
import type { AgentContext } from "./context.ts";

export type InsightLevelLabel = "Observation" | "Possible pattern" | "Pattern";

export function levelLabel(level: string | null | undefined): InsightLevelLabel {
  if (level === "pattern") return "Pattern";
  if (level === "possible_pattern") return "Possible pattern";
  return "Observation";
}

export type GraphReadKind = CoreGraphReadKind;

/** Thin wrapper — registry/classifier in @soarli/core (Phase 6). */
export function detectGraphRead(text: string, companies: string[] = []): GraphReadKind | null {
  return detectGraphReadFromNl(text, { companies });
}

async function runRows(session: GraphSession, statement: GraphStatement): Promise<{ rows: Record<string, unknown>[]; name: string }> {
  const env = await session.run(statement);
  if (env.error) throw new Error(env.error);
  return { rows: env.rows ?? [], name: statement.name };
}

/**
 * Always use the signed-in Firebase uid.
 * Never silently fall back to Mira demo data — a real user without a graph node
 * gets empty graph reads / tracker-only answers, not someone else's insights.
 */
export async function resolveGraphUserId(_session: GraphSession, uid: string): Promise<string> {
  return uid;
}

export interface GraphReadResult {
  kind: GraphReadKind;
  queryName: string;
  text: string;
  rows: Record<string, unknown>[];
}

function aboutName(row: Record<string, unknown>): string {
  const about = row.about;
  if (Array.isArray(about) && about[0] && typeof about[0] === "object") {
    const first = about[0] as { name?: string; id?: string };
    if (first.name) return String(first.name);
  }
  // Fall back: strip old “Pattern (based on N…): …” prefixes from stored insight text.
  const raw = String(row.text ?? "")
    .replace(/^(Observation|Possible pattern|Pattern)\s*\([^)]+\):\s*/i, "")
    .replace(/\brepeated rejections share \w+\s+[“"]([^”"]+)[”"]/i, "$1")
    .replace(/\bseveral rejections share \w+\s+[“"]([^”"]+)[”"].*/i, "$1")
    .trim();
  const m = raw.match(/[“"]([^”"]+)[”"]/);
  return m?.[1] ?? (raw.slice(0, 80) || "this theme");
}

function aboutKind(row: Record<string, unknown>): string {
  const about = row.about;
  if (Array.isArray(about) && about[0] && typeof about[0] === "object") {
    const labels = (about[0] as { labels?: string[] }).labels ?? [];
    if (labels.includes("Industry")) return "industry";
    if (labels.includes("RoleFamily")) return "type of role";
    if (labels.includes("Stage")) return "hiring stage";
    if (labels.includes("Topic")) return "topic";
    if (labels.includes("Weakness") || labels.includes("Skill")) return "skill gap";
  }
  const t = String(row.text ?? "");
  if (/industry/i.test(t)) return "industry";
  if (/roleFamily|role type/i.test(t)) return "type of role";
  if (/stage/i.test(t)) return "hiring stage";
  return "theme";
}

function themeLine(name: string, kind: string, level: string, n: number, total: number): string {
  const label = levelLabel(level);
  const ofTotal = total > 0 ? ` · ${n} of ${total} rejections` : n > 0 ? ` · ${n} rejection${n === 1 ? "" : "s"}` : "";
  return `**${name}** (${kind}) · ${label}${ofTotal}`;
}

/** Plain-language rejection summary: level + counts, no “many”/“couple”, no graph jargon. */
export function formatWhatWentWrong(rows: Record<string, unknown>[]): string {
  if (!rows.length) {
    return "I don’t have enough rejection history yet to spot a clear theme. After you track more rejected applications, I can say what keeps showing up — I won’t invent reasons.";
  }

  type Item = { id: string; level: string; n: number; name: string; kind: string };
  const seen = new Set<string>();
  const items: Item[] = [];
  const appIds = new Set<string>();
  for (const r of rows) {
    const appId = String(r.applicationId ?? "");
    if (appId) appIds.add(appId);
    const id = String(r.insightId ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    items.push({
      id,
      level: String(r.level ?? "observation"),
      n: Number(r.evidenceCount ?? r.evidenceLinks ?? 0),
      name: aboutName(r),
      kind: aboutKind(r),
    });
  }
  items.sort((a, b) => {
    const rank = (l: string) => (l === "pattern" ? 0 : l === "possible_pattern" ? 1 : 2);
    return rank(a.level) - rank(b.level) || b.n - a.n;
  });

  const total = Math.max(appIds.size, ...items.map((i) => i.n), 0);
  const strong = items.filter((i) => i.level === "pattern");
  const maybe = items.filter((i) => i.level === "possible_pattern");
  const observations = items.filter((i) => i.level === "observation" || (!["pattern", "possible_pattern"].includes(i.level)));
  const lines: string[] = [];

  if (strong.length) {
    lines.push("Clearest themes:");
    for (const i of strong.slice(0, 5)) {
      lines.push(`- ${themeLine(i.name, i.kind, i.level, i.n, total)}`);
    }
  }
  if (maybe.length) {
    lines.push("Early signals:");
    for (const i of maybe.slice(0, 4)) {
      lines.push(`- ${themeLine(i.name, i.kind, i.level, i.n, total)}`);
    }
  }
  if (!strong.length && !maybe.length) {
    if (observations.length) {
      lines.push("Observations so far:");
      for (const i of observations.slice(0, 5)) {
        lines.push(`- ${themeLine(i.name, i.kind, i.level, i.n || 1, total)}`);
      }
      lines.push("");
      lines.push("Nothing repeats enough yet to call a clear pattern. Keep logging rejections and notes.");
    } else {
      lines.push("Nothing repeats enough yet to call a clear pattern. Keep logging rejections and notes.");
    }
  } else if (observations.length && items.length <= 6) {
    for (const i of observations.slice(0, 3)) {
      lines.push(`- ${themeLine(i.name, i.kind, i.level, i.n || 1, total)}`);
    }
  }

  if (strong.length) {
    lines.push("");
    lines.push("I’d practice the clearest themes first. Ask “what should I learn next?” if you want concrete resources.");
  } else if (maybe.length) {
    lines.push("");
    lines.push("Keep an eye on the early signals and add short interview notes when you can. Ask “what should I learn next?” if you want concrete resources.");
  }

  return lines.join("\n").trim();
}

function formatWhereToFocus(rows: Record<string, unknown>[]): string {
  if (!rows.length) {
    return "No stage-reach data from your rejected applications yet. Add or update applications, then ask again.";
  }
  const totals = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.industry} · ${r.roleFamily}`;
    totals.set(key, (totals.get(key) ?? 0) + Number(r.applications ?? 0));
  }
  const byBucket = new Map<string, Array<{ stage: string; n: number }>>();
  for (const r of rows) {
    const key = `${r.industry} · ${r.roleFamily}`;
    const list = byBucket.get(key) ?? [];
    list.push({ stage: String(r.stage), n: Number(r.applications ?? 0) });
    byBucket.set(key, list);
  }
  const lines = ["Stage reach by industry and role family (counts from your applications):", ""];
  const sorted = [...byBucket.entries()].sort((a, b) => (totals.get(b[0]) ?? 0) - (totals.get(a[0]) ?? 0));
  for (const [bucket, stages] of sorted.slice(0, 8)) {
    const total = totals.get(bucket) ?? 0;
    lines.push(`**${bucket}** (${total} stage hits)`);
    for (const s of stages.sort((a, b) => b.n - a.n).slice(0, 5)) {
      lines.push(`- ${s.stage}: ${s.n}`);
    }
    lines.push("");
  }
  lines.push("Keep going where you already reach later stages; deprioritise buckets stuck early — these are counts, not diagnoses.");
  return lines.join("\n").trim();
}

function formatRejectionsByIndustry(rows: Record<string, unknown>[]): string {
  if (!rows.length) {
    return "I don’t see industries linked to your rejections yet. Add applications with a company industry, then ask again.";
  }
  const lines = ["Here’s where your rejections show up by industry (more rejections in a group = clearer signal):", ""];
  for (const r of rows) {
    const n = Number(r.rejections ?? 0);
    if (n <= 0) continue;
    lines.push(`- **${r.industry}**: ${n} time${n === 1 ? "" : "s"}`);
  }
  lines.push("", "Ask “what should I improve based on my rejections?” for a simple summary of what to practice.");
  return lines.join("\n");
}

function formatWhatToLearnNext(rows: Record<string, unknown>[]): string {
  // Prefer Learning Coach's buildLearningPlan for chat; this path is unused for whatToLearnNext compose.
  if (!rows.length) {
    return "Nothing to base this on yet — add applications or interview notes, or run Top matches.";
  }
  const byInsight = new Map<string, { level: string; insight: string; courses: Array<{ title: string; provider: string; url: string }> }>();
  for (const r of rows) {
    const key = String(r.insight ?? r.insightLevel ?? "");
    const entry = byInsight.get(key) ?? { level: String(r.insightLevel ?? ""), insight: String(r.insight ?? ""), courses: [] };
    const title = String(r.title ?? "");
    if (title && !entry.courses.some((c) => c.title === title)) {
      entry.courses.push({ title, provider: String(r.provider ?? ""), url: String(r.url ?? "") });
    }
    byInsight.set(key, entry);
  }
  const lines = ["Courses tied to themes that repeat in your rejected applications (prefer skills that build on what you already have):", ""];
  for (const [, g] of [...byInsight.entries()].slice(0, 6)) {
    lines.push(`### ${levelLabel(g.level)} — ${g.insight}`);
    for (const c of g.courses.slice(0, 3)) {
      lines.push(`- [${c.title}](${c.url})${c.provider ? ` · ${c.provider}` : ""}`);
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}

export async function readGraphForChat(ctx: AgentContext, text: string, kind: GraphReadKind): Promise<GraphReadResult | null> {
  if (!ctx.graph) return null;
  const userId = await resolveGraphUserId(ctx.graph, ctx.uid);
  let statement: GraphStatement;
  if (kind === "whatWentWrong") {
    statement = whatWentWrong({ userId, applicationId: null });
  } else if (kind === "whereToFocus") {
    statement = whereToFocus({ userId });
  } else if (kind === "whatToLearnNext") {
    statement = whatToLearnNext({ userId });
  } else if (kind === "rejectionsByIndustry") {
    statement = rejectionsByIndustry({ userId });
  } else if (kind === "everythingForCompany") {
    const m = text.match(/(?:connected to|everything (?:about|for|on))\s+(.+?)(?:\?|$)/i);
    const name = m?.[1]?.trim().replace(/[.?]$/, "") || null;
    if (!name) return null;
    statement = everythingForCompany({ name });
  } else {
    return null; // alreadyApplied needs a jobId from Job Scout context
  }

  const { rows, name: queryName } = await runRows(ctx.graph, statement);
  let formatted: string;
  if (kind === "whatWentWrong") formatted = formatWhatWentWrong(rows);
  else if (kind === "whereToFocus") formatted = formatWhereToFocus(rows);
  else if (kind === "whatToLearnNext") formatted = formatWhatToLearnNext(rows);
  else if (kind === "rejectionsByIndustry") formatted = formatRejectionsByIndustry(rows);
  else {
    formatted = rows.length
      ? `Company graph snapshot:\n\`\`\`json\n${JSON.stringify(rows, null, 2).slice(0, 2500)}\n\`\`\``
      : "Nothing connected to that company in your applications yet.";
  }
  return { kind, queryName, text: formatted, rows };
}

export async function whatWentWrongForApp(
  session: GraphSession,
  userId: string,
  applicationId: string,
): Promise<Array<{ insightId: string; text: string; level: string; confidence: number; evidenceCount: number }>> {
  const uid = await resolveGraphUserId(session, userId);
  const { rows } = await runRows(session, whatWentWrong({ userId: uid, applicationId }));
  const out: Array<{ insightId: string; text: string; level: string; confidence: number; evidenceCount: number }> = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const insightId = String(r.insightId ?? "");
    if (!insightId || seen.has(insightId)) continue;
    seen.add(insightId);
    out.push({
      insightId,
      text: String(r.text ?? ""),
      level: String(r.level ?? "observation"),
      confidence: Number(r.confidence ?? 0),
      evidenceCount: Number(r.evidenceCount ?? r.evidenceLinks ?? 0),
    });
  }
  return out;
}

export async function learnNextFromGraph(
  session: GraphSession,
  userId: string,
): Promise<Array<{ insight: string; level: string; courses: Array<{ title: string; provider: string; url: string; free: boolean }> }>> {
  const uid = await resolveGraphUserId(session, userId);
  const { rows } = await runRows(session, whatToLearnNext({ userId: uid }));
  const byInsight = new Map<string, { insight: string; level: string; courses: Array<{ title: string; provider: string; url: string; free: boolean }> }>();
  for (const r of rows) {
    const insight = String(r.insight ?? "");
    const entry = byInsight.get(insight) ?? { insight, level: String(r.insightLevel ?? ""), courses: [] };
    const title = String(r.title ?? "");
    if (title && !entry.courses.some((c) => c.title === title)) {
      entry.courses.push({
        title,
        provider: String(r.provider ?? ""),
        url: String(r.url ?? ""),
        free: Boolean(r.free),
      });
    }
    byInsight.set(insight, entry);
  }
  return [...byInsight.values()];
}
