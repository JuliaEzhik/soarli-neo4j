import type { LocalStore } from "../localStore.ts";
import type { ActionAuditRecord } from "./types.ts";

const KEY = "assistant:actionAudit";

export async function loadAudit(local: LocalStore): Promise<ActionAuditRecord[]> {
  return (await local.get<ActionAuditRecord[]>(KEY)) ?? [];
}

export async function appendAudit(local: LocalStore, record: ActionAuditRecord): Promise<ActionAuditRecord[]> {
  const rows = await loadAudit(local);
  const next = [record, ...rows].slice(0, 200);
  await local.set(KEY, next);
  return next;
}
