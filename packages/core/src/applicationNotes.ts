/**
 * Distinguish user notes ABOUT an application from chat commands that created it.
 * Creation messages must never be quoted as feedback ("Notes say: …").
 */
import type { Application } from "./tracker.ts";

const CREATE_CMD =
  /^(?:hey[, ]+)?(?:please[, ]+)?(?:i )?(?:just )?applied\b|^(?:create|add)(?: an)? application\b/i;

/** True when the whole string looks like a chat create-application command, not feedback. */
export function isChatCreationCommandNote(notes: string, company = "", role = ""): boolean {
  const trimmed = notes.trim();
  if (!trimmed || trimmed.length > 280) return false;
  // Multi-line notes: only the first line may be a create command (handled by strip).
  if (trimmed.split(/\n+/).filter(Boolean).length > 1) return false;
  const t = trimmed.replace(/\s+/g, " ");
  if (!CREATE_CMD.test(t) && !/\b(?:i )?(?:just )?applied (?:for|to|at|here|in)\b/i.test(t)) return false;
  const companyOk = !company.trim() || t.toLowerCase().includes(company.trim().toLowerCase());
  const roleOk = !role.trim() || t.toLowerCase().includes(role.trim().toLowerCase());
  // Require company match when we know it; role is optional (create-without-role paths).
  return companyOk && (roleOk || !role.trim());
}

/** Remove a leading/sole creation command from notes; keep real user text unchanged otherwise. */
export function stripChatCreationCommandNotes(notes: string, company = "", role = ""): string {
  if (!notes) return notes;
  const trimmed = notes.trim();
  if (isChatCreationCommandNote(trimmed, company, role)) return "";
  const parts = notes.split(/\n/).map((p) => p.trimEnd());
  const first = parts[0]?.trim() ?? "";
  if (parts.length > 1 && isChatCreationCommandNote(first, company, role)) {
    return parts.slice(1).join("\n").replace(/^\n+/, "").trimEnd();
  }
  return notes;
}

/** Idempotent: clear creation-command text from app.notes. */
export function migrateApplicationNotes(app: Application): Application {
  const cleaned = stripChatCreationCommandNotes(app.notes ?? "", app.company_name, app.vacancy_title);
  if (cleaned === (app.notes ?? "")) return app;
  return { ...app, notes: cleaned };
}

/** Notes safe to quote in reviews (empty → treat as no notes). */
export function userFacingAppNotes(app: Application): string {
  return stripChatCreationCommandNotes(app.notes ?? "", app.company_name, app.vacancy_title).trim();
}

export function migrateApplicationsNotes(apps: Application[]): {
  apps: Application[];
  changed: Application[];
} {
  const changed: Application[] = [];
  const next = apps.map((app) => {
    const migrated = migrateApplicationNotes(app);
    if (migrated.notes !== app.notes) changed.push(migrated);
    return migrated;
  });
  return { apps: next, changed };
}
