/**
 * Phase 7 optional lessons — local Relate/OPFS only (never Firestore).
 * Wiped with "Delete my graph". Used as few-shot hints for on-device Nano.
 */
import { tokenize } from "../nl/normalize.ts";
import type { GraphSession, GraphStatement } from "./types.ts";

export const LESSON_CONSTRAINT: GraphStatement = {
  name: "constraint.Lesson.id",
  cypher: "CREATE CONSTRAINT lesson_id IF NOT EXISTS FOR (n:Lesson) REQUIRE n.id IS UNIQUE",
};

export interface LessonRow {
  id: string;
  utterance: string;
  resolvedIntent: string;
  at: number;
}

export function upsertLessonStatement(input: {
  userId: string;
  utterance: string;
  resolvedIntent: string;
  at?: number;
}): GraphStatement {
  const id = `lesson_${Math.abs(hash(input.utterance + "|" + input.resolvedIntent)).toString(36)}`;
  return {
    name: "lesson.upsert",
    cypher: `
MERGE (u:User {id: $userId})
MERGE (l:Lesson {id: $id})
SET l.utterance = $utterance, l.resolvedIntent = $resolvedIntent, l.at = $at
MERGE (u)-[:LEARNED]->(l)
RETURN l.id AS id
`,
    params: {
      userId: input.userId,
      id,
      utterance: input.utterance.slice(0, 240),
      resolvedIntent: input.resolvedIntent.slice(0, 120),
      at: input.at ?? Date.now(),
    },
  };
}

export function listLessonsStatement(userId: string, limit = 40): GraphStatement {
  return {
    name: "lesson.list",
    cypher: `
MATCH (u:User {id: $userId})-[:LEARNED]->(l:Lesson)
RETURN l.id AS id, l.utterance AS utterance, l.resolvedIntent AS resolvedIntent, l.at AS at
ORDER BY l.at DESC
LIMIT $limit
`,
    params: { userId, limit },
  };
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

function overlap(a: string[], b: string[]): number {
  const set = new Set(b);
  let n = 0;
  for (const t of a) if (set.has(t)) n++;
  return n;
}

/** Top lessons by token overlap with the current utterance (max 3). */
export function topLessonsForUtterance(utterance: string, lessons: LessonRow[], limit = 3): LessonRow[] {
  const tokens = tokenize(utterance);
  if (!tokens.length || !lessons.length) return [];
  return [...lessons]
    .map((l) => ({ l, score: overlap(tokens, tokenize(l.utterance)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.l.at - a.l.at)
    .slice(0, limit)
    .map((x) => x.l);
}

export async function saveLesson(
  session: GraphSession,
  input: { userId: string; utterance: string; resolvedIntent: string },
): Promise<void> {
  const env = await session.run(upsertLessonStatement(input));
  if (env.error) throw new Error(env.error);
}

export async function loadLessons(session: GraphSession, userId: string): Promise<LessonRow[]> {
  const env = await session.run(listLessonsStatement(userId));
  if (env.error) throw new Error(env.error);
  return (env.rows ?? []).map((r) => ({
    id: String(r.id ?? ""),
    utterance: String(r.utterance ?? ""),
    resolvedIntent: String(r.resolvedIntent ?? ""),
    at: Number(r.at ?? 0),
  }));
}
