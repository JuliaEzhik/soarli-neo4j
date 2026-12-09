/**
 * Distinguish user notes ABOUT an application from chat commands that created it.
 * Creation messages must never be quoted as feedback ("Notes say: …").
 * Never delete text that might be the user's own note.
 */
import type { Application } from "./tracker.ts";

/** Same CREATE cues the chat parser uses — but we add hard safety guards below. */
const CREATE_CUE =
  /^(?:hey[, ]+)?(?:please[, ]+)?(?:i )?(?:just )?applied\b|^(?:create|add)(?: an)? application\b/i;

/** Extra content that means this is a real note, not a bare create command. */
const REAL_NOTE_MARKERS =
  /\b(?:via|recruiter|referral|referred|said|follow[\s-]?up|follow up|through a|because|they |she |he |panel|interview|feedback|told|wanted|experience)\b|[;]|\.\s+\S/i;

/**
 * True only when the string is almost certainly the old chat CREATE_APPLICATION echo:
 * - ≤ 120 chars, single sentence / line
 * - matches a create cue and the company (when known)
 * - no extra clauses (referral, recruiter, “said”, follow-up, second sentence, `;`)
 */
export function isChatCreationCommandNote(notes: string, company = "", role = ""): boolean {
  const trimmed = notes.trim();
  if (!trimmed || trimmed.length > 120) return false;
  if (trimmed.split(/\n+/).filter(Boolean).length > 1) return false;
  const t = trimmed.replace(/\s+/g, " ");
  if (REAL_NOTE_MARKERS.test(t)) return false;
  if (!CREATE_CUE.test(t) && !/^(?:hey[, ]+)?(?:i )?(?:just )?applied (?:for|to|at|here|in)\b/i.test(t)) {
    return false;
  }
  const companyOk = !company.trim() || t.toLowerCase().includes(company.trim().toLowerCase());
  if (!companyOk) return false;
  // Role is optional; when present, prefer a match but do not require it (create-without-role paths).
  void role;
  return true;
}

/** Remove a sole / leading creation command; keep real user text unchanged otherwise. */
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

/** Idempotent: clear creation-command text from app.notes only in the exact create-command case. */
export function migrateApplicationNotes(app: Application): Application {
  const cleaned = stripChatCreationCommandNotes(app.notes ?? "", app.company_name, app.vacancy_title);
  if (cleaned === (app.notes ?? "")) return app;
  return { ...app, notes: cleaned };
}

/** Notes safe to quote in reviews / graph (empty → treat as no notes). */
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
