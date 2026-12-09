import { companyId, normalizeCompany, skillId, type AgentEngine, type AgentId, type AgentStore, type CompanyDoc, type GapKind, type SkillDoc } from "@soarli/core";

/** Upserts the company node; returns its id ("" when the name is empty). */
export async function putCompany(store: AgentStore, uid: string, name: string, source: AgentId, engine: AgentEngine, now = Date.now()): Promise<string> {
  const id = companyId(name);
  if (!id) return "";
  const prev = await store.get<CompanyDoc>("companies", id);
  if (!prev) await store.put<CompanyDoc>("companies", { id, uid, createdAt: now, source, engine, name: name.replace(/\s*\(demo\)\s*$/i, "").trim(), normalized: normalizeCompany(name) });
  return id;
}

/** Upserts the skill / communication-gap node; returns its id. */
export async function putSkill(store: AgentStore, uid: string, label: string, kind: GapKind, source: AgentId, engine: AgentEngine, now = Date.now()): Promise<string> {
  const id = skillId(label, kind);
  if (!id) return "";
  const prev = await store.get<SkillDoc>("skills", id);
  if (!prev) await store.put<SkillDoc>("skills", { id, uid, createdAt: now, source, engine, label, kind });
  return id;
}
