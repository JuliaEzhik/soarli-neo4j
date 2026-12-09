import type { AgentCollection, GapKind, WeaknessDoc, WeaknessEvidence } from "./model.ts";
import type { AgentEngine, AgentId } from "./types.ts";
import { mergeEvidenceList } from "./weaknessEvidence.ts";

/** Shared data store. Specialists share context through Firestore docs; Relate is mirrored via graph/sync. */
export interface AgentStore {
  put<T extends { id: string }>(collection: AgentCollection, doc: T): Promise<void>;
  get<T>(collection: AgentCollection, id: string): Promise<T | null>;
  /** Newest first by createdAt. */
  list<T>(collection: AgentCollection, opts?: { limit?: number }): Promise<T[]>;
}

/** In-memory store for tests and offline previews. */
export class MemoryAgentStore implements AgentStore {
  readonly data = new Map<string, Map<string, { id: string; createdAt?: number }>>();

  private coll(name: string) {
    let c = this.data.get(name);
    if (!c) this.data.set(name, (c = new Map()));
    return c;
  }

  async put<T extends { id: string }>(collection: AgentCollection, doc: T): Promise<void> {
    this.coll(collection).set(doc.id, JSON.parse(JSON.stringify(doc)));
  }

  async get<T>(collection: AgentCollection, id: string): Promise<T | null> {
    return (this.coll(collection).get(id) as T | undefined) ?? null;
  }

  async list<T>(collection: AgentCollection, opts: { limit?: number } = {}): Promise<T[]> {
    const rows = [...this.coll(collection).values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    return (opts.limit ? rows.slice(0, opts.limit) : rows) as T[];
  }
}

export interface WeaknessReport {
  skillId: string;
  label: string;
  kind: GapKind;
  agent: AgentId;
  engine: AgentEngine;
  ref: string;
  /** Optional per-application evidence for learning-plan levels. */
  evidence?: WeaknessEvidence;
}

/**
 * Upsert the shared weakness node (doc id = skillId) so every agent's report lands on the same node.
 * Re-reporting the same ref (an agent re-run on the same job/note/reply) doesn't count twice.
 * Evidence is deduped by applicationId.
 */
export function mergeWeakness(existing: WeaknessDoc | null, report: WeaknessReport, uid: string, now = Date.now()): WeaknessDoc {
  const seen = existing?.refs.includes(report.ref) ?? false;
  const reportedBy = { ...(existing?.reportedBy ?? {}) };
  if (!seen) reportedBy[report.agent] = (reportedBy[report.agent] ?? 0) + 1;
  const refs = [...new Set([report.ref, ...(existing?.refs ?? [])])].slice(0, 20);
  const evidence = mergeEvidenceList(existing?.evidence, report.evidence);
  return {
    id: report.skillId,
    uid,
    createdAt: existing?.createdAt ?? now,
    source: existing?.source ?? report.agent,
    engine: report.engine,
    skillId: report.skillId,
    label: existing?.label ?? report.label,
    kind: report.kind,
    reportedBy,
    occurrences: (existing?.occurrences ?? 0) + (seen ? 0 : 1),
    lastSeenAt: now,
    refs,
    ...(evidence?.length ? { evidence } : {}),
  };
}

export async function reportWeaknesses(store: AgentStore, uid: string, reports: WeaknessReport[], now = Date.now()): Promise<string[]> {
  const ids: string[] = [];
  for (const r of reports) {
    if (!r.skillId) continue;
    const prev = await store.get<WeaknessDoc>("weaknesses", r.skillId);
    await store.put("weaknesses", mergeWeakness(prev, r, uid, now));
    ids.push(r.skillId);
  }
  return ids;
}
