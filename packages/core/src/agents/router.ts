import { normalizeCompany } from "./ids.ts";
import { AGENT_META, SPECIALIST_IDS, type AgentId, type RouteDecision, type SpecialistId } from "./types.ts";

export interface RouteHints {
  /** Company names from My applications, for extracting "follow up with Siemens". */
  companies?: string[];
}

/** Longest known company named in the text (normalised substring match). */
export function findCompanyMention(text: string, companies: string[] = []): string | null {
  const t = ` ${normalizeCompany(text)} `;
  let best: string | null = null;
  for (const name of companies) {
    const n = normalizeCompany(name);
    if (n.length < 2) continue;
    if (t.includes(` ${n} `) && (!best || n.length > normalizeCompany(best).length)) best = name;
  }
  return best;
}

const RE = {
  greeting: /^(hi|hey|hello|hallo|servus|moin|good (morning|afternoon|evening)|thanks?|thank you|danke|cool|great|ok(ay)?)\b[\s!.?]*$/i,
  help: /\b(what can you do|help me|how do you work|who are you|was kannst du)\b/i,
  followUp: /\bfollow[\s-]?ups?\b|\bnachfass|\bstale\b|haven'?t heard|no (response|reply|answer) (from|yet)|\bghost(ed|ing)\b|\bchase\b|\bnudge\b|\bcheck in with\b/i,
  /** User telling us they were rejected — status update, never Follow-up timing. */
  reportsRejection:
    /\bi(?:'ve|’ve|ve| have)?\s+been\s+rejected\b|\b(got|was)\s+rejected\b|\brejected\s+me\b|\brejected\s+(by|from)\b|\brejection\s+from\b/i,
  /** Analysis questions about rejections (graph / patterns) — never a Tracker status update. */
  rejectionInsightAsk:
    /\bwhat should i improve\b.*\breject|\bimprove\b.*\b(based on|from) (my )?reject|\bbased on my rejection|\b(from which|which) industr\w*.*\breject|\breject\w*.*\bindustr|\bindustr\w*.*\breject|\bwhat (went wrong|to improve).*\breject|\brejection patterns?\b|\bpatterns? in my rejection/i,
  draftVerb: /\b(write|draft|compose|prepare|create|formulate|schreib|verfasse)\b/i,
  evalVerb: /\b(rate|score|evaluate|grade|review|critique|feedback on|improve|polish|optimi[sz]e|how good is|is this (a )?good|check my)\b/i,
  replyNoun: /\b(reply|answer|cover letter|motivation letter|anschreiben|e-?mail|message|response|letter)\b/i,
  progress: /\b(reply|answer|writing) (scores?|progress)\b|\bhow am i improving\b|\bmy scores? over time\b|\brecurring weakness/i,
  learn: /\b(learn|learning|courses?|tutorials?|study|upskill|resources?|what should i (learn|study|practi[cs]e)|improve my skills|close (my|the) gaps?|weiterbild)/i,
  whereToFocus: /\bwhere should i focus\b|\bwhere to focus\b|\bwhich (industry|role|sector)s?\b.*\b(focus|priorit|better)\b|\bdepriorit/i,
  interviewNotes: /\binterview notes?\b|\bnotes from (my|the) interview\b|\banaly[sz]e\b.*\b(interview|rejection|notes|feedback)\b|\brejection (patterns?|reasons?)\b|why (do|did|am) i (keep )?(get(ting)?|being) rejected|\bwhat went (wrong|well)\b|\binterview feedback\b|\bpatterns? in my (interviews|rejections)\b|\blearn from (this |my )?rejection\b|\bwhy was i rejected\b|\brejection coach\b/i,
  notesNarrative: /\bi (struggled|blanked|rambled|froze|stumbled|hesitated|felt|was nervous|nailed|forgot|couldn'?t answer|didn'?t know)\b|\bwent (really )?(well|badly|great)\b|\bshould have (said|mentioned|prepared)\b|\bnext time i\b/i,
  interviewPrep: /\b(prep|prepare|brief)\b.*\binterview\b|\binterview prep\b/i,
  topMatches: /\btop matches\b|\bbest (jobs|matches|fits?|positions|roles)\b|\bwhich (jobs|positions|roles) (fit|suit|match)\b|\brecommend (me )?(some )?(jobs|positions|roles)\b|\bwhat should i apply\b|\bcv tips?\b|\bimprove my (cv|resume)\b|\bstrengthen my (cv|resume)\b|\bcv weak(ness(es)?)?\b|\bwhere is my (cv|resume) weak\b/i,
  scoutLegacy: /\b(open|new) positions\b|\bcompare (the )?(fit|jobs|top)\b|\bfit compar|\bfilters?\b|\bonly remote\b|\bsalary floor\b|\bresearch\b/i,
  archive: /\b(un-?archive|restore)\b|\barchiv(e|ed|ing)?\b/i,
  cvVersion: /\b(cv|resume) version\b|\b(cv|resume)\s+v\d|\b(sent|used|submitted) (my )?(cv|resume) (v?\d|["“'])/i,
  document: /\b(add|attach|attached|record|log)\b.*\b(document|file|pdf|portfolio|certificate|reference letter|cover letter)\b/i,
  duplicate: /\bduplicates?\b|\brepost(ed)?\b|\balready applied\b|\bdid i (already )?apply\b|\bapplied (there|before)\b/i,
  tracker: /\b(applied|application|applications|status|statuses|interview|interviews|offer|offers|rejected|rejection|withdr[ae]w|tracker|bewerbung)\b/i,
  rejectionEmail: /\b(unfortunately|regret to inform|not (to )?(move|proceed) forward|other candidates|leider|absage|nicht weiter berücksichtigen|decided not to)\b/i,
  pastedLetter: /^(dear|hi|hello|hallo|sehr geehrte|liebe[rs]?)\b[^\n]{0,80}[,\n]/i,
  /** "Reply to this recruiter:", "Help me answer this question:" followed by pasted text. */
  replyRequest: /^(please\s+|can you\s+|help me\s+)*(write|draft|compose|reply|respond|answer)\b[^\n]{0,80}\b(this|these|recruiter|hr|question|message|e-?mail|mail)\b[^\n]{0,40}:/i,
};

function decide(agent: AgentId, intent: string, confidence: number, reason: string, args: Record<string, unknown> = {}, followUps?: RouteDecision["followUps"]): RouteDecision {
  return { agent, intent, args, confidence, source: "rules", reason, followUps };
}

function writerIntent(t: string): string {
  if (/\b(cover letter|motivation letter|anschreiben)\b/i.test(t)) return "cover_letter";
  if (RE.followUp.test(t)) return "follow_up_email";
  if (/\b(application (form )?question|answer to|why do you want|form answer)\b/i.test(t)) return "application_answer";
  return "recruiter_reply";
}

/** Long pasted recruiter mail (rather than a request about one). */
export function looksLikePastedLetter(text: string): boolean {
  const t = text.trim();
  return t.length > 160 && (RE.pastedLetter.test(t) || /\n\s*(best|kind) regards|mit freundlichen grüßen|viele grüße/i.test(t));
}

/** Analysis / insight questions about rejections (not “I was rejected by X”). */
export function asksRejectionInsight(text: string): boolean {
  return RE.rejectionInsightAsk.test(text.trim());
}

/** Short status report: the user was rejected (not a pasted HR letter, not pattern analysis). */
export function reportsRejection(text: string): boolean {
  const t = text.trim();
  if (asksRejectionInsight(t)) return false;
  return RE.reportsRejection.test(t);
}

/**
 * Deterministic intent classifier. Used when Gemini Nano is unavailable, fails, or is unsure.
 * Order matters: more specific intents first.
 */
export function routeByRules(text: string, hints: RouteHints = {}): RouteDecision {
  const t = text.trim();
  const company = findCompanyMention(t, hints.companies);
  const withCompany = company ? { company } : {};

  if (!t) return decide("manager", "general", 0.2, "empty");
  if (RE.greeting.test(t)) return decide("manager", "general", 0.9, "greeting/thanks");

  const firstLine = t.split("\n")[0];
  if (RE.replyRequest.test(firstLine) && !RE.evalVerb.test(firstLine)) {
    return decide("writer", RE.followUp.test(firstLine) ? "follow_up_email" : /\bquestion\b/i.test(firstLine) ? "application_answer" : "recruiter_reply", 0.85, "draft a reply to pasted text", withCompany);
  }

  if (RE.evalVerb.test(firstLine) && RE.replyNoun.test(firstLine) && !/\b(cv|resume)\b/i.test(firstLine)) {
    return decide("optimizer", "evaluate", 0.85, "evaluate pasted text", withCompany);
  }

  if (looksLikePastedLetter(t)) {
    const rejection = RE.rejectionEmail.test(t);
    return decide(
      "tracker",
      "legacy",
      0.85,
      rejection ? "pasted rejection email → update tracker, then Interview Coach logs the reason" : "pasted recruiting email",
      withCompany,
      rejection ? [{ to: "interviewCoach", intent: "analyze_notes", args: { text: t, kind: "rejection", ...withCompany } }] : undefined,
    );
  }

  if (RE.progress.test(t)) return decide("optimizer", "progress", 0.85, "asks for score progress");
  if (RE.evalVerb.test(t) && RE.replyNoun.test(t) && !/\b(cv|resume)\b/i.test(t)) return decide("optimizer", "evaluate", 0.85, "evaluate a reply", withCompany);

  // Graph-backed insight questions before Tracker / Interview Coach “open one app”.
  if (asksRejectionInsight(t)) {
    return decide("manager", "general", 0.92, "rejection insights from local graph");
  }

  // Before Follow-up: "I've been rejected from Siemens" is a status report, not "when to chase".
  if (reportsRejection(t) && !RE.interviewNotes.test(t)) {
    return decide("tracker", "legacy", 0.92, "user reports a rejection → update My applications", withCompany);
  }

  if (RE.followUp.test(t)) {
    const draft = RE.draftVerb.test(t);
    return decide(
      "followUp",
      company ? "plan_for_company" : "stale",
      0.85,
      draft ? "follow-up timing, then Writer drafts" : "stale applications / follow-up timing",
      withCompany,
      draft ? [{ to: "writer", intent: "follow_up_email", args: withCompany }] : undefined,
    );
  }

  if (RE.draftVerb.test(t) && RE.replyNoun.test(t)) return decide("writer", writerIntent(t), 0.85, "draft text", withCompany);
  if (/\blearn from (this |my )?rejection\b|\bwhy was i rejected\b|\brejection coach\b/i.test(t) || (RE.interviewNotes.test(t) && withCompany.company)) {
    return decide("interviewCoach", "from_application", 0.85, "rejection coaching from My applications", withCompany);
  }
  if (RE.interviewNotes.test(t)) return decide("interviewCoach", t.length > 140 ? "analyze_notes" : "patterns", 0.85, "interview notes / rejection patterns", { ...withCompany, ...(t.length > 140 ? { text: t } : {}) });
  if (t.length > 140 && RE.notesNarrative.test(t)) return decide("interviewCoach", "analyze_notes", 0.8, "pasted interview notes", { ...withCompany, text: t });
  if (RE.interviewPrep.test(t)) return decide("interviewCoach", "legacy", 0.8, "interview prep");
  if (RE.whereToFocus.test(t)) return decide("manager", "general", 0.85, "stage reach / where to focus (graph)");
  if (RE.learn.test(t)) return decide("learningCoach", "recommend", 0.8, "learning resources");
  if (RE.topMatches.test(t)) {
    return company
      ? decide("jobScout", "cv_tips", 0.85, "CV tips for one company's job", withCompany)
      : decide("jobScout", "top_matches", 0.85, "best-matching jobs / CV tips");
  }
  if (RE.scoutLegacy.test(t)) return decide("jobScout", "legacy", 0.75, "open positions / fit / filters / research");

  if (RE.archive.test(t)) {
    const intent = /\b(un-?archive|restore)\b/i.test(t) ? "unarchive" : /\b(which|list|show|what)\b/i.test(t) ? "list_archived" : "archive";
    return decide("tracker", intent, 0.85, "archive in My applications", withCompany);
  }
  if (RE.cvVersion.test(t)) return decide("tracker", "set_cv_version", 0.8, "record CV version", withCompany);
  if (RE.document.test(t)) return decide("tracker", "add_document", 0.8, "record a document", withCompany);
  if (RE.duplicate.test(t)) return decide("tracker", "check_duplicate", 0.8, "duplicate / repost check", withCompany);
  if (RE.tracker.test(t) || company) return decide("tracker", "legacy", 0.7, "applications / statuses / interviews", withCompany);

  if (RE.help.test(t)) return decide("manager", "general", 0.8, "help");
  return decide("manager", "general", 0.35, "no specialist keyword");
}

/* ---------- LLM classification (Gemini Nano, on-device) ---------- */

const ROUTABLE: AgentId[] = ["manager", ...SPECIALIST_IDS];

export const ROUTER_SCHEMA = {
  type: "object",
  properties: {
    agent: { type: "string", enum: ROUTABLE },
    intent: { type: "string" },
    confidence: { type: "number" },
    company: { type: "string" },
  },
  required: ["agent", "intent", "confidence", "company"],
} as const;

export function routerPrompt(text: string, companies: string[] = []): string {
  const lines = ROUTABLE.map((id) => `- ${id}: ${AGENT_META[id].description} Intents: ${AGENT_META[id].intents.join(", ")}.`);
  return [
    "You route a job seeker's message to exactly one agent of the Soarli job-search assistant.",
    "Agents:",
    ...lines,
    companies.length ? `Companies in the user's applications: ${companies.slice(0, 30).join(", ")}.` : "",
    "Rules: Pasted recruiting emails and anything about statuses, interviews dates or the tracker go to tracker (intent legacy unless archive/cv version/document/duplicate).",
    'Status reports like "I\'ve been rejected from X", "X rejected me", "I got rejected by X" go to tracker (legacy) — never followUp.',
    "followUp is only for chasing stale applications (haven't heard back / when to nudge), not for reporting a rejection.",
    'Use intent "legacy" for jobScout open positions/fit comparison/filters/company research and interviewCoach interview prep.',
    "company = a company named in the message, or empty string. confidence between 0 and 1.",
    "Return JSON only.",
    "",
    `Message: """${text.slice(0, 1500)}"""`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Validate a model answer; null when it isn't usable (unknown agent or intent, or low confidence). */
export function coerceRoute(data: unknown, minConfidence = 0.6): RouteDecision | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { agent?: unknown; intent?: unknown; confidence?: unknown; company?: unknown };
  const agent = typeof d.agent === "string" && (ROUTABLE as string[]).includes(d.agent) ? (d.agent as AgentId) : null;
  if (!agent) return null;
  const intents = AGENT_META[agent].intents;
  const intent = typeof d.intent === "string" && intents.includes(d.intent) ? d.intent : intents[0];
  const confidence = typeof d.confidence === "number" && Number.isFinite(d.confidence) ? Math.max(0, Math.min(1, d.confidence)) : 0;
  if (confidence < minConfidence) return null;
  const company = typeof d.company === "string" && d.company.trim() ? { company: d.company.trim().slice(0, 120) } : {};
  return { agent, intent, args: company, confidence, source: "llm", reason: "Gemini Nano intent classification" };
}

export function isSpecialist(id: AgentId): id is SpecialistId {
  return id !== "manager";
}
