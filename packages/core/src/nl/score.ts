import type { AgentId, RouteDecision } from "../agents/types.ts";
import { parsePeriod } from "../period.ts";
import { findCompanyMention, looksLikePastedLetter, reportsRejection } from "./guards.ts";
import { asksRejectionInsight, classifyRejectionIntent } from "./rejectionIntent.ts";
import { asksIndustryFit, INTENT_REGISTRY } from "./registry.ts";
import { allPhrasesInTokens, normalizeText, phraseInTokens, tokenize } from "./normalize.ts";
import type { IntentDef, SignalGroup } from "./types.ts";
import { isGraphRoute } from "./types.ts";

export interface RouteHints {
  companies?: string[];
}

export interface ScoredIntent {
  id: string;
  score: number;
  why: string[];
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function matchGroup(tokens: string[], g: SignalGroup): string | null {
  if (g.mode === "allOf") {
    return allPhrasesInTokens(tokens, g.terms, g.window) ? g.terms.join(" + ") : null;
  }
  for (const term of g.terms) {
    if (phraseInTokens(tokens, term)) return term;
  }
  return null;
}

function scoreIntent(def: IntentDef, tokens: string[], company: string | null): ScoredIntent {
  let sum = 0;
  const why: string[] = [];
  for (const g of def.positive) {
    const hit = matchGroup(tokens, g);
    if (hit) {
      sum += g.weight;
      why.push(`+${g.weight.toFixed(2)}:${hit}`);
    }
  }
  for (const g of def.negative) {
    const hit = matchGroup(tokens, g);
    if (hit) {
      sum -= g.weight;
      why.push(`-${g.weight.toFixed(2)}:${hit}`);
    }
  }
  if (def.needsCompany && company) {
    sum += 0.12;
    why.push("+0.12:company");
  } else if (def.needsCompany && def.slots?.includes("company") && !company) {
    sum -= 0.05;
  }
  if (!def.needsCompany && company && (def.id.startsWith("followUp.") || def.id.startsWith("tracker.") || def.id.startsWith("writer."))) {
    sum += 0.05;
    why.push("+0.05:company-hint");
  }
  return { id: def.id, score: clamp01(sum), why };
}

/** Top-3 registry scores for an utterance. */
export function scoreIntents(text: string, hints: RouteHints = {}): ScoredIntent[] {
  const tokens = tokenize(text);
  if (!tokens.length) return [];
  const company = findCompanyMention(text, hints.companies);
  return INTENT_REGISTRY.map((d) => scoreIntent(d, tokens, company))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 3);
}

const REJECTION_EMAIL =
  /\b(unfortunately|regret to inform|not (to )?(move|proceed) forward|other candidates|leider|absage|nicht weiter berücksichtigen|decided not to)\b/i;
const REPLY_REQUEST =
  /^(please\s+|can you\s+|help me\s+)*(write|draft|compose|reply|respond|answer)\b[^\n]{0,80}\b(this|these|recruiter|hr|question|message|e-?mail|mail)\b[^\n]{0,40}:/i;
const DRAFT_VERB = /\b(write|draft|compose|prepare|create|formulate|schreib|verfasse|whip up|put together)\b/i;
const EVAL_VERB = /\b(rate|score|evaluate|grade|review|critique|feedback on|polish|optimi[sz]e|how good is|is this (a )?good|check my|bewerte)\b/i;
const REPLY_NOUN = /\b(reply|answer|cover letter|motivation letter|anschreiben|e-?mail|message|response|letter)\b/i;
const PROGRESS =
  /\b(reply|answer|writing) (scores?|progress)\b|\bhow am i improving\b|\bmy scores? over time\b|\brecurring weakness|\bgetting better at writing\b|\bwrong in my letters?\b|\bkeep getting wrong in my (letters?|writing)\b|\bin my letters?\b/i;
const GREETING = /^(hi|hey|hello|hallo|servus|moin|good (morning|afternoon|evening)|thanks?|thank you|danke|cool|great|ok(ay)?|yo|danke dir)\b[\s!.?]*$/i;
const FOLLOW_UP = /\bfollow[\s-]?ups?\b|\bnachfass|\bstale\b|haven'?t heard|have not heard|heard back|nobody replied|no (response|reply|answer) (from|yet)|\bghost(ed|ing)\b|\bchas(e|ing)\b|\bnudge\b|\bcheck in with\b|\bnachhaken\b/i;
const NUDGE_EMAIL_DRAFT = /\bnudge email|quick nudge|follow-up mail|follow up email|chase email|nachfass-?mail|erinnerungsmail\b/i;

function decide(
  agent: AgentId,
  intent: string,
  confidence: number,
  reason: string,
  args: Record<string, unknown> = {},
  followUps?: RouteDecision["followUps"],
): RouteDecision {
  return { agent, intent, args, confidence, source: "rules", reason, followUps };
}

function writerIntent(t: string): string {
  if (/\b(cover letter|motivation letter|anschreiben)\b/i.test(t)) return "cover_letter";
  if (NUDGE_EMAIL_DRAFT.test(t) || FOLLOW_UP.test(t)) return "follow_up_email";
  if (/\b(application (form )?question|answer to|why do you want|form answer|formularfrage|tell us about a challenge)\b/i.test(t)) {
    return "application_answer";
  }
  return "recruiter_reply";
}

/**
 * Hard guarantees that must not be lost to soft scoring:
 * pasted emails, status rejection reports, draft/evaluate of pasted text.
 */
export function hardRoute(text: string, hints: RouteHints = {}): RouteDecision | null {
  const t = text.trim();
  const company = findCompanyMention(t, hints.companies);
  const withCompany = company ? { company } : {};
  if (!t) return decide("manager", "general", 0.2, "empty");
  if (GREETING.test(t)) return decide("manager", "general", 0.9, "greeting/thanks");
  // Phase 5: "help" alone is a capability ask (not a clarifying question).
  if (/^(help|hilfe)[.!?]*$/i.test(t)) return decide("manager", "general", 0.9, "help");

  const firstLine = t.split("\n")[0];
  if (REPLY_REQUEST.test(firstLine) && !EVAL_VERB.test(firstLine)) {
    return decide(
      "writer",
      FOLLOW_UP.test(firstLine) ? "follow_up_email" : /\bquestion\b/i.test(firstLine) ? "application_answer" : "recruiter_reply",
      0.85,
      "draft a reply to pasted text",
      withCompany,
    );
  }
  if (EVAL_VERB.test(firstLine) && REPLY_NOUN.test(firstLine) && !/\b(cv|resume|lebenslauf)\b/i.test(firstLine)) {
    return decide("optimizer", "evaluate", 0.85, "evaluate pasted text", withCompany);
  }
  if (looksLikePastedLetter(t)) {
    const rejection = REJECTION_EMAIL.test(t);
    return decide(
      "tracker",
      "legacy",
      0.85,
      rejection ? "pasted rejection email → update tracker, then Interview Coach logs the reason" : "pasted recruiting email",
      withCompany,
      rejection ? [{ to: "interviewCoach", intent: "analyze_notes", args: { text: t, kind: "rejection", ...withCompany } }] : undefined,
    );
  }
  // Phase 7: long paste with "learner" + evaluate → Optimizer (never Learning Coach).
  if (t.length >= 160 && /\blearner\b/i.test(t) && EVAL_VERB.test(t) && REPLY_NOUN.test(t)) {
    return decide("optimizer", "evaluate", 0.85, "evaluate pasted text (learner is not Learning Coach)", withCompany);
  }
  if (PROGRESS.test(t)) return decide("optimizer", "progress", 0.85, "asks for score progress");
  if (/\b(does this|sound) (email|letter|reply|mail).{0,20}(ok|okay|good|alright)\b|\b(email|letter|reply) sound (ok|okay)\b/i.test(t)) {
    return decide("optimizer", "evaluate", 0.85, "evaluate a reply", withCompany);
  }
  if (EVAL_VERB.test(t) && REPLY_NOUN.test(t) && !/\b(cv|resume|lebenslauf)\b/i.test(t)) {
    return decide("optimizer", "evaluate", 0.85, "evaluate a reply", withCompany);
  }
  if (reportsRejection(t) && !asksRejectionInsight(t)) {
    return decide("tracker", "legacy", 0.92, "user reports a rejection → update My applications", withCompany);
  }
  // Drafting the nudge/follow-up email text → Writer. Timing questions stay Follow-up (+ optional Writer handoff).
  if (DRAFT_VERB.test(t) && NUDGE_EMAIL_DRAFT.test(t)) {
    return decide("writer", "follow_up_email", 0.9, "draft nudge / follow-up email", withCompany);
  }
  if (FOLLOW_UP.test(t) && DRAFT_VERB.test(t)) {
    return decide("followUp", company ? "plan_for_company" : "stale", 0.85, "follow-up timing, then Writer drafts", withCompany, [
      { to: "writer", intent: "follow_up_email", args: withCompany },
    ]);
  }
  // Learning tips / skills asks — never cloud; period when named.
  if (
    /\b(what should i learn(?: next)?|tips for|skills would help|welche skills fehlen|was soll ich.{0,40}lernen)\b/i.test(t) &&
    !/\bfrom my rejection/i.test(t) &&
    !/\bbased on my rejection/i.test(t)
  ) {
    const period = parsePeriod(t);
    return decide("learningCoach", "recommend", 0.92, "learning tips from local gaps", {
      ...withCompany,
      ...(period ? { period } : {}),
    });
  }
  return null;
}

function decisionFromIntent(def: IntentDef, scored: ScoredIntent, company: string | null, text: string): RouteDecision {
  const withCompany = company ? { company } : {};
  const reason = `${def.id} · ${scored.why.slice(0, 4).join(", ") || "signals"}`;
  if (isGraphRoute(def.route)) {
    return decide("manager", "general", Math.max(scored.score, 0.55), reason, { ...withCompany, graphKind: def.route.graph });
  }
  const { agent, intent } = def.route;
  if (agent === "writer" && DRAFT_VERB.test(text)) {
    return decide("writer", writerIntent(text), Math.max(scored.score, 0.85), reason, withCompany);
  }
  if (agent === "followUp") {
    return decide("followUp", company ? "plan_for_company" : intent, Math.max(scored.score, 0.85), reason, withCompany);
  }
  if (agent === "interviewCoach" && intent === "analyze_notes") {
    return decide(agent, intent, Math.max(scored.score, 0.8), reason, { ...withCompany, text });
  }
  if (agent === "learningCoach" && intent === "search_online") {
    const gapMatch = text.match(
      /(?:search online for|find courses? for|online (?:courses?|resources?) for)\s+(.+?)(?:\?|$)/i,
    );
    const gap = gapMatch?.[1]?.trim().replace(/[.?]$/, "") || "";
    return decide(agent, intent, Math.max(scored.score, 0.9), reason, {
      ...withCompany,
      ...(gap ? { gap } : {}),
    });
  }
  return decide(agent, intent, Math.max(scored.score, 0.4), reason, withCompany);
}

function preferSpecific(a: ScoredIntent, b: ScoredIntent, text: string): ScoredIntent {
  const t = normalizeText(text);
  const pick = (id: string) => (a.id === id ? a : b.id === id ? b : null);
  if (/\bsearch online for\b|\bfind courses? for\b|\bonline (?:courses?|resources?) for\b/.test(t)) {
    return pick("learningCoach.search_online") ?? (a.score >= b.score ? a : b);
  }
  // Long first-person notes beat prep even when "second round" appears in the paste.
  if (/\bi (blanked|rambled|froze|struggled)\b|\bwent badly\b|\bnext time i\b/.test(t) && t.length > 80) {
    return pick("interviewCoach.analyze_notes") ?? (a.score >= b.score ? a : b);
  }
  if (/\b(which|what) sector\b|\bsector has rejected\b|\brejections? by (industry|sector)\b|\brejection rates?\b|\bversus\b/.test(t)) {
    return pick("graph.rejections_by_industry") ?? (a.score >= b.score ? a : b);
  }
  if (/\bunsuccessful applications\b|\bkeeps? repeating\b/.test(t)) {
    return pick("graph.rejection_review") ?? (a.score >= b.score ? a : b);
  }
  if (/\bskill gap\b|\bholding back my search\b/.test(t)) {
    return pick("graph.what_to_learn_next") ?? (a.score >= b.score ? a : b);
  }
  if (/\bfull history\b|\bconversations with\b/.test(t)) {
    return pick("graph.everything_for_company") ?? (a.score >= b.score ? a : b);
  }
  if (/\btasks for today\b|\bjob-search tasks\b|\bjob search tasks\b|\bmost useful\b/.test(t)) {
    return pick("manager.daily_plan") ?? (a.score >= b.score ? a : b);
  }
  if (/\bimprove (in )?my cover letters?\b|\bwhat should i improve in my (cover )?letters?\b/.test(t)) {
    return pick("optimizer.progress") ?? pick("optimizer.evaluate") ?? (a.score >= b.score ? a : b);
  }
  if (
    /\b(help me prep|prep me|help me practice|practice for|onsite|vorstellungsgespräch|vorbereiten)\b/.test(t) &&
    t.length < 160
  ) {
    return pick("interviewCoach.prep") ?? (a.score >= b.score ? a : b);
  }
  if (/\bfit(s)? my (profile|background)\b|\bbest matches\b|\btop matches\b/.test(t) && !/\bopenings\b/.test(t)) {
    return pick("jobScout.top_matches") ?? (a.score >= b.score ? a : b);
  }
  if (
    /\b(openings|find me|anything remote|offene stellen|climate tech|look for|jobs in|roles at|entry-level|part-time)\b/.test(
      t,
    ) &&
    !/\bcv\b|\brejection\b|\bfit(s)? my\b/.test(t)
  ) {
    return pick("jobScout.legacy") ?? pick("jobScout.top_matches") ?? (a.score >= b.score ? a : b);
  }
  if (
    /\btweak on my cv\b|\bwhat to tweak\b.*\bcv\b|\bcv for this role\b|\bcv for that role\b|\bemphasize on my cv\b|\bon my cv for\b/.test(
      t,
    )
  ) {
    return pick("jobScout.cv_tips") ?? (a.score >= b.score ? a : b);
  }
  if (
    /\bin progress\b|\bstill have\b.*\bapplications\b|\bshow me the applications\b|\bwaiting on a response\b/.test(t)
  ) {
    return pick("tracker.list_status") ?? (a.score >= b.score ? a : b);
  }
  if (/\bsounds stiff\b|\bmore like me\b/.test(t)) {
    return pick("optimizer.evaluate") ?? (a.score >= b.score ? a : b);
  }
  if (/\bcome across\b|\blast interview\b/.test(t) && !/\bprep\b/.test(t)) {
    return pick("interviewCoach.patterns") ?? (a.score >= b.score ? a : b);
  }
  if (/\blearn next|was soll ich .* lernen|als nächstes lernen\b/.test(t) && !/\brejection|absage\b/.test(t)) {
    // Prefer Learning Coach for the classic phrase; graph kind is accepted as an alternate in eval.
    return (
      pick("learningCoach.recommend") ??
      pick("graph.what_to_learn_next") ??
      (a.score >= b.score ? a : b)
    );
  }
  if (/\brepost\b|\bduplicate\b|\bseen this job\b/.test(t)) {
    return pick("tracker.check_duplicate") ?? pick("graph.already_applied") ?? (a.score >= b.score ? a : b);
  }
  if (
    /\balready applied|did i already apply|have i applied|looks familiar|sent an application already|have i sent\b/.test(t) &&
    !/\bmostly\b|\bthe most\b|\bapplied there\b|\beverything i applied\b/.test(t)
  ) {
    return pick("graph.already_applied") ?? pick("tracker.check_duplicate") ?? (a.score >= b.score ? a : b);
  }
  if (/\bgood jobs\b|\bjobs for me\b|\bpassen am besten\b|\bpositions suit\b|\broles match\b/.test(t)) {
    return pick("jobScout.top_matches") ?? (a.score >= b.score ? a : b);
  }
  if (/\b(get ready|help me get ready|questions will|what will they ask|prep me|second round)\b/.test(t) && t.length < 160) {
    return pick("interviewCoach.prep") ?? (a.score >= b.score ? a : b);
  }
  if (/\bin my interviews?\b|how did i do\b/.test(t) && !/\brejection|absage\b/.test(t)) {
    return pick("interviewCoach.patterns") ?? (a.score >= b.score ? a : b);
  }
  if (/\bin my letters?\b|wrong in my letters?\b|in my cover letters?\b/.test(t)) {
    return pick("optimizer.progress") ?? (a.score >= b.score ? a : b);
  }
  if (NUDGE_EMAIL_DRAFT.test(t) && DRAFT_VERB.test(t)) {
    return pick("writer.follow_up_email") ?? (a.score >= b.score ? a : b);
  }
  if (
    (/\bread or watch|system design\b|\bpractical resource\b|\brecommend a\b.{0,24}\bresource\b|\bcase interviews\b/.test(t) &&
      !/\bhelp me practice for\b|\bonsite\b/.test(t)) &&
    !/\bi (blanked|rambled|froze|struggled)\b/.test(t)
  ) {
    return pick("learningCoach.recommend") ?? (a.score >= b.score ? a : b);
  }
  if (/\bdid i hear back|hear back from anyone\b/.test(t)) {
    return pick("tracker.list_status") ?? (a.score >= b.score ? a : b);
  }
  if (/\bsubmitted an application\b|\bpassed on me\b/.test(t)) {
    return pick("tracker.status_update") ?? (a.score >= b.score ? a : b);
  }
  return a.score >= b.score ? a : b;
}

/**
 * Public rule router body: hard guarantees first, then registry scorer.
 * Company names alone never force Tracker (catch-all removed).
 */
export function routeByScoredRules(text: string, hints: RouteHints = {}): RouteDecision {
  const hard = hardRoute(text, hints);
  if (hard) return hard;
  if (asksIndustryFit(text)) {
    return decide("manager", "general", 0.95, "compare industries by fit", { graphKind: "whereToFocus" });
  }

  const t = text.trim();
  const company = findCompanyMention(t, hints.companies);
  const withCompany = company ? { company } : {};
  const top = scoreIntents(t, hints);
  const best = top[0];
  const second = top[1];

  const rej = classifyRejectionIntent(t, hints);
  if (rej.kind === "industry") {
    return decide("manager", "general", Math.max(rej.confidence, 0.9), "rejections by industry", {
      ...withCompany,
      graphKind: "rejectionsByIndustry",
    });
  }
  if (rej.kind === "from_company") {
    return decide("interviewCoach", "from_application", Math.max(rej.confidence, 0.85), "rejection coaching for one company", {
      ...withCompany,
      ...(rej.company ? { company: rej.company } : company ? { company } : {}),
    });
  }
  if (rej.kind === "review" || asksRejectionInsight(t, hints)) {
    const period = parsePeriod(t);
    return decide("manager", "general", Math.max(rej.confidence || 0.92, 0.92), "rejection insights from your applications", {
      ...withCompany,
      graphKind: "whatWentWrong",
      ...(period ? { period } : {}),
      ...( /\blearn from my rejection/i.test(t) ? { suggestLearnNext: true } : {}),
    });
  }
  // maybe: Manager clarify (Review / CV / else) — do not force whatWentWrong.
  if (rej.kind === "maybe") {
    return decide("manager", "general", rej.confidence, "maybe rejection review · clarify");
  }

  if (best && best.score >= 0.35) {
    const rival = second ?? top.find((s) => s.id !== best.id);
    const chosen = rival ? preferSpecific(best, rival, t) : best;
    const def = INTENT_REGISTRY.find((i) => i.id === chosen.id);
    if (def) {
      if (
        def.id === "interviewCoach.patterns" &&
        t.length > 140 &&
        /\bi (struggled|blanked|rambled|froze|stumbled|felt|nailed|forgot)\b/i.test(t)
      ) {
        return decide("interviewCoach", "analyze_notes", 0.85, "pasted interview notes", { ...withCompany, text: t });
      }
      return decisionFromIntent(def, chosen, company, t);
    }
  }

  if (t.length > 140 && /\bi (struggled|blanked|rambled|froze|stumbled|hesitated|felt|was nervous|nailed|forgot|couldn'?t answer)\b/i.test(t)) {
    return decide("interviewCoach", "analyze_notes", 0.8, "pasted interview notes", { ...withCompany, text: t });
  }

  if (DRAFT_VERB.test(t) && (REPLY_NOUN.test(t) || /\bsomething to send\b|\bput together\b/i.test(t))) {
    return decide("writer", writerIntent(t), 0.85, "draft text", withCompany);
  }
  if (FOLLOW_UP.test(t)) {
    return decide("followUp", company ? "plan_for_company" : "stale", 0.85, "stale applications / follow-up timing", withCompany);
  }

  // "help" alone counts as asking for capabilities (Phase 5).
  if (/^(help|hilfe)[.!?]*$/i.test(t) || /\b(what can you do|help me|how do you work|who are you|was kannst du)\b/i.test(t)) {
    return decide("manager", "general", 0.9, "help");
  }

  return decide("manager", "general", 0.35, top[0] ? `low score · ${top[0].id}` : "no specialist keyword");
}
