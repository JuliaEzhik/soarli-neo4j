/**
 * Single source of truth for Soarli chat intents (Phase 1+).
 * Scorer, Nano prompt, clarify chips, and eval examples all derive from this list.
 * Examples here must NEVER appear in packages/core/src/nl/corpus.ts (eval honesty).
 */
import type { IntentDef, SignalGroup } from "./types.ts";

const pos = (terms: string[], weight: number, mode: SignalGroup["mode"] = "anyOf", window?: number): SignalGroup => ({
  terms,
  weight,
  mode,
  ...(window !== undefined ? { window } : {}),
});
const neg = (terms: string[], weight: number, mode: SignalGroup["mode"] = "anyOf"): SignalGroup =>
  pos(terms, weight, mode);

/**
 * Comparative / outcome goals for industry or position advice
 * ("works better", "more interviews", "bessere Chancen", …).
 */
export const ADVICE_GOAL =
  /\b(?:works?|is|are|do|does|perform(?:s)?)\s+better\b|\bbetter\s+for\s+me\b|\bbest\s+for\s+me\b|\bmore\s+(?:interviews?|offers?)\b|\bwhere\s+(?:do|am)\s+i\s+(?:do|get|have|doing)\b|\b(?:funktioniert(?:\s+\S+){0,3}\s+besser|bessere\s+chancen|erfolgreicher?\b)/iu;

const REJECTION_GOAL =
  /\b(?:reject\w*|turned[\s-]?down|absage\w*|abgelehnt)\b/i;

/** Compare sectors themselves, not open vacancies within one sector. */
export function asksIndustryFit(text: string): boolean {
  if (REJECTION_GOAL.test(text)) return false;
  return /\b(industr(?:y|ies)|sectors?|fields?|branche(?:n)?)\b/i.test(text) &&
    !/\b(jobs?|vacanc(?:y|ies)|openings?|listings?|cover letter|draft|courses?)\b/i.test(text) &&
    (/\b(best|strongest|closest|better|good)\b/i.test(text) &&
      /\b(match(?:es)?|fits?|suited|suits?|aligned)\b/i.test(text) ||
      /\b(which|what)\s+(industr(?:y|ies)|sectors?|fields?|branche(?:n)?)\s+(suits?|fits?|matches?)\s+(me|my)\b/i.test(text) ||
      ADVICE_GOAL.test(text));
}

/**
 * Industry-only targeting (not industry+role combinations).
 * "which industries and roles…" stays on the combination answer.
 */
export function asksIndustryFocus(text: string): boolean {
  if (REJECTION_GOAL.test(text)) return false;
  if (/\b(roles?|positions?|job titles?|stellen|positionen|rollen)\b/i.test(text) &&
      /\b(industr(?:y|ies)|sectors?|fields?|branche(?:n)?)\b/i.test(text)) {
    return false;
  }
  const industry = /\b(industr(?:y|ies)|sectors?|fields?|branche(?:n)?)\b/i.test(text);
  const aim =
    /\b(focus|focused|focusing|target|best|fit|fits|suits?|prioriti\w*|konzentrier\w*|passt)\b/i.test(text) ||
    ADVICE_GOAL.test(text);
  return industry && aim;
}

/**
 * Advise one position/role (not a plural list behind the last answer).
 * Bare singular "which position?" / "und welche Stelle?" count; plural lists do not.
 */
export function asksPositionAdvice(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/\b(cv|resume|cover letter|learn|course|follow[- ]?up|reject\w*|absage)\b/i.test(t)) return false;
  if (
    /^(?:(?:and|so|und)\s+)?(?:in\s+|auf\s+)?(?:which|what|welche[nrm]?)\s+(?:job\s+title|position|role|stelle|rolle)\??$/i.test(
      t,
    )
  ) {
    return true;
  }
  const dim = /\b(positions?|roles?|job titles?|stelle|stellen|rolle|rollen)\b/i.test(t);
  const ask = /\b(which|what|where|should|welche[nrm]?|sollte|soll)\b/i.test(t);
  return dim && ask && ADVICE_GOAL.test(t);
}

/** Learning Coach asks — never explain-last / rejection replay. */
export function isLearningAsk(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/\blearn(?:ing)? from (?:my )?rejections\b/i.test(t)) return false;
  if (/\bimprove (?:based on my rejections|my (?:cv|resume|cover))\b/i.test(t)) return false;
  if (/\bcover letter\b/i.test(t)) return false;
  return (
    /\b(learn|study|courses?|resources?|tips?)\b/i.test(t) ||
    /\bskills?\s+i'?m\s+missing\b/i.test(t) ||
    /\bwhat should i practise\b/i.test(t) ||
    /\bto fit (?:for )?(?:this|these|that) (?:positions?|roles?)\b/i.test(t) ||
    /\bto get (?:this|these) jobs?\b/i.test(t) ||
    /\b(lernen|kurse|üben)\b/i.test(t) ||
    /\bwas fehlt mir für diese stelle\b/i.test(t) ||
    /\bwas soll ich(?: als nächstes)? lernen\b/i.test(t)
  );
}

/** Search targeting rather than an industry rejection count or a CV edit. */
export function asksSearchFocus(text: string): boolean {
  if (asksIndustryFit(text) || asksIndustryFocus(text)) return true;
  if (/\b(cv|resume|cover letter|courses?|skills?|prep)\b/i.test(text)) return false;
  if (isLearningAsk(text)) return false;
  if (/\bwhere (?:should i|to) focus\b|\bgetting traction\b|\bdeprioriti[sz]/i.test(text)) return true;
  if (/\bworth more of my time\b/i.test(text)) return true;
  const dim = /\b(industr(?:y|ies)|sectors?|roles?|positions?|job titles?|fields?)\b/i.test(text);
  // Match focus/focused/focusing and casual "more focused on" / "focused more".
  const aim =
    /\bfocus|\btarget|\bprioriti|\bconcentrate|\bpursue|\bgo for\b|\bapply (?:to|for) more\b|\bworth more\b/i.test(
      text,
    );
  const ask = /\b(which|what|where|should|can i)\b/i.test(text);
  if (dim && aim && ask) return true;
  // German: Stellen/Positionen/Rollen + konzentrieren/fokussieren/anpeilen + welche/sollte/soll.
  const dimDe = /\b(stellen?|positionen|rollen|branche|industrien?)\b/i.test(text);
  const aimDe = /\b(konzentrier\w*|fokussier\w*|anpeil\w*)\b/i.test(text);
  const askDe = /\b(welche[nrs]?|sollte|soll|wo)\b/i.test(text);
  return dimDe && aimDe && askDe;
}

export const INTENT_REGISTRY: IntentDef[] = [
  {
    id: "chat.greeting",
    route: { agent: "manager", intent: "general" },
    useWhen: "The user says hello, thanks, or other short small talk with no job-search ask.",
    notFor: "Any request about applications, jobs, CV, interviews, or learning.",
    examples: [
      "morning!",
      "yo soarli",
      "appreciate it",
      "nice one",
      "alles klar",
      "super, danke schön",
    ],
    positive: [pos(["hi", "hey", "hello", "hallo", "moin", "servus", "thanks", "thank you", "danke", "cool", "great", "okay", "ok"], 0.9)],
    negative: [
      neg(["apply", "application", "job", "interview", "cv", "resume", "rejection", "follow"], 0.8),
      neg(["no thanks", "sound ok", "email", "recruiter", "letter", "chase", "nudge"], 0.95),
    ],
  },
  {
    id: "chat.help",
    route: { agent: "manager", intent: "general" },
    useWhen: "The user asks what Soarli can do, how it works, or wants a capability overview.",
    notFor: "A concrete job-search task (status, draft, matches, rejections).",
    examples: [
      "what are you able to help with?",
      "explain what you cover",
      "can you walk me through your features",
      "was kannst du eigentlich alles",
      "zeig mir kurz deine möglichkeiten",
    ],
    positive: [
      pos(["what can you do", "how do you work", "who are you", "was kannst du", "capabilities", "features"], 0.85),
      pos(["help", "hilfe"], 0.7),
    ],
    negative: [
      neg(
        [
          "apply",
          "rejection",
          "interview",
          "cover letter",
          "help me prepare",
          "help me answer",
          "help me prep",
          "help me practice",
          "help me choose",
          "practice for",
          "tasks for today",
          "vorbereiten",
          "vorstellungsgespräch",
        ],
        0.75,
      ),
    ],
  },
  {
    id: "manager.daily_plan",
    route: { agent: "manager", intent: "daily_plan" },
    useWhen: "The user wants a short plan for today / what to do next across the search.",
    notFor: "A single specialist task like drafting one email or scoring one letter.",
    examples: [
      "give me a plan for today",
      "what should I tackle next in my search",
      "prioritise my next moves",
      "was steht heute an",
      "worauf soll ich mich als nächstes konzentrieren",
    ],
    positive: [
      pos(["what should i do today", "what's next", "whats next", "plan for today", "on my plate", "next moves"], 0.85),
      pos(["tasks for today", "job-search tasks", "job search tasks", "useful job-search", "choose the three", "most useful"], 0.9),
      pos(["priorit", "heute an", "als nächstes"], 0.55),
    ],
    negative: [neg(["cover letter", "rate my", "archive", "lernen", "learn next", "work on", "practice for", "onsite"], 0.6)],
  },
  {
    id: "graph.rejection_review",
    route: { graph: "whatWentWrong" },
    useWhen: "The user wants patterns or improvements across many rejections (not one company).",
    notFor: "Reporting a new rejection, a pasted email, or coaching on one named company's rejection.",
    examples: [
      "walk me through what my rejections share",
      "after so many nos, what should change",
      "help me spot themes in the rejections",
      "woran scheitere ich bei Absagen insgesamt",
      "zieh ein Fazit aus meinen Absagen",
      "my applications keep dying — what am I missing",
      "what was the problem this week?",
      "Analysiere meine Absagen der letzten Woche",
    ],
    positive: [
      pos(["rejection", "rejections", "rejected", "absage", "absagen", "turned down", "declined", "ghosted", "nobody hire", "all my nos", "all my no", "my applications keep", "applications dying"], 0.6),
      pos(
        [
          "improve",
          "pattern",
          "patterns",
          "common",
          "why",
          "wrong",
          "problem",
          "holding me back",
          "review",
          "analyse my",
          "analyze my",
          "analysiere meine",
          "fewer",
          "verbessern",
          "warum",
          "muster",
          "keep getting rejected",
          "learn from my rejection",
          "going wrong",
          "das problem",
          "woran lag",
          "unsuccessful applications",
          "keeps repeating",
          "keep repeating",
          "what keeps repeating",
        ],
        0.55,
      ),
    ],
    negative: [
      neg(["i've been rejected", "i got rejected", "said no", "turned me down", "hat mir abgesagt", "passed on me"], 0.9),
      neg(["why was i rejected by", "rejected by", "why did", "reject me"], 0.85),
      neg(["cover letter", "improve my cv", "improve my resume", "improve my letter", "improve in my cover"], 0.8),
      neg(["what should i learn next", "where should i focus", "which industries", "which sector", "skill gap"], 0.7),
      // Job search / pipeline list — not rejection review ("analyst"≠"analyse", "applications in progress").
      neg(["openings", "find me", "product analyst", "in progress", "still have", "remote in", "climate"], 0.95),
      // Writing progress / interview themes are Optimizer / Interview Coach — not rejection review.
      neg(["in my letters", "in my letter", "writing scores", "in my interviews", "keep getting wrong in my letters"], 0.95),
    ],
    slots: ["period"],
  },
  {
    id: "graph.rejections_by_industry",
    route: { graph: "rejectionsByIndustry" },
    useWhen: "The user asks which industries or sectors reject them most often.",
    notFor: "A single company rejection or a general rejection-review without industry focus.",
    examples: [
      "which sectors keep saying no",
      "do health roles reject me more than software",
      "break down rejections by industry",
      "in welchen branchen fliege ich raus",
      "branchen-absagen im vergleich",
    ],
    positive: [
      pos(["industry", "industries", "sector", "sectors", "branche", "branchen", "retail", "saas", "versus", "rejection rates"], 0.85),
      pos(["reject", "rejection", "rejected me", "absage", "nos", "the most", "compare my"], 0.55),
    ],
    negative: [neg(["improve my cv", "follow up", "i got rejected", "said no", "passed on me"], 0.5)],
  },
  {
    id: "graph.where_to_focus",
    route: { graph: "whereToFocus" },
    useWhen: "The user asks where to concentrate the search or where they get furthest.",
    notFor: "CV tip for one job, or course recommendations.",
    examples: [
      "where am I getting furthest",
      "which role types actually progress",
      "which sectors and job titles should I target next",
      "what sector is the best fit for my profile",
      "which positions should I be more focused on",
      "should I deprioritise some sectors",
      "wo komme ich am weitesten",
      "worauf soll ich die suche legen",
    ],
    positive: [pos(["where should i focus", "where to focus", "depriorit", "traction", "furthest", "konzentrier", "focused on", "more focused"], 0.85),
      pos(["positions", "focus"], 0.9, "allOf"),
      pos(["positions", "focused"], 0.9, "allOf"),
      pos(["industry", "focus"], 0.9, "allOf")],
    negative: [neg(["cv tip", "cover letter", "course"], 0.6)],
  },
  {
    id: "graph.what_to_learn_next",
    route: { graph: "whatToLearnNext" },
    useWhen: "The user asks which skills to build next from their gaps (graph-level).",
    notFor: "Courses for one named skill only — that is Learning Coach.",
    examples: [
      "which skills would unblock me",
      "what capability should I build next",
      "close my biggest skill gaps",
      "welche skills fehlen mir als nächstes",
      "was lohnt sich als nächstes zu üben",
    ],
    positive: [
      pos(
        [
          "learn next",
          "skills would help",
          "skill gaps",
          "skill gap",
          "holding back my search",
          "holding back",
          "was soll ich lernen",
          "als nächstes lernen",
          "nächstes lernen",
        ],
        0.85,
      ),
    ],
    negative: [neg(["sql course", "tutorial for dbt", "video about", "case interviews"], 0.5)],
  },
  {
    id: "graph.everything_for_company",
    route: { graph: "everythingForCompany" },
    useWhen: "The user wants the full local history connected to one company.",
    notFor: "Updating status or drafting a message for that company.",
    examples: [
      "full picture for Acme",
      "everything you know about my Contoso thread",
      "zeig mir die ganze geschichte zu Contoso",
      "was hängt alles an der Acme bewerbung",
    ],
    positive: [
      pos(
        [
          "everything connected",
          "everything about",
          "full picture",
          "history with",
          "full history",
          "conversations with",
          "history of my conversations",
          "alles zu",
        ],
        0.8,
      ),
    ],
    negative: [neg(["mark rejected", "archive", "draft"], 0.5)],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "graph.already_applied",
    route: { graph: "alreadyApplied" },
    useWhen: "The user asks if they already applied or if a posting looks like a repost.",
    notFor: "Creating a new application.",
    examples: [
      "have I sent something there already",
      "looks familiar — did I apply",
      "check if this is a duplicate posting",
      "hab ich mich da schon beworben",
      "kommt mir bekannt vor, schon drin?",
    ],
    positive: [
      pos(
        [
          "already applied",
          "applied before",
          "repost",
          "duplicate posting",
          "schon beworben",
          "have i applied",
          "looks familiar",
          "sent an application already",
          "have i sent",
          "application already",
        ],
        0.85,
      ),
    ],
    negative: [neg(["just applied", "i applied yesterday", "create application", "submitted an application", "this afternoon"], 0.85)],
  },
  {
    id: "jobScout.top_matches",
    route: { agent: "jobScout", intent: "top_matches" },
    useWhen: "The user wants the best matching open jobs or what to apply to first.",
    notFor: "CV tips for one named company/job, or tracker status.",
    examples: [
      "show roles that fit me well",
      "what's worth applying to from the board",
      "pick the strongest fits for me",
      "welche stellen passen wirklich",
      "was lohnt sich zum bewerben",
    ],
    positive: [
      pos(
        [
          "best matches",
          "top matches",
          "best jobs",
          "best fits",
          "best role",
          "good jobs",
          "worth applying",
          "apply to first",
          "fit my profile",
          "fits my profile",
          "fits my background",
          "passen am besten",
          "jobs fit",
          "positions suit",
          "roles match",
          "which jobs fit",
          "can i apply",
          "i can apply",
          "should i apply",
          "could i apply",
          "fit me",
          "fits me",
          "suit me",
          "suits me",
          "match me",
          "matches me",
          "kann ich mich bewerben",
          "bewerben kann",
          "passen zu mir",
        ],
        0.85,
      ),
    ],
    negative: [neg(["tweak my cv", "missing on my cv", "status of"], 0.6)],
  },
  {
    id: "jobScout.cv_tips",
    route: { agent: "jobScout", intent: "cv_tips" },
    useWhen: "The user wants to strengthen or tailor the CV for a specific job/company.",
    notFor: "Rating a cover letter or writing one.",
    examples: [
      "strengthen my cv for this posting",
      "what should I add to the resume for Contoso",
      "cv looks thin for that role",
      "cv für die stelle bei Acme schärfen",
      "was fehlt im lebenslauf für die rolle",
    ],
    positive: [
      pos(
        [
          "cv tip",
          "tweak my cv",
          "tweak on my cv",
          "what to tweak",
          "improve my cv",
          "make my cv",
          "missing on my cv",
          "cv weak",
          "cv feels weak",
          "cv strong enough",
          "resume weak",
          "lebenslauf",
          "for this role",
          "for that role",
          "emphasize on my cv",
          "emphasize on my",
          "on my cv for",
          "cv for the",
          "for the position",
        ],
        0.85,
      ),
    ],
    negative: [neg(["rate my cover", "draft a cover", "anschreiben"], 0.7)],
    slots: ["company"],
  },
  {
    id: "jobScout.legacy",
    route: { agent: "jobScout", intent: "legacy" },
    useWhen: "Open positions, fit comparison, search filters, or researching a company before applying.",
    notFor: "Updating application status or drafting messages.",
    examples: [
      "filter to remote only please",
      "compare these two postings",
      "research Contoso before I apply",
      "zeig offene stellen",
      "nur remote jobs",
    ],
    positive: [
      pos(
        [
          "open positions",
          "openings",
          "find me",
          "around berlin",
          "compare fit",
          "compare these",
          "only remote",
          "only show remote",
          "anything remote",
          "remote in",
          "climate tech",
          "salary floor",
          "research",
          "look into what",
          "look for",
          "filters",
          "offene stellen",
          "jobs in",
          "roles at",
          "entry-level",
          "entry level",
          "part-time",
          "part time",
          "startups",
          "green energy",
          "ux researcher",
        ],
        0.85,
      ),
    ],
    negative: [
      neg(
        [
          "i applied",
          "archive",
          "cover letter",
          "sent my application",
          "submitted an application",
          "waiting on a response",
          "in my cover letters",
          "case interviews",
          "job-search tasks",
          "tasks for today",
          "good jobs",
          "passen am besten",
        ],
        0.5,
      ),
    ],
  },
  {
    id: "tracker.status_update",
    route: { agent: "tracker", intent: "legacy" },
    useWhen: "The user reports a status change: applied, rejected, offer, withdrew.",
    notFor: "Questions about rejection patterns across many applications.",
    examples: [
      "Contoso passed on me",
      "got an offer from Acme!",
      "submitted to Northwind today",
      "ich ziehe die Contoso bewerbung zurück",
      "Acme hat zugesagt",
    ],
    positive: [
      pos(
        [
          "said no",
          "another no",
          "turned me down",
          "went with someone else",
          "someone else",
          "passed on me",
          "got the job",
          "offered me",
          "just applied",
          "just sent my application",
          "sent my application",
          "submitted an application",
          "submitted to",
          "i applied",
          "applied to",
          "pulled out",
          "withdrew",
          "abgesagt",
          "zugesagt",
          "beworben",
          "ich habe mich",
          "just emailed",
        ],
        0.85,
      ),
      pos(["i've been rejected", "i got rejected", "was rejected", "rejected me"], 0.95),
    ],
    negative: [
      neg(["why do i keep", "pattern in my", "improve based on", "which sector", "which industry", "why did", "reject me"], 0.9),
      // Timing / chase after applying is Follow-up, not a status report.
      neg(["weeks since i applied", "since i applied", "days since", "heard back", "no reply yet"], 0.95),
      // Duplicate / already-applied questions.
      neg(["have i applied", "looks familiar", "sent an application already", "application already", "have i sent"], 0.95),
      // Volume / field questions — not a create/status report.
      neg(["applied there", "applied the most", "applied mostly", "everything i applied", "or i just applied"], 0.95),
    ],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "tracker.list_status",
    route: { agent: "tracker", intent: "legacy" },
    useWhen: "The user wants news, standing, or status across applications.",
    notFor: "Who to chase (Follow-up) or rejection pattern analysis.",
    examples: [
      "how's the pipeline looking",
      "still waiting anywhere?",
      "overview of my live applications",
      "wie steht's um meine bewerbungen",
      "gibt's irgendwas neues",
      "how are things looking with Contoso",
    ],
    positive: [
      pos(
        [
          "any news",
          "where do i stand",
          "status of my",
          "hear back from anyone",
          "did i hear back",
          "still in the running",
          "in progress",
          "still have",
          "pipeline",
          "was hat sich",
          "statuses",
          "how are things looking",
          "things looking with",
          "looking with",
          "show me the applications",
          "waiting on a response",
          "waiting on",
          "which applications are",
        ],
        0.85,
      ),
    ],
    negative: [neg(["nudge", "chase", "follow up", "ping", "need a follow-up", "chasing", "should be chasing", "what went wrong"], 0.7)],
  },
  {
    id: "tracker.interview_schedule",
    route: { agent: "tracker", intent: "legacy" },
    useWhen: "Interview times are set, moved, or listed — not prep advice.",
    notFor: "Interview preparation questions.",
    examples: [
      "move the Contoso call to thursday 4",
      "Acme interview is wednesday morning",
      "when's my next interview slot",
      "gespräch auf freitag 15 uhr verschoben",
      "termin bei Acme ist dienstag",
    ],
    positive: [pos(["interview moved", "interview at", "next interview", "when is my next interview", "scheduled", "friday 3pm", "um 14 uhr"], 0.85)],
    negative: [neg(["prep me", "what will they ask", "prepare for", "get ready", "help me get ready", "questions will"], 0.95)],
    slots: ["company"],
  },
  {
    id: "tracker.archive",
    route: { agent: "tracker", intent: "archive" },
    useWhen: "The user wants to hide/archive an application they are done with.",
    notFor: "Hard delete requests (we archive instead) or restoring.",
    examples: [
      "park the Contoso application",
      "hide Acme, I'm finished with it",
      "archivier die stelle bei Northwind",
      "die Contoso bewerbung weglegen",
    ],
    positive: [pos(["archive", "hide", "park", "done with it", "archivier"], 0.85)],
    negative: [neg(["unarchive", "restore", "bring back"], 0.9)],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "tracker.unarchive",
    route: { agent: "tracker", intent: "unarchive" },
    useWhen: "The user wants a previously archived application restored.",
    notFor: "Archiving or listing archived apps.",
    examples: [
      "restore the Contoso application",
      "bring Acme back into the list",
      "hol die Northwind bewerbung zurück",
      "wiederherstellen bitte",
    ],
    positive: [pos(["unarchive", "restore", "bring back", "zurückholen", "wiederherstellen"], 0.9)],
    negative: [neg(["archive", "hide", "done with it"], 0.6)],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "tracker.list_archived",
    route: { agent: "tracker", intent: "list_archived" },
    useWhen: "The user wants to see archived applications.",
    notFor: "Archiving or unarchiving a specific one.",
    examples: [
      "show archived applications",
      "which ones did I hide",
      "liste der archivierten",
      "was liegt im archiv",
    ],
    positive: [pos(["list archived", "show archived", "show my archived", "archived applications", "which archived", "archivierten"], 0.95)],
    negative: [neg(["archive my", "unarchive"], 0.5)],
  },
  {
    id: "tracker.set_cv_version",
    route: { agent: "tracker", intent: "set_cv_version" },
    useWhen: "The user records which CV version was sent to a company.",
    notFor: "Improving the CV content (Job Scout).",
    examples: [
      "I sent CV v4 to Contoso",
      "mark resume version 2 for Acme",
      "lebenslauf v3 an Northwind",
      "cv version für Contoso war v2",
    ],
    positive: [pos(["cv version", "resume version", "cv v", "sent my cv", "sent cv", "i sent cv", "lebenslauf v", "which cv did i send"], 0.95)],
    negative: [neg(["tweak my cv", "improve my cv"], 0.7)],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "tracker.add_document",
    route: { agent: "tracker", intent: "add_document" },
    useWhen: "The user attaches or logs a document on an application.",
    notFor: "Drafting the document contents.",
    examples: [
      "add my portfolio link to Contoso",
      "log the certificate on Acme",
      "häng das zertifikat an die bewerbung",
      "dokument zur Contoso bewerbung speichern",
    ],
    positive: [pos(["attach", "add my certificate", "add my portfolio", "document to", "zertifikat"], 0.8)],
    negative: [neg(["write a cover", "draft"], 0.5)],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "tracker.check_duplicate",
    route: { agent: "tracker", intent: "check_duplicate" },
    useWhen: "The user suspects a repost or wants a duplicate check before applying.",
    notFor: "Creating the application.",
    examples: [
      "feels like I've seen this job",
      "check duplicates for Contoso",
      "ist das ein repost",
      "doppelt beworben?",
    ],
    positive: [
      pos(
        [
          "repost",
          "duplicate",
          "seen this job",
          "doppelt",
          "schon gesehen",
          "did i already apply",
          "already applied",
          "did i apply",
          "looks familiar",
          "sent an application already",
          "have i sent",
          "application already",
        ],
        0.9,
      ),
    ],
    negative: [neg(["just applied", "create", "submitted an application", "this afternoon"], 0.5)],
  },
  {
    id: "tracker.pasted_email",
    route: { agent: "tracker", intent: "legacy" },
    useWhen: "A long pasted recruiting, rejection, or confirmation email body.",
    notFor: "A short request about writing or rating an email.",
    examples: [
      "Dear Mira,\nthank you for interviewing with us at Contoso. We enjoyed meeting you.\nBest regards,\nAlex",
      "Sehr geehrte Frau Beispiel,\nvielen Dank für Ihre Bewerbung bei Acme.\nMit freundlichen Grüßen",
    ],
    positive: [pos(["dear ", "sehr geehrte", "best regards", "mit freundlichen"], 0.7)],
    negative: [neg(["write a", "draft a", "rate my"], 0.8)],
  },
  {
    id: "followUp.stale",
    route: { agent: "followUp", intent: "stale" },
    useWhen: "Who has gone quiet, who to nudge this week — not reporting a rejection.",
    notFor: "Status reports like 'X rejected me' or drafting without timing.",
    examples: [
      "who should I chase this week",
      "anyone gone silent on me",
      "applications with no reply yet",
      "bei wem nachfassen diese woche",
      "wo bleibt eine antwort",
      "who have I not heard back from",
    ],
    positive: [
      pos(
        [
          "haven't heard",
          "have not heard",
          "heard back from",
          "gone quiet",
          "nudge anyone",
          "chase",
          "chasing",
          "should be chasing",
          "follow up",
          "follow-up",
          "need a follow-up",
          "nachhaken",
          "nachfassen",
          "ghost",
          "who should i chase",
          "nobody replied",
          "no reply yet",
          "replied yet",
        ],
        0.9,
      ),
    ],
    negative: [
      neg(["i got rejected", "said no", "turned me down", "draft a follow-up email", "nudge email", "write a"], 0.95),
      // Status overview, not chase list.
      neg(["did i hear back", "hear back from anyone", "any news", "waiting on a response"], 0.9),
      // Learning / case prep resources — "case" must not fuzzy-match "chase".
      neg(["resource", "resources", "recommend", "case interview", "practicing", "practical"], 0.95),
    ],
  },
  {
    id: "followUp.plan_for_company",
    route: { agent: "followUp", intent: "plan_for_company" },
    useWhen: "When/whether to ping a specific company that has not replied.",
    notFor: "Writing the email itself (Writer handoff) or reporting a rejection.",
    examples: [
      "too soon to ping Contoso?",
      "when can I chase Acme again",
      "Contoso still radio silent",
      "wann Contoso nachfassen",
      "ist es zu früh bei Acme",
      "it's been two weeks since I applied to Contoso",
    ],
    positive: [
      pos(["too early to chase", "ping", "when should i", "hasn't gotten back", "nachfassen", "weeks since i applied", "since i applied", "days since i applied"], 0.85),
    ],
    negative: [neg(["rejected me", "said no", "nudge email", "write a quick", "draft the"], 0.9)],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "interviewCoach.prep",
    route: { agent: "interviewCoach", intent: "legacy" },
    useWhen: "The user wants help preparing for an upcoming interview.",
    notFor: "Analysing a past interview or rejection patterns across apps.",
    examples: [
      "help me get ready for tomorrow's interview",
      "what might Contoso ask in the panel",
      "brief me before the Acme screen",
      "vorbereiten auf das gespräch morgen",
      "fragen die Contoso stellen könnte",
      "what questions will Contoso ask me",
    ],
    positive: [
      pos(
        [
          "prep me",
          "help me prep",
          "prepare for",
          "get ready",
          "help me get ready",
          "help me practice",
          "practice for",
          "interview prep",
          "second round",
          "onsite",
          "what will they ask",
          "questions will",
          "ask me",
          "prep me for my",
          "vorbereitung",
          "vorbereiten",
          "vorstellungsgespräch",
          "gespräch morgen",
          "got an interview",
          "interview process",
          "how many stages",
          "stages do they",
        ],
        0.9,
      ),
    ],
    negative: [
      neg(["why was i rejected", "patterns in my interviews", "blanked on", "keep getting rejected", "come across"], 0.7),
      // Learning resources, not interview Qs.
      neg(["read or watch", "system design", "courses", "tutorials", "practical resource", "case interviews"], 0.9),
      // Long pasted notes belong to analyze_notes.
      neg(["i struggled", "i blanked", "i rambled", "i froze", "next time i", "went badly"], 0.95),
    ],
    slots: ["company"],
  },
  {
    id: "interviewCoach.patterns",
    route: { agent: "interviewCoach", intent: "patterns" },
    useWhen: "Cross-interview themes from notes (not all-rejection CV/timing review).",
    notFor: "One company's rejection coaching or the graph rejection review.",
    examples: [
      "themes across my interview notes",
      "what keeps tripping me in rounds",
      "muster in meinen interview notizen",
      "was läuft in gesprächen schief",
      "how did I do in the Contoso interview",
    ],
    positive: [
      pos(
        [
          "interview patterns",
          "interviews go",
          "keeps going wrong in my interviews",
          "going wrong in my interviews",
          "interview notes",
          "how did my interviews go",
          "how did i do in the",
          "how did i do",
          "in the interview",
          "last interview",
          "come across",
          "come across clearly",
        ],
        0.9,
      ),
    ],
    negative: [
      neg(["based on my rejections", "industries reject", "improve based on", "keep getting rejected", "why do i keep getting rejected", "prep me", "help me prep"], 0.85),
    ],
  },
  {
    id: "interviewCoach.from_application",
    route: { agent: "interviewCoach", intent: "from_application" },
    useWhen: "Why a specific company's rejection happened, or coach that one application.",
    notFor: "Across-all-rejection reviews without a company.",
    examples: [
      "coach me on the Contoso rejection",
      "what went wrong at Acme specifically",
      "warum hat Contoso abgesagt",
      "die letzte Absage bei Acme aufarbeiten",
    ],
    positive: [
      pos(
        [
          "why was i rejected by",
          "why did",
          "reject me",
          "what went wrong with",
          "what went wrong at",
          "coach me on that",
          "last rejection",
        ],
        0.85,
      ),
    ],
    negative: [neg(["all my rejections", "keep getting rejected", "pattern in my rejections", "unsuccessful applications"], 0.8)],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "interviewCoach.analyze_notes",
    route: { agent: "interviewCoach", intent: "analyze_notes" },
    useWhen: "Long first-person interview notes to analyse.",
    notFor: "Short prep questions.",
    examples: [
      "I froze on the metrics question and talked in circles for five minutes, next time I will outline first",
      "Im Case bin ich stecken geblieben und habe die Annahme nicht geklärt, nächstes Mal strukturierter starten",
    ],
    positive: [
      pos(["i blanked", "i rambled", "i froze", "i struggled", "next time i", "went badly", "struggled with"], 0.85),
    ],
    negative: [neg(["prep me", "help me prep", "what will they ask", "help me practice"], 0.6)],
  },
  {
    id: "writer.cover_letter",
    route: { agent: "writer", intent: "cover_letter" },
    useWhen: "Draft or whip up a cover / motivation letter.",
    notFor: "Judging an existing letter (Optimizer).",
    examples: [
      "draft a motivation letter for Contoso",
      "anschreiben für Acme bitte",
      "put together a cover letter",
      "schreib ein anschreiben",
      "put together something to send to Contoso",
    ],
    positive: [
      pos(["cover letter", "motivation letter", "anschreiben"], 0.9),
      pos(["put together something to send", "something to send", "put together"], 0.85),
      pos(["write", "draft", "whip up", "schreib", "to send"], 0.45),
    ],
    negative: [
      neg(["rate my", "is this cover", "polish this", "nudge email", "improve in my cover", "improve my cover", "what should i improve"], 0.9),
    ],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "writer.recruiter_reply",
    route: { agent: "writer", intent: "recruiter_reply" },
    useWhen: "Draft a reply to a recruiter (including polite declines or availability).",
    notFor: "Scoring the reply or follow-up timing alone.",
    examples: [
      "help me answer the recruiter about salary",
      "polite no-thanks to the recruiter",
      "reply that Thursday works",
      "antwort an die recruiterin formulieren",
      "say no thanks to the recruiter nicely",
    ],
    positive: [
      pos(["reply to", "answer the recruiter", "no thanks", "say no thanks", "available thursday", "recruiter", "nicely"], 0.85),
    ],
    negative: [neg(["rate my reply", "score this email"], 0.7)],
  },
  {
    id: "writer.follow_up_email",
    route: { agent: "writer", intent: "follow_up_email" },
    useWhen: "Draft the nudge / follow-up email text.",
    notFor: "Deciding whether it is time to follow up (Follow-up agent).",
    examples: [
      "polite nudge mail for Contoso",
      "draft the chase email",
      "nachfass-mail formulieren",
      "kurze erinnerungsmail an Acme",
      "write a quick nudge email to Contoso",
    ],
    positive: [
      pos(["nudge email", "quick nudge", "follow-up mail", "follow up email", "nachfass", "erinnerungsmail", "chase email"], 0.9),
    ],
    negative: [neg(["when should i ping", "too early", "weeks since"], 0.7)],
    needsCompany: true,
    slots: ["company"],
  },
  {
    id: "writer.application_answer",
    route: { agent: "writer", intent: "application_answer" },
    useWhen: "Draft answers to application-form questions.",
    notFor: "Cover letters or recruiter email threads.",
    examples: [
      "help with 'why this company' answer",
      "draft the challenge story answer",
      "antwort auf die formularfrage",
      "why do you want to work here — hilf mir",
    ],
    positive: [pos(["application question", "why do you want", "tell us about a challenge", "formularfrage", "form answer"], 0.85)],
    negative: [neg(["cover letter", "anschreiben"], 0.5)],
  },
  {
    id: "learningCoach.recommend",
    route: { agent: "learningCoach", intent: "recommend" },
    useWhen: "Courses/resources for a skill or to level up before the next round.",
    notFor: "The word 'learner' inside a pasted letter, or graph-level 'learn from rejections'.",
    examples: [
      "resources to strengthen SQL",
      "tutorials for my weak spots",
      "level up before the next panel",
      "kurse für meine lücken",
      "was kann ich zu system design lesen",
      "what can I read or watch for system design",
      "welche Skills fehlen mir?",
      "tips for this month",
    ],
    positive: [
      pos(
        [
          "courses",
          "tutorials",
          "resources",
          "resource",
          "practical resource",
          "recommend a",
          "get better at",
          "level up",
          "study",
          "kurse",
          "üben",
          "what should i learn next",
          "learn next",
          "recommend courses",
          "read or watch",
          "system design",
          "what should i work on",
          "work on",
          "welche skills fehlen",
          "skills fehlen mir",
          "tips for",
          "learn from last",
          "learn from this",
          "practicing",
          "case interviews",
        ],
        0.9,
      ),
    ],
    negative: [
      neg(["fast learner", "i am a learner", "from my rejections", "learner"], 0.9),
      // Pasted interview notes (Interview Coach), not a course ask.
      neg(["i blanked", "i rambled", "i froze", "went badly", "next time i should", "felt nervous"], 0.95),
      neg(["search online for", "find courses for", "help me practice for", "onsite"], 0.6),
    ],
  },
  {
    id: "learningCoach.search_online",
    route: { agent: "learningCoach", intent: "search_online" },
    useWhen: "Opt-in Google Search for courses/docs for a named skill gap (after local tips).",
    notFor: "Local catalog recommend, rejection review, or company research.",
    examples: [
      "search online for dbt",
      "find courses for SQL window functions",
      "online resources for Airflow",
      "search online for Tailoring to the job",
    ],
    positive: [
      pos(["search online for", "find courses for", "online courses for", "online resources for"], 0.95),
    ],
    negative: [
      neg(["research the company", "cover letter", "what should i learn next"], 0.7),
    ],
  },
  {
    id: "optimizer.evaluate",
    route: { agent: "optimizer", intent: "evaluate" },
    useWhen: "Rate, score, polish, or critique a pasted letter/reply.",
    notFor: "Writing the text from scratch (Writer).",
    examples: [
      "critique this motivation letter",
      "does this reply read well?",
      "polish before I send",
      "bewerte mein anschreiben",
      "klingt die mail okay?",
      "does this email sound ok?",
    ],
    positive: [
      pos(["rate", "score", "critique", "polish", "feedback on", "is this", "klingt", "bewerte", "sound ok", "sound okay", "read well", "sounds stiff", "more like me", "like me"], 0.8),
      pos(["cover letter", "reply", "email", "anschreiben", "letter"], 0.45),
    ],
    negative: [neg(["write a cover", "draft a reply", "whip up", "nudge email", "improve in my cover", "what should i improve"], 0.8)],
  },
  {
    id: "optimizer.progress",
    route: { agent: "optimizer", intent: "progress" },
    useWhen: "Progress of writing scores over time / recurring writing weaknesses.",
    notFor: "Evaluating one new paste.",
    examples: [
      "are my writing scores improving",
      "recurring issues in my letters",
      "wie entwickeln sich meine scores",
      "immer die gleichen schwächen?",
      "what do I keep getting wrong in my letters",
    ],
    positive: [
      pos(
        [
          "writing scores",
          "getting better at writing",
          "scores over time",
          "recurring weakness",
          "reply scores",
          "wrong in my letters",
          "in my letters",
          "in my cover letters",
          "improve in my cover",
          "improve my cover letters",
          "getting wrong in my",
          "keep getting wrong",
        ],
        0.9,
      ),
    ],
    negative: [neg(["rate this", "polish this", "in my interviews", "rejections", "write a cover", "draft a"], 0.5)],
  },
];

export function intentById(id: string): IntentDef | undefined {
  return INTENT_REGISTRY.find((i) => i.id === id);
}

/** Flat example list for tests / few-shot (registry only — not the eval corpus). */
export const INTENT_EXAMPLES: Array<{ id: string; example: string }> = INTENT_REGISTRY.flatMap((i) =>
  i.examples.map((example) => ({ id: i.id, example })),
);

/** Prompt lines for Gemini Nano: Use when / Not for / short examples per intent. */
export function registryPromptLines(limitExamples = 3): string[] {
  return INTENT_REGISTRY.map((i) => {
    const route =
      "graph" in i.route ? `graph:${i.route.graph}` : `${i.route.agent}/${i.route.intent}`;
    const ex = i.examples.slice(0, limitExamples).map((e) => JSON.stringify(e)).join("; ");
    return `- ${i.id} → ${route}\n  Use when: ${i.useWhen}\n  Not for: ${i.notFor}\n  Examples: ${ex}`;
  });
}
