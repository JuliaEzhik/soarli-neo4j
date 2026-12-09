/**
 * Part E/F — read-only Relate answers for Manager chat and UI panels.
 * Never invent reasons; surface level + evidence counts from the graph.
 */
import {
  MIRA_USER_ID,
  everythingForCompany,
  whatToLearnNext,
  whatWentWrong,
  whereToFocus,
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

export type GraphReadKind = "whatWentWrong" | "whereToFocus" | "whatToLearnNext" | "everythingForCompany" | "alreadyApplied";

export function detectGraphRead(text: string): GraphReadKind | null {
  const t = text.trim();
  if (/\bwhat went wrong\b|\bwhy (do|did|am) i (keep )?(get(ting)?|being) rejected\b|\brejection patterns?\b|\bpatterns? in my (interviews|rejections)\b/i.test(t)) {
    return "whatWentWrong";
  }
  if (/\bwhere should i focus\b|\bwhere to focus\b|\bwhich (industry|role|sector)s?\b.*\b(focus|priorit|better)\b|\bdepriorit/i.test(t)) {
    return "whereToFocus";
  }
  if (/\bwhat should i learn next\b|\blearn next\b|\bwhat to learn\b/i.test(t)) {
    return "whatToLearnNext";
  }
  if (/\b(show |everything |what do you know ).*connected to\b|\beverything (about|for|on) \b/i.test(t)) {
    return "everythingForCompany";
  }
  if (/\balready applied\b|\bhave i (already )?applied\b|\bis this a repost\b/i.test(t)) {
    return "alreadyApplied";
  }
  return null;
}

async function runRows(session: GraphSession, statement: GraphStatement): Promise<{ rows: Record<string, unknown>[]; name: string }> {
  const env = await session.run(statement);
  if (env.error) throw new Error(env.error);
  return { rows: env.rows ?? [], name: statement.name };
}

/** Prefer live Firebase uid; fall back to Mira demo user when the local graph only has the seed. */
export async function resolveGraphUserId(session: GraphSession, uid: string): Promise<string> {
  const probe = await session.run({
    name: "query.userExists",
    cypher: `MATCH (u:User {id: $id}) RETURN u.id AS id LIMIT 1`,
    params: { id: uid },
  });
  if ((probe.rows?.length ?? 0) > 0) return uid;
  const mira = await session.run({
    name: "query.miraExists",
    cypher: `MATCH (u:User {id: $id}) RETURN u.id AS id LIMIT 1`,
    params: { id: MIRA_USER_ID },
  });
  if ((mira.rows?.length ?? 0) > 0) return MIRA_USER_ID;
  return uid;
}

export interface GraphReadResult {
  kind: GraphReadKind;
  queryName: string;
  text: string;
  rows: Record<string, unknown>[];
}

function formatWhatWentWrong(rows: Record<string, unknown>[]): string {
  if (!rows.length) {
    return "I don’t have enough rejection evidence in the local graph yet. After applications sync (or you load the Mira demo), I’ll show Observations / Possible patterns / Patterns with counts — I won’t invent reasons.";
  }
  const lines = ["Here’s what the local graph supports (evidence only — nothing invented):", ""];
  const seen = new Set<string>();
  for (const r of rows) {
    const id = String(r.insightId ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const level = levelLabel(String(r.level ?? "observation"));
    const n = Number(r.evidenceCount ?? r.evidenceLinks ?? 0);
    const text = String(r.text ?? "").trim();
    lines.push(`- **${level}** (based on ${n} application${n === 1 ? "" : "s"}): ${text || "(no text)"}`);
  }
  return lines.join("\n");
}

function formatWhereToFocus(rows: Record<string, unknown>[]): string {
  if (!rows.length) {
    return "No stage-reach data in the local graph yet. Sync applications or load the demo, then ask again.";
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

function formatWhatToLearnNext(rows: Record<string, unknown>[]): string {
  if (!rows.length) {
    return "No courses linked to Possible patterns / Patterns in the local graph yet. Load the Mira demo or sync rejections, then ask again.";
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
  const lines = ["Courses tied to your strongest graph insights (prefer skills that build on what you already have):", ""];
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
  else {
    formatted = rows.length
      ? `Company graph snapshot:\n\`\`\`json\n${JSON.stringify(rows, null, 2).slice(0, 2500)}\n\`\`\``
      : "Nothing connected to that company in the local graph.";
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
