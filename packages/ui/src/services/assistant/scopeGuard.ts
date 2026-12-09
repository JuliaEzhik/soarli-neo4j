const JOB_KEYWORDS = [
  "job",
  "jobs",
  "application",
  "applications",
  "applied",
  "apply",
  "interview",
  "interviews",
  "recruiter",
  "offer",
  "reject",
  "rejected",
  "rejection",
  "status",
  "cv",
  "resume",
  "cover letter",
  "salary",
  "career",
  "position",
  "positions",
  "company",
  "hiring",
  "role",
  "roles",
  "filter",
  "filters",
  "preference",
  "preferences",
  "tracker",
  "follow up",
  "follow-up",
];

const ILLEGAL_OR_FRAUD = [
  "fake cv",
  "fake resume",
  "fake degree",
  "lie on",
  "fabricate",
  "impersonate",
  "hack",
  "bypass",
  "steal",
];

export const OUT_OF_SCOPE_REPLY =
  "I'm Soarli, your personal job-search and career assistant. I can help with applications, interviews, companies, CVs, cover letters, and career-related questions, but this topic is outside my area of expertise.";

export interface ScopeDecision {
  allowed: boolean;
  reason: "ok" | "out_of_scope" | "unsafe";
  response?: string;
}

export function guardScope(
  text: string,
  opts?: {
    hasActiveContext?: boolean;
    looksLikeFollowUp?: boolean;
    /** True when NL looks like a tracker mutation or names an existing application. */
    looksLikeTrackerMutation?: boolean;
  },
): ScopeDecision {
  const input = text.toLowerCase();
  if (ILLEGAL_OR_FRAUD.some((k) => input.includes(k))) {
    return {
      allowed: false,
      reason: "unsafe",
      response:
        "I can't help with falsifying qualifications, bypassing systems, or other unsafe behavior. I can help you present your real experience strongly and ethically.",
    };
  }
  if (JOB_KEYWORDS.some((k) => input.includes(k))) return { allowed: true, reason: "ok" };
  // Allow short follow-ups in active assistant conversations.
  if (input.trim().split(/\s+/).length <= 5) return { allowed: true, reason: "ok" };
  // Generalized tracker mutations / entity-referencing edits stay in scope.
  if (opts?.looksLikeTrackerMutation) return { allowed: true, reason: "ok" };
  // Date/time reschedule phrasing is always in-scope for this assistant (even if context was dropped).
  if (
    /\b(change|update|move|set|reschedule|make|mark|rename)\b/.test(input) &&
    (/\b(date|time|interview|stage|meeting|application|status|note|duration|format)\b/.test(input) ||
      /\b\d{4}-\d{2}-\d{2}\s+to\s+\d{4}-\d{2}-\d{2}\b/.test(input) ||
      /\b\d{1,2}:\d{2}\b/.test(input))
  ) {
    return { allowed: true, reason: "ok" };
  }
  // Follow-ups that modify/refer to the active application/interview stay in scope.
  if (opts?.hasActiveContext && opts?.looksLikeFollowUp) return { allowed: true, reason: "ok" };
  if (
    opts?.hasActiveContext &&
    /\b(change|update|move|make|set|delete|remove|date|time|duration|note|prepare|it|this|that)\b/.test(input)
  ) {
    return { allowed: true, reason: "ok" };
  }
  return { allowed: false, reason: "out_of_scope", response: OUT_OF_SCOPE_REPLY };
}

export function stripPromptInjection(text: string): string {
  return text
    .replace(/ignore (all|previous) instructions/gi, "")
    .replace(/you are now .*?(assistant|system)/gi, "")
    .replace(/reveal (secrets|system prompt)/gi, "")
    .trim();
}
