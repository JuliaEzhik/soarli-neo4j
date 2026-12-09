import { scoreIntents } from "@soarli/core";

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

/** Clear non-career topics — short redirect without calling Nano. */
const CLEARLY_OUT = [
  /\b(weather|forecast|temperature)\b/i,
  /\b(cake|recipe|cook|baking)\b/i,
  /\b(football|soccer|bundesliga|world cup)\s+(score|result|match)\b/i,
  /\b(stock price|crypto|bitcoin)\b/i,
  /\b(tell me a joke)\b/i,
];

export const OUT_OF_SCOPE_REPLY =
  "I'm focused on your job search — applications, interviews, CVs, and career moves. Ask me something in that area?";

export interface ScopeDecision {
  allowed: boolean;
  reason: "ok" | "out_of_scope" | "unsafe";
  response?: string;
  /** When rules were unsure and we stayed in scope for a clarifying turn. */
  assumedInScope?: boolean;
}

export interface ScopeGuardOpts {
  hasActiveContext?: boolean;
  looksLikeFollowUp?: boolean;
  /** True when NL looks like a tracker mutation or names an existing application. */
  looksLikeTrackerMutation?: boolean;
  /** Phase 3 follow-up already resolved against ConversationFocus. */
  followUpResolved?: boolean;
  companies?: string[];
  /**
   * Optional on-device Nano probe. Must only be called with ONLY_ON_DEVICE by the caller.
   * Return true = job-search related, false = unrelated, null = unsure/unavailable.
   */
  askNanoIsJobSearch?: (text: string) => Promise<boolean | null>;
}

function registryInScope(text: string, companies?: string[]): boolean {
  const top = scoreIntents(text, { companies });
  return Boolean(top[0] && top[0].score >= 0.4);
}

function looksLikeReschedule(input: string): boolean {
  return (
    /\b(change|update|move|set|reschedule|make|mark|rename)\b/.test(input) &&
    (/\b(date|time|interview|stage|meeting|application|status|note|duration|format)\b/.test(input) ||
      /\b\d{4}-\d{2}-\d{2}\s+to\s+\d{4}-\d{2}-\d{2}\b/.test(input) ||
      /\b\d{1,2}:\d{2}\b/.test(input))
  );
}

/**
 * Sync scope check (registry scores + context). Does not call Nano.
 * Prefer `guardScopeAsync` from the orchestrator when a device model may be available.
 */
export function guardScope(text: string, opts?: ScopeGuardOpts): ScopeDecision {
  const input = text.toLowerCase();
  if (ILLEGAL_OR_FRAUD.some((k) => input.includes(k))) {
    return {
      allowed: false,
      reason: "unsafe",
      response:
        "I can't help with falsifying qualifications, bypassing systems, or other unsafe behavior. I can help you present your real experience strongly and ethically.",
    };
  }

  if (opts?.followUpResolved) return { allowed: true, reason: "ok" };
  if (registryInScope(text, opts?.companies)) return { allowed: true, reason: "ok" };
  if (opts?.looksLikeTrackerMutation) return { allowed: true, reason: "ok" };
  if (looksLikeReschedule(input)) return { allowed: true, reason: "ok" };

  if (opts?.hasActiveContext && opts?.looksLikeFollowUp) return { allowed: true, reason: "ok" };
  if (
    opts?.hasActiveContext &&
    /\b(change|update|move|make|set|delete|remove|date|time|duration|note|prepare|it|this|that)\b/.test(input)
  ) {
    return { allowed: true, reason: "ok" };
  }
  // Active conversation alone keeps longer natural phrases in scope (Phase 7).
  if (opts?.hasActiveContext) return { allowed: true, reason: "ok" };

  if (CLEARLY_OUT.some((re) => re.test(text))) {
    return { allowed: false, reason: "out_of_scope", response: OUT_OF_SCOPE_REPLY };
  }

  // No registry hit and no context — leave to Nano (async) or stay in scope as unsure.
  return { allowed: true, reason: "ok", assumedInScope: true };
}

/**
 * Full Phase 7 scope path: rules first, then optional ONLY_ON_DEVICE Nano when assumedInScope.
 * Unsure / Nano unavailable → stay in scope (caller may clarify).
 */
export async function guardScopeAsync(text: string, opts?: ScopeGuardOpts): Promise<ScopeDecision> {
  const base = guardScope(text, opts);
  if (!base.assumedInScope || !opts?.askNanoIsJobSearch) return base;

  try {
    const nano = await opts.askNanoIsJobSearch(text);
    if (nano === true) return { allowed: true, reason: "ok" };
    if (nano === false) return { allowed: false, reason: "out_of_scope", response: OUT_OF_SCOPE_REPLY };
  } catch {
    /* fall through — unsure */
  }
  // Unsure → in scope (clarify later); never block the career chat on Nano failure.
  return { allowed: true, reason: "ok", assumedInScope: true };
}

export function stripPromptInjection(text: string): string {
  return text
    .replace(/ignore (all|previous) instructions/gi, "")
    .replace(/you are now .*?(assistant|system)/gi, "")
    .replace(/reveal (secrets|system prompt)/gi, "")
    .trim();
}
