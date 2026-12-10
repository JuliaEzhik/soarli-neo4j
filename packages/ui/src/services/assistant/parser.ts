import { isStrictCreateApplicationCommand, todayIso, type AppStatus } from "@soarli/core";
import * as chronoDe from "chrono-node/de";
import * as chronoEn from "chrono-node/en";
import { stripPromptInjection } from "./scopeGuard.ts";
import type { AssistantAction, GetApplicationsAction, ParsedInterviewMessage } from "./types.ts";

/** Map free-text status words (incl. typos) onto tracker statuses. */
export function resolveStatusAlias(raw: string): AppStatus | "overview" | null {
  const n = raw
    .toLowerCase()
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  const compact = n.replace(/[^a-z]/g, "");

  if (/^(overview|statuses|status overview|breakdown)$/.test(n) || compact === "overview") return "overview";

  // pre_applied — include common typos like "pre-aplied"
  if (
    /^pre\s*appl/.test(n) ||
    compact.startsWith("preappl") ||
    compact === "preaplied" ||
    compact === "preapplied" ||
    /\b(wishlist|saved|to apply|not yet applied)\b/.test(n)
  ) {
    return "pre_applied";
  }
  if (/^interviewing\b/.test(n) || compact === "interviewing" || /\bin interviews?\b/.test(n)) return "interviewing";
  if (/^offers?$/.test(n) || compact === "offer" || compact === "offers") return "offer";
  if (/^rejects?$|^rejections?$/.test(n) || compact.startsWith("reject")) return "rejected";
  if (/^withdrawn?$|^withdrew$/.test(n) || compact.startsWith("withdraw")) return "withdrawn";
  // plain "applied" after pre_* checks
  if (/^applied$/.test(n) || compact === "applied") return "applied";
  return null;
}

/**
 * Status-list / overview asks ("any offers?", "any pre-aplied?", "status overview").
 * Kept separate from status *updates* (mark as rejected, etc.).
 */
export function planApplicationStatusList(text: string): Extract<AssistantAction, { type: "GET_APPLICATIONS" }> | null {
  const t = text.toLowerCase().trim();
  if (!t || t.length > 160) return null;
  if (/\b(mark|set|change|update|move)\b/.test(t) && /\b(to|as|status)\b/.test(t)) return null;
  if (/\b(i (just )?applied|create application|add (an )?application)\b/.test(t)) return null;

  const base = (): Omit<GetApplicationsAction, "filter"> => ({
    id: id(),
    type: "GET_APPLICATIONS",
    sourceText: text,
    requiresConfirmation: false,
  });

  if (
    /\b(status overview|application statuses|statuses overview|overview of (my )?(applications|statuses|apps)|how (are|is) my applications|breakdown by status|status breakdown|by status)\b/.test(
      t,
    ) ||
    /^(overview|statuses)\??$/.test(t) ||
    // "in which statuses have I applications?", "which statuses do I have?", "what statuses…"
    /\b(in )?which statuses?\b/.test(t) ||
    /\bwhat statuses?\b/.test(t) ||
    /\bstatuses?\s+(do i|have i|i have)\b/.test(t) ||
    /\b(have i|do i have)\s+(any\s+)?(applications?|apps?)\s+(in|by|across)\s+(any\s+)?statuses?\b/.test(t) ||
    /\bapplications?\s+(in|by|across)\s+(which\s+)?statuses?\b/.test(t) ||
    /\bwhere\s+(do i|have i)\s+(any\s+)?applications?\b/.test(t)
  ) {
    return { ...base(), filter: "overview" };
  }

  // "any <status>?" / "show my <status>" / "<status> applications?"
  const m =
    t.match(
      /^(?:any|my|show|list|which|what(?: about)?|have(?: i)?(?: any| got)?|do i have(?: any)?)\s+(.+?)\s*\??\s*$/i,
    ) ||
    t.match(/^(.+?)\s+(?:applications?|apps?|roles?|statuses?)\s*\??\s*$/i) ||
    t.match(/^(?:show|list)\s+(?:me\s+)?(?:my\s+)?(.+?)\s*\??\s*$/i);

  if (m?.[1]) {
    let token = m[1]
      .replace(/\b(applications?|apps?|roles?|statuses?|ones?)\b/g, "")
      .replace(/\b(please|now|currently)\b/g, "")
      .trim();
    // Drop trailing "?" already handled; strip leading "the"
    token = token.replace(/^(the|some)\s+/i, "").trim();
    // Don't steal scheduled-interview questions ("any interviews?")
    if (/^interviews?$/.test(token)) return null;
    const status = resolveStatusAlias(token);
    if (status === "overview") return { ...base(), filter: "overview" };
    if (status) return { ...base(), filter: status };
  }

  if (/\bactive applications|all my applications|show (me )?(my )?applications|my applications\b/.test(t)) {
    return { ...base(), filter: "active" };
  }
  if (/\binterview stage|in interview(?:ing)?\b/.test(t) && !/\bwhen\b|\bschedule/.test(t)) {
    return { ...base(), filter: "interviewing" };
  }
  if (/\bhaven'?t responded|follow[- ]?up|no response/.test(t)) {
    return { ...base(), filter: "unanswered" };
  }
  return null;
}

function id() {
  return Math.random().toString(36).slice(2, 10);
}

function cleanCompany(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/[.,;:!?]+$/g, "")
    .replace(/\b(application|app|status|company)\b$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return isPlausibleCompanyName(cleaned) ? cleaned : undefined;
}

const ORG_SUFFIX =
  /\b(GmbH|AG|Inc\.?|Ltd\.?|LLC|Corp\.?|SE|KG|UG|plc|Limited|Group|Technologies|Systems|Consulting|Partners|Studio|Labs|Holdings)\b/i;

/** Person-looking names (e.g. "Janine Sauer") must not be treated as companies. */
export function looksLikePersonName(name: string | undefined | null): boolean {
  if (!name) return false;
  const n = name.trim();
  if (ORG_SUFFIX.test(n)) return false;
  if (/\d|&/.test(n)) return false;
  // First Last or First Middle Last — capitalized words only, no company markers
  if (!/^[A-Z][a-zà-öø-ÿ'’\-]+(?:\s+[A-Z][a-zà-öø-ÿ'’\-]+){1,2}$/.test(n)) return false;
  // Real orgs often look like two Title Case words ("Spreeblick Energy") — keep those.
  if (
    /\b(Energy|Delivery|Solutions|Technologies|Systems|Consulting|Partners|Capital|Media|Digital|Software|Data|Cloud|Health|Bank|Motors|Mobility|Payments|Group|Labs|Studio|Networks|Services|Holdings|Logistics|Retail|Pharma|Bio|Tech|AI|Experts|Company|GmbH)\b/i.test(
      n,
    )
  ) {
    return false;
  }
  if (/\b(HR|Manager|Recruiter|Director|Officer|Engineer|Developer|Analyst)\b/i.test(n)) return false;
  return true;
}

/** Reject sentence fragments and people scraped from recruiting emails. */
export function isPlausibleCompanyName(name: string | undefined | null): boolean {
  if (!name) return false;
  const n = name.trim();
  if (n.length < 2 || n.length > 55) return false;
  if (n.split(/\s+/).filter(Boolean).length > 6) return false;
  if (looksLikePersonName(n)) return false;
  if (
    /\b(thank|thanks|invested|effort|unfortunately|regret|application|candidate|qualification|interest|opportunity|expressly|received|positive|impression|recruiting|regards|dear|hello|talent\s+acquisition|hiring\s+team|career\s+team|senior\s+hr|hr\s+manager|looking forward)\b/i.test(
      n,
    )
  ) {
    return false;
  }
  if (/^(the|your|our|my|a|an|this|that)\b/i.test(n)) return false;
  return true;
}

/** User clarifying company during a multi-step flow: "company name is Alexander Thamm GmbH". */
export function parseCompanyClarification(text: string): string | undefined {
  const m =
    text.match(/\bcompany\s+name\s*(?:is|:)\s*(.+)$/i) ??
    text.match(/\b(?:this is|it'?s|here'?s)\s+(?:the\s+)?company\s*[:\-–]?\s*(.+)$/i) ??
    text.match(/\bcompany\s*(?:is|:)\s*(.+)$/i) ??
    text.match(/\b(?:the\s+)?company\s+(?:name\s+)?(?:should be|is actually)\s+(.+)$/i);
  return cleanCompany(m?.[1]);
}

/** Short follow-ups that refer to the previous application in the chat. */
export function isContextualFollowUp(text: string): boolean {
  const t = text.toLowerCase().trim();
  if (!t) return false;
  return (
    /\b(mentioned|said|talked|discussed|asked)\s+(before|earlier|above)\b/.test(t) ||
    /\b(which one|the one|that one|this one|same one|same company|that company|this company)\b/.test(t) ||
    /\b(about|regarding|for)\s+(that|this|it|them)\b/.test(t) ||
    /^(and\s+)?(that|this|it|same)\??$/.test(t) ||
    /^which i mentioned/.test(t) ||
    // "… there?" after a create/status reply — needs conversation company memory
    (t.length <= 100 &&
      /\b(there|that|this)\b/.test(t) &&
      /\b(what|when|which|status|date|applied|interview|company|details?)\b/.test(t) &&
      !/\b(this is|it'?s|here'?s)\s+(the\s+)?(role|position|title|company)\b/.test(t))
  );
}

/** Local tracker questions about applied-on date (with or without company in the message). */
export function isAppliedDateQuestion(text: string): boolean {
  const t = text.toLowerCase().trim();
  return (
    /\b(applied (on|date)|application date|apply date|date (i )?applied|when (did i |was .{0,20} )?appl(?:y|ied))\b/.test(t) ||
    /\bwhat('?s| is) the (applied|application) date\b/.test(t) ||
    /\bapplied date\b/.test(t)
  );
}

/** Split "Siemens as data analyst" → company + role (Phase 7). */
export function splitCompanyAsRole(raw: string): { company: string; role?: string } {
  const m = raw.trim().match(/^(.+?)\s+as\s+(?:(?:a|an|the)\s+)?(.+)$/i);
  if (m) {
    const company = cleanCompany(m[1]) || "";
    const role = cleanRole(m[2]);
    if (company) return { company, role: role || undefined };
  }
  return { company: cleanCompany(raw) || raw.trim() };
}

function matchCompany(text: string): string | undefined {
  const rejectedBy =
    text.match(/^([\w&.\- ]{2,60}?)\s+rejected\s+me\b/i) ??
    text.match(/\brejected\s+(?:me\s+)?(?:by|from)\s+([A-Z][\w&.\- ]{1,60})/i) ??
    text.match(/\brejection\s+from\s+([A-Z][\w&.\- ]{1,60})/i);
  if (rejectedBy?.[1]) return cleanCompany(rejectedBy[1]);

  // "applied for a Role at Company" is handled by matchRole + at/with; only here/to/at/in mean company.
  // Allow "(demo)" / "&" / apostrophes in company names.
  // Phase 7: "I applied at Siemens as data analyst" → company Siemens (not "Siemens as data analyst").
  const appliedHere = text.match(/\bapplied\s+(?:here|to|at|in)\s+(.+?)\s*$/i);
  if (appliedHere?.[1] && !/\bfor\s+(?:a|an|the)\b/i.test(appliedHere[1])) {
    return splitCompanyAsRole(appliedHere[1]).company || undefined;
  }

  // Short status lookups only — not pasted emails ("… your application").
  if (text.length < 160) {
    const statusFor =
      text.match(/\b(?:status|application|app)\s+(?:for|of|with)\s+(?:this\s*[:\-–]?\s*)?([A-Z][\w&.\- ()]{1,60}?)\s*(?:application|app)?\s*[?.!]*$/i) ??
      text.match(/\bfor\s+this\s*[:\-–]\s*([A-Z][\w&.\- ()]{1,60}?)\s*(?:application|app)?\s*[?.!]*$/i) ??
      text.match(/\b([A-Z][\w&.\- ()]{1,40}?)\s+application\b/);
    if (statusFor?.[1]) return cleanCompany(statusFor[1]);
  }

  const clarified = parseCompanyClarification(text);
  if (clarified) return clarified;

  // Prefer capitalized org names after at/from (avoid /i eating lowercase prose).
  // "add application at Spotify as Data Engineer" → company Spotify (split as-role).
  const atCompany =
    text.match(/\bat\s+([A-Z][\w&.\- ()]{1,50}?(?:\s+as\s+.+)?)\s*$/i) ??
    text.match(/\bat\s+([A-Z][\w&.\- ()]{1,50})/) ??
    text.match(/\bfrom\s+([A-Z][\w&.\- ()]{1,50})/) ??
    text.match(/\bwith\s+([A-Z][\w&.\- ()]{1,50})\b/);
  if (atCompany?.[1]) {
    return splitCompanyAsRole(atCompany[1]).company || undefined;
  }
  return undefined;
}

/** High-confidence company from a recruiting letter only — never people or sentence fragments. */
export function extractCompanyFromLetter(text: string): string | undefined {
  const legal =
    text.match(
      /\b([A-Z][\w&.\-]*(?:\s+[A-Z][\w&.\-]*){0,4}\s+(?:GmbH|AG|Inc\.?|Ltd\.?|LLC|Corp\.?|SE|KG|UG|plc|Limited))\b/,
    )?.[1] ??
    // Signature block after underscore / dash rules: "Alexander Thamm GmbH"
    text.match(/(?:_{3,}|-{3,})\s*\n+\s*([A-Z][^\n]{2,60})/)?.[1];
  if (legal) {
    const cleaned = cleanCompany(legal.trim());
    if (cleaned) return cleaned;
  }

  const m =
    text.match(/\b([A-Z][\w&.\-]{2,40})\s+Talent\s+Acquisition\s+Team\b/) ??
    text.match(/\byour\s+([A-Z][\w&.\-]*(?:\s+[A-Z][\w&.\-]*){0,3})\s+career\s+team\b/) ??
    text.match(/\b([A-Z][\w&.\-]*(?:\s+[A-Z][\w&.\-]*){0,3})\s+career\s+team\b/) ??
    text.match(/\bcareer opportunities at\s+([A-Z][\w&.\- ()]{1,50})/) ??
    text.match(/\bconsidering\s+([A-Z][\w&.\- ()]{1,50})\s+as your potential employer\b/) ??
    text.match(/\brejection\s+from\s+([A-Z][\w&.\- ()]{1,50})/) ??
    text.match(/\bat\s+([A-Z][\w&.\- ()]{1,50}?)(?:\s*[.,']|\s+(?:we|our|the|we'?re)\b)/);
  const fromPattern = cleanCompany(m?.[1]);
  if (fromPattern && !looksLikePersonName(fromPattern)) return fromPattern;

  // Last non-empty signature lines often hold the org (skip person + job title lines).
  const lines = text
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) {
    const line = lines[i].replace(/^[_—\-]+$/, "").trim();
    if (!line || /^(best|kind|warm)?\s*regards\b/i.test(line)) continue;
    if (/^(senior|hr|talent|recruit|manager|director|phone|tel|email|http|www\.)/i.test(line)) continue;
    if (looksLikePersonName(line)) continue;
    const cleaned = cleanCompany(line);
    if (cleaned && (ORG_SUFFIX.test(cleaned) || cleaned.split(/\s+/).length >= 2)) return cleaned;
  }
  return undefined;
}

function cleanRole(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  return raw
    .replace(/\bpositions?\b$/i, "")
    .replace(/[.,;:!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Job-title heuristics for bare follow-ups and "applied for …" without a company. */
export function looksLikeJobTitle(text: string): boolean {
  const t = text.toLowerCase();
  return (
    /\b(engineer|developer|manager|analyst|designer|scientist|consultant|specialist|lead|intern|director|officer|architect|recruiter|product|data|software|frontend|backend|fullstack|full[- ]stack)\b/.test(
      t,
    ) || /\((m\/w\/d|f\/m\/d|m\/f\/d|w\/m\/d)\)/i.test(text)
  );
}

function matchRole(text: string): string | undefined {
  const roleFollowUp =
    text.match(/\b(?:this is|it'?s|here'?s)\s+(?:the\s+)?role\s*[:\-–]?\s*(.+)$/i) ??
    text.match(/\b(?:the\s+)?role\s*(?:is|:)\s*(.+)$/i) ??
    text.match(/\b(?:position|title)\s*(?:is|:)\s*(.+)$/i) ??
    text.match(/\bfor\s+(?:the\s+)?(?:role|position)\s+(.+)$/i);
  if (roleFollowUp?.[1]) return cleanRole(roleFollowUp[1]);

  const positionOf = text.match(/\bposition\s+of\s+([^\n.]+)/i);
  if (positionOf?.[1] && looksLikeJobTitle(positionOf[1])) return cleanRole(positionOf[1]);

  const withCompany = text.match(/(?:for|as)\s+(?:(?:a|an|the)\s+)?([^,.]+?)\s+(?:(?:position|role|title)\s+)?(?:at|with)\b/i);
  if (withCompany?.[1]) return cleanRole(withCompany[1]);

  // "I applied at Siemens as data analyst" / "add application at Spotify as Data Engineer"
  const asRole =
    text.match(/\bapplied\s+(?:here|to|at|in)\s+.+?\s+as\s+(?:(?:a|an|the)\s+)?(.+)$/i) ??
    text.match(/\b(?:add|create|track|log|save)\b.{0,40}\bat\s+.+?\s+as\s+(?:(?:a|an|the)\s+)?(.+)$/i);
  if (asRole?.[1]) {
    const role = cleanRole(asRole[1]);
    if (role) return role;
  }

  // "i applied for Analytics Engineer (m/w/d)" — role only, company comes next turn
  const appliedForOnly = text.match(/\bapplied\s+for\s+(?:(?:a|an|the)\s+)?(.+)$/i);
  if (appliedForOnly?.[1]) {
    const role = cleanRole(appliedForOnly[1]);
    if (role && looksLikeJobTitle(role)) return role;
  }
  return undefined;
}

/** True when the user is filling in company/role after a partial create. */
export function isCreateApplicationFollowUp(text: string): boolean {
  const t = text.toLowerCase().trim();
  if (!t) return false;
  // Long pasted emails must not count as create follow-ups ("for the position of …").
  if (t.length > 180 || looksLikeRejectionLetter(text) || looksLikeApplicationConfirmationLetter(text)) return false;
  return (
    /\b(this is|it'?s|here'?s)\s+(the\s+)?(role|position|title|company)\b/.test(t) ||
    /\b(role|position|title|company)\s*(is|:)\b/.test(t) ||
    /\bfor\s+(the\s+)?(role|position)\b/.test(t)
  );
}

/** Explicit create/add only — never volume questions or “or i just applied”. */
export function isCreateApplicationCommand(text: string, opts?: { hasFreshLastAnswer?: boolean }): boolean {
  if (!isStrictCreateApplicationCommand(text)) return false;
  if (opts?.hasFreshLastAnswer) {
    // With a fresh analytic answer, require a named company (Capitalized or known).
    const company = matchCompany(text);
    if (!company) return false;
  }
  return true;
}

/** Pasted recruiting rejection letter (local handling — never treat as create-app). */
export function looksLikeRejectionLetter(text: string): boolean {
  const t = text.toLowerCase();
  if (t.length < 120) return false;
  const rejectionCue =
    /\b(regret to inform|we regret|unfortunately|not moving forward|other candidates|will not be (moving|progressing)|focusing on other candidates|decided to proceed with other|do not wish to proceed)\b/.test(
      t,
    ) || (/\breject/.test(t) && /\bapplication\b/.test(t));
  const letterCue =
    /\b(dear|hi |hello |best regards|kind regards|recruiting team|thank you for (your |the )?(time|interest|application))\b/.test(t) ||
    /\bposition of\b/.test(t);
  return rejectionCue && letterCue;
}

/** Application received / acknowledgment email (local — not cloud). */
export function looksLikeApplicationConfirmationLetter(text: string): boolean {
  if (looksLikeRejectionLetter(text)) return false;
  const t = text.toLowerCase();
  if (t.length < 100) return false;
  const confirmCue =
    /\bthank you for your application\b/.test(t) ||
    /\bwhile we review your application\b/.test(t) ||
    /\brecruiter will be in touch\b/.test(t) ||
    (/\bthank you for (your )?(interest|application)\b/.test(t) &&
      /\b(appl(?:y|ying|ication)|open position|review your application)\b/.test(t)) ||
    (/\bthank you for (your )?application\b/.test(t) &&
      /\b(reviewing|assessing|received applications|be patient|will inform you|our decision|documents are recorded)\b/.test(t)) ||
    (/\bapplying for the open position\b/.test(t) && /\b(dear|hello|regards|talent acquisition)\b/.test(t));
  const letterCue = /\b(dear|hi |hello |regards|career team|recruiting|talent acquisition)\b/.test(t);
  return confirmCue && letterCue;
}

/** Role from rejection/offer letters: "position of Data Engineer (m/f/d)". */
export function extractRoleFromLetter(text: string): string | undefined {
  const m =
    text.match(/\b(?:open\s+)?position\s+of\s+([^\n]+?)(?:\s*[.!]|\s+At\s+[A-Z]|\s+Although|\s+We\b|\s+While\b|$)/) ??
    text.match(/\bapplying for the (?:open\s+)?position\s+of\s+([^\n.]+)/i) ??
    text.match(/\bfor\s+the\s+(?:position|role)\s+(?:of\s+)?([^\n.]+?)(?:\s*[.:,]|\s+Although|\s+We\b|$)/i);
  if (m?.[1]) return cleanRole(m[1]);
  return matchRole(text);
}

function parseStatus(text: string): { status: AppStatus; result?: "pending" | "pass" | "fail" } | null {
  const t = text.toLowerCase();
  if (/\boffer\b/.test(t)) return { status: "offer", result: "pass" };
  if (/\breject|declin|unfortunately|not moving forward\b/.test(t)) return { status: "rejected", result: "fail" };
  if (/\bwithdr(e|a)w/.test(t)) return { status: "withdrawn", result: "fail" };
  if (/\binterview|passed first interview|next round|second round\b/.test(t)) return { status: "interviewing", result: "pass" };
  if (/\bapplied\b/.test(t)) return { status: "applied", result: "pending" };
  return null;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** Convert "4:00 PM" / "16:00" → "16:00". */
export function normalizeClockTime(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || mm > 59) return null;
  const ap = (m[3] || "").toLowerCase();
  if (ap === "pm" && hh < 12) hh += 12;
  if (ap === "am" && hh === 12) hh = 0;
  if (hh > 23) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export interface InterviewScheduleExtract {
  date: string;
  time: string;
  endTime: string;
  durationMinutes: number | null;
  /** Local wall-clock datetime for the tracker form: YYYY-MM-DDTHH:mm:00 */
  scheduledAt: string;
}

/** Berlin wall-clock offset minutes east of UTC for a calendar day (CET/CEST). */
function berlinOffsetMinutes(year: number, month: number, day: number): number {
  // Approximate EU DST: last Sunday of March 01:00 UTC → last Sunday of October 01:00 UTC.
  const lastSun = (y: number, m: number) => {
    const d = new Date(Date.UTC(y, m, 0));
    d.setUTCDate(d.getUTCDate() - d.getUTCDay());
    return d.getUTCDate();
  };
  const marchLast = lastSun(year, 3);
  const octLast = lastSun(year, 10);
  const ymd = year * 10000 + month * 100 + day;
  const dstStart = year * 10000 + 3 * 100 + marchLast;
  const dstEnd = year * 10000 + 10 * 100 + octLast;
  return ymd >= dstStart && ymd < dstEnd ? 120 : 60;
}

/** chrono-node fallback (en + de only) when regexes miss casual dates. Berlin wall-clock. */
function extractScheduleWithChrono(clean: string, now = new Date()): InterviewScheduleExtract | null {
  const offset = berlinOffsetMinutes(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const ref = new chronoEn.ReferenceWithTimezone(now, offset);
  const hits = [...chronoEn.casual.parse(clean, ref), ...chronoDe.casual.parse(clean, ref)];
  const hit = hits[0];
  if (!hit?.start) return null;
  const y = hit.start.get("year");
  const mo = hit.start.get("month");
  const d = hit.start.get("day");
  const h = hit.start.get("hour");
  const mi = hit.start.get("minute") ?? 0;
  if (y == null || mo == null || d == null || h == null) return null;
  const date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const time = `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
  let endTime = "";
  let durationMinutes: number | null = null;
  if (hit.end) {
    const eh = hit.end.get("hour");
    const em = hit.end.get("minute") ?? 0;
    if (eh != null) {
      endTime = `${String(eh).padStart(2, "0")}:${String(em).padStart(2, "0")}`;
      const mins = eh * 60 + em - (h * 60 + mi);
      if (mins > 0 && mins <= 12 * 60) durationMinutes = mins;
    }
  }
  return { date, time, endTime, durationMinutes, scheduledAt: `${date}T${time}:00` };
}

/** Pull interview date/time/duration from recruiter wording like "Thursday, November 26th, 2026, from 4:00 PM to 4:45 PM". */
export function extractInterviewSchedule(text: string, now = new Date()): InterviewScheduleExtract | null {
  const clean = text.replace(/\s+/g, " ").trim();

  let date = "";
  const iso = clean.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) {
    date = iso[1];
  } else {
    const named = clean.match(
      /\b(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i,
    );
    if (named) {
      const month = MONTHS[named[1].toLowerCase()];
      const day = Number(named[2]);
      const year = named[3] ? Number(named[3]) : now.getFullYear();
      if (month && day >= 1 && day <= 31) {
        date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
    } else {
      const dmy = clean.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/);
      if (dmy) date = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    }
  }

  const range = clean.match(
    /\bfrom\s+(\d{1,2}:\d{2}\s*(?:am|pm)?)\s*(?:to|-|–|—)\s*(\d{1,2}:\d{2}\s*(?:am|pm)?)\b/i,
  );
  const single = clean.match(/\b(?:at|um)?\s*(\d{1,2}:\d{2}\s*(?:am|pm)?)\b/i);
  const startRaw = range?.[1] || single?.[1] || "";
  const endRaw = range?.[2] || "";
  const time = startRaw ? normalizeClockTime(startRaw) : null;

  if (date && time) {
    const endTime = endRaw ? normalizeClockTime(endRaw) || "" : "";
    let durationMinutes: number | null = null;
    if (endTime) {
      const [sh, sm] = time.split(":").map(Number);
      const [eh, em] = endTime.split(":").map(Number);
      const mins = eh * 60 + em - (sh * 60 + sm);
      if (mins > 0 && mins <= 12 * 60) durationMinutes = mins;
    } else {
      const dur = clean.match(/\b(\d{1,3})\s*(?:min(?:utes?)?|mins?)\b/i);
      if (dur) durationMinutes = Number(dur[1]);
    }
    return {
      date,
      time,
      endTime,
      durationMinutes,
      scheduledAt: `${date}T${time}:00`,
    };
  }

  // Phase 7: chrono-node en + de only for casual schedule wording — never mutation
  // "change date from … to …" (those keep their own parsers).
  const casual =
    /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|übermorgen|morgen|nächste[nr]?|next)\b/i.test(
      clean,
    ) ||
    /\b(mon|tue|wed|thu|fri|sat|sun)\b/i.test(clean) ||
    /\b\d{1,2}\s*(am|pm)\b/i.test(clean) ||
    /\bum\s+\d{1,2}(?::\d{2})?\s*uhr\b/i.test(clean);
  if (!casual || /\b(change|update|move|from)\b.+\bto\b/i.test(clean)) return null;

  return extractScheduleWithChrono(clean, now);
}

export function parseInterviewMessage(text: string): ParsedInterviewMessage {
  const clean = stripPromptInjection(text);
  const t = clean.toLowerCase();
  const schedule = extractInterviewSchedule(clean);
  const tzMatch = clean.match(/\b(utc[+\-]\d{1,2}|cet|cest|gmt[+\-]\d{1,2}|eet|est|pst)\b/i);
  const urlMatch = clean.match(/https?:\/\/\S+/i);

  let kind: ParsedInterviewMessage["kind"] = "other";
  if (/\binterview\b/.test(t) && /\binvite|would like to invite|schedule|available|delighted to invite|appointment\b/.test(t)) kind = "invite";
  if (/\breschedul|move .* interview\b/.test(t)) kind = "reschedule";
  if (/\bcancel(l)?ed?\b/.test(t) && /\binterview\b/.test(t)) kind = "cancel";
  if (/\bunfortunately|regret|not moving forward|reject/.test(t) || looksLikeRejectionLetter(clean)) kind = "rejection";

  return {
    kind,
    company: matchCompany(clean),
    role: extractRoleFromLetter(clean) ?? matchRole(clean),
    date: schedule?.date,
    time: schedule?.time,
    timezone: tzMatch?.[1],
    meetingUrl: urlMatch?.[0],
    format: /\bzoom|meet|teams|onsite|phone\b/i.exec(clean)?.[0],
    notes: clean,
  };
}

function planInterviewLookup(text: string, t: string): AssistantAction | null {
  const mentionsInterview =
    /\binterviews?\b/.test(t) ||
    /\brecruiters?\b/.test(t) ||
    /\b(meeting|meet|scheduled|coming up|appointment)\b/.test(t);
  if (!mentionsInterview && !/\bwhen is my next\b/.test(t)) return null;

  // Exclude create / status-change / paste-letter intents.
  if (/\b(i (just )?applied|create application|add (an )?application)\b/.test(t)) return null;
  // Move/reschedule is an update (ask for the new date), not a this-month list.
  if (/\b(moved|rescheduled|verschoben|verlegt|fix the date|change the date)\b/i.test(t)) return null;
  if (looksLikeRejectionLetter(text) || looksLikeApplicationConfirmationLetter(text)) return null;
  if (looksLikePastedLongLetter(text)) return null;

  const company = matchCompany(text);
  const stepHint =
    text.match(/\b(technical|hr|initial|first|second|third|final|screening|assessment)\s+interviews?\b/i)?.[1] ||
    text.match(/\b(technical|hr|screening|assessment)\b/i)?.[1] ||
    undefined;

  const wantsNextOnly =
    /\b(what('?s| is)|when is|when'?s)\s+(my\s+)?next\s+(?:\w+\s+){0,2}interview\b/.test(t) ||
    /\bmy next\s+(?:\w+\s+){0,2}interview\b/.test(t) ||
    (/\bnext\s+(?:\w+\s+){0,2}interview\b/.test(t) && !/\b(week|month|upcoming|all|any|have)\b/.test(t));

  const wantsWeek =
    /\bnext week\b/.test(t) ||
    /\bthis coming week\b/.test(t) ||
    /\binterviews?\s+(do i |i )?have\s+next week\b/.test(t) ||
    /\bwhich interviews?\b.*\bnext week\b/.test(t) ||
    /\bwhat interviews?\b.*\bnext week\b/.test(t);

  const wantsMonth = /\b(this|next)\s+month\b/.test(t) || /\bcoming month\b/.test(t);

  const wantsList =
    wantsWeek ||
    wantsMonth ||
    /\b(upcoming|scheduled|coming up)\b/.test(t) ||
    /\b(show|list|which)\b.*\binterviews?\b/.test(t) ||
    /\bwhat interviews?\b/.test(t) ||
    /\binterviews?\s+(do i|i)\s+have\b/.test(t) ||
    /\bdo i have (any |an )?interviews?\b/.test(t) ||
    /\bam i meeting\b/.test(t) ||
    /\banything (scheduled|coming up)\b/.test(t) ||
    /\bscheduled with\b/.test(t);

  // Singular “next interview” wins over broader list patterns.
  if (wantsNextOnly && !wantsWeek && !wantsMonth) {
    return {
      id: id(),
      type: "GET_NEXT_INTERVIEW",
      sourceText: text,
      requiresConfirmation: false,
      company: company || undefined,
      stepNameHint: stepHint,
    };
  }

  if (wantsList) {
    const window = wantsWeek ? "next_week" : wantsMonth ? "this_month" : "upcoming";
    return {
      id: id(),
      type: "GET_INTERVIEWS",
      sourceText: text,
      requiresConfirmation: false,
      window,
      company: company || undefined,
      stepNameHint: stepHint,
    };
  }

  return null;
}

function looksLikePastedLongLetter(text: string): boolean {
  return text.trim().length >= 140 && /\b(dear|best regards|kind regards|talent acquisition)\b/i.test(text);
}

export function planActionFromText(input: string): AssistantAction | null {
  const text = stripPromptInjection(input);
  const t = text.toLowerCase();
  const temporary = /\btoday\b|\btemporar(y|ily)\b|\bfor now\b/.test(t);

  if (/\bshow (my )?(search )?filters|what are my filters|current preferences\b/.test(t)) {
    return { id: id(), type: "GET_SEARCH_FILTERS", sourceText: text, requiresConfirmation: false };
  }
  if (/\breset (my )?(search )?filters|clear (my )?filters\b/.test(t)) {
    return { id: id(), type: "RESET_SEARCH_FILTERS", sourceText: text, requiresConfirmation: !temporary, temporary };
  }
  if (/\binclude consulting again\b/.test(t)) {
    return { id: id(), type: "UPDATE_SEARCH_FILTERS", sourceText: text, requiresConfirmation: false, temporary, patch: { companiesExclude: [] } };
  }
  if (/\bdon'?t want .*consulting|exclude consulting|remove consulting\b/.test(t)) {
    return { id: id(), type: "UPDATE_SEARCH_FILTERS", sourceText: text, requiresConfirmation: false, temporary, patch: { companiesExclude: ["consulting"] } };
  }
  if (/\bonly show remote|remote only\b/.test(t)) {
    return { id: id(), type: "UPDATE_SEARCH_FILTERS", sourceText: text, requiresConfirmation: false, temporary, patch: { remotePreference: "only" } };
  }
  if (/\bopen to relocation\b/.test(t)) {
    return { id: id(), type: "UPDATE_SEARCH_FILTERS", sourceText: text, requiresConfirmation: false, temporary, patch: { cities: [] } };
  }
  if (/\bexclude companies i'?ve already applied\b/.test(t)) {
    return { id: id(), type: "UPDATE_SEARCH_FILTERS", sourceText: text, requiresConfirmation: false, temporary, patch: { companiesExclude: ["@applied_companies"] } };
  }
  const cityMatch = text.match(/\b(include|add)\s+([A-Za-z ]+)\s+and\s+([A-Za-z ]+)\b/i);
  if (cityMatch && /\bmunich|berlin|hamburg|frankfurt|vienna|amsterdam|paris\b/i.test(text)) {
    return {
      id: id(),
      type: "UPDATE_SEARCH_FILTERS",
      sourceText: text,
      requiresConfirmation: false,
      temporary,
      patch: { cities: [cityMatch[2].trim(), cityMatch[3].trim()] },
    };
  }

  // Interview schedule lookups — stay local (never cloud).
  const interviewLookup = planInterviewLookup(text, t);
  if (interviewLookup) return interviewLookup;
  // Pasted recruiting letters are handled by orchestrator flows — never misread as "list positions".
  if (looksLikeRejectionLetter(text) || looksLikeApplicationConfirmationLetter(text)) {
    return null;
  }
  // Short user asks only — "apply" must be a whole word (not "applying for the open position").
  if (
    text.length < 180 &&
    (/\b(list|positions?|jobs?|roles?).{0,40}\b(to apply|to apply for|apply)\b/.test(t) ||
      /\b(to apply|apply)\b.{0,30}\b(list|positions?|jobs?|roles?)\b/.test(t) ||
      /\b(new positions|open positions|positions in my (list|feed)|jobs in my (list|feed)|what('?s| is) in my (list|feed)|show (me )?(my )?(open |new )?positions)\b/.test(
        t,
      ))
  ) {
    return { id: id(), type: "GET_OPEN_POSITIONS", sourceText: text, requiresConfirmation: false };
  }
  if (
    /\b(fit(s)? me better|suit(s)? me better|better fit|best fit|best match|suits? me|fit me|which (position|job|role|ones?).{0,30}(fit|suit|match)|compare (my )?(jobs|positions|roles)|missing skills?|skills? (are )?missing|gaps?)\b/.test(
      t,
    ) ||
    /^(overall|in general|all (of )?them|across (all )?(positions?|jobs?|roles?))\b/.test(t)
  ) {
    return { id: id(), type: "COMPARE_FIT_LOCAL", sourceText: text, requiresConfirmation: false };
  }
  // Application status lists / overview for every tracker status (pre_applied → withdrawn).
  const statusList = planApplicationStatusList(text);
  if (statusList) return statusList;
  if (isCreateApplicationCommand(text) || isCreateApplicationFollowUp(t)) {
    const companyRaw = matchCompany(text) ?? "";
    const split = companyRaw ? splitCompanyAsRole(companyRaw) : { company: "", role: undefined };
    const role = matchRole(text) ?? split.role ?? "";
    return {
      id: id(),
      type: "CREATE_APPLICATION",
      sourceText: text,
      requiresConfirmation: false,
      company: split.company || companyRaw,
      role,
      positionUrl: text.match(/https?:\/\/\S+/i)?.[0] ?? "",
      appliedOn: todayIso(),
      // Chat create command is an event (sourceText), not a user note about the application.
      notes: "",
    };
  }

  if (
    (/\bwhat happened\b/.test(t) && /\bat\b/.test(t)) ||
    (/\b(status|what happened|details)\b/.test(t) && /\b(application|app|company|there|that|this)\b/.test(t)) ||
    /\b(status (for|of)|what('?s| is) the status)\b/.test(t) ||
    /\bwhen (is|was|'?s)?\s*(the |my |this |that )?(interview|hr interview|next interview)\b/.test(t) ||
    /\band status\b|\bstatus there\b|\bwhen interview\b/.test(t) ||
    isAppliedDateQuestion(t) ||
    isContextualFollowUp(t)
  ) {
    return {
      id: id(),
      type: "GET_APPLICATION_DETAILS",
      sourceText: text,
      requiresConfirmation: false,
      company: matchCompany(text) ?? "",
    };
  }

  const status = parseStatus(text);
  // Require clear update intent — bare "status" / "interview" questions are lookups, not updates.
  // "I've been rejected from X" / "X rejected me" count as status reports (not Follow-up timing).
  const wantsStatusChange =
    !!status &&
    (/\b(move|update|set|change|received|passed|withdrew|withdraw)\b/.test(t) ||
      (/\b(reject(?:ed|ion)?|offer)\b/.test(t) && !/\bwhen\b|\bwhat\b|\bstatus (for|of|there)\b/.test(t)));
  if (status && wantsStatusChange) {
    return {
      id: id(),
      type: "UPDATE_APPLICATION_STATUS",
      sourceText: text,
      requiresConfirmation: false,
      company: matchCompany(text),
      role: matchRole(text),
      status: status.status,
      result: status.result,
      date: todayIso(),
    };
  }

  const parsedMsg = parseInterviewMessage(text);
  // Reschedules update an existing step via mutation intent — never ADD a duplicate.
  if (parsedMsg.kind === "reschedule") {
    return null;
  }
  if (parsedMsg.kind === "invite") {
    const schedule = extractInterviewSchedule(text);
    const stage =
      text.match(/\b((?:initial|first|second|third|final|hr|technical|tech|screening)\s+interview)\b/i)?.[1] || "Interview";
    return {
      id: id(),
      type: "ADD_INTERVIEW",
      sourceText: text,
      requiresConfirmation: false,
      company: parsedMsg.company,
      role: parsedMsg.role,
      stepName: stage.replace(/\b\w/g, (c) => c.toUpperCase()),
      scheduledAt: schedule?.scheduledAt || (parsedMsg.date ? `${parsedMsg.date}T${parsedMsg.time || "09:00"}:00` : null),
      durationMinutes: schedule?.durationMinutes ?? null,
      meetingUrl: parsedMsg.meetingUrl,
      withPeople: "",
      notes: parsedMsg.notes,
    };
  }
  if (parsedMsg.kind === "rejection") {
    // Full pasted letters use the orchestrator Yes/No flow — not an immediate status write.
    if (looksLikeRejectionLetter(text)) return null;
    return {
      id: id(),
      type: "PROCESS_REJECTION_MESSAGE",
      sourceText: text,
      requiresConfirmation: false,
      company: parsedMsg.company,
      role: parsedMsg.role,
      date: todayIso(),
      notes: parsedMsg.notes,
    };
  }
  return null;
}
