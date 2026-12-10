import { normalizeCompany } from "../agents/ids.ts";
import { normalizeText } from "./normalize.ts";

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

/**
 * Replace every known company name with spaces so industry words inside the
 * name ("Wattwagen Mobility", "Bytewald Software") cannot hijack analytics.
 */
export function maskCompanyMentions(text: string, companies: string[] = []): string {
  let out = text;
  for (const name of companies) {
    const words = normalizeCompany(name).split(" ").filter(Boolean);
    if (!words.length) continue;
    const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${words.map(esc).join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "giu");
    out = out.replace(re, " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

const SPECIALIST_COMMAND =
  /^(?:(?:please|bitte|can you|could you|help me|i need|i want|i'd like)\s+)*(?:(?:write|draft|compose|prepare|create|make|generate|schreib\w*|verfasse\w*|erstell\w*|entwirf\w*)\b.{0,40}\b(?:cover letters?|anschreiben|bewerbungsschreiben|motivation(?:al)? letters?|follow[- ]?up(?: e-?mails?| mails?| messages?)?|nachfass\w*|recruiter repl(?:y|ies)|repl(?:y|ies)|application answers?|thank[- ]you (?:e-?mail|note|message))|(?:cover letters?|anschreiben|bewerbungsschreiben)\s+(?:for|für|fuer|bei|at)\b|(?:follow up with|nachfassen bei|prepare me for (?:an? )?interview (?:at|with)|interview prep (?:for|at))\b)/i;

/** Explicit Writer / Follow-up / interview-prep commands — never treated as follow-ups. */
export function isSpecialistCommand(text: string): boolean {
  return SPECIALIST_COMMAND.test(text.trim());
}

const PASTED_LETTER = /^(dear|hi|hello|hallo|sehr geehrte|liebe[rs]?)\b[^\n]{0,80}[,\n]/i;
const REPORTS_REJECTION =
  /\bi(?:'ve|’ve|ve| have)?\s+been\s+rejected\b|\b(got|was)\s+rejected\b|\brejected\s+me\b|\brejected\s+(by|from)\b|\brejection\s+from\b|\b(said no|turned me down|hat mir abgesagt|went with someone else|passed on me)\b/i;

/** Long pasted recruiter mail (rather than a request about one). */
export function looksLikePastedLetter(text: string): boolean {
  const t = text.trim();
  return t.length > 160 && (PASTED_LETTER.test(t) || /\n\s*(best|kind) regards|mit freundlichen grüßen|viele grüße/i.test(t));
}

/**
 * Short status report: the user was rejected (not a pasted HR letter, not pattern analysis).
 * Insight questions are excluded here so Phase 6 classifyRejectionIntent stays the single insight source.
 */
export function reportsRejection(text: string): boolean {
  const t = text.trim();
  if (!REPORTS_REJECTION.test(t)) return false;
  // Questions about rejections are not status reports ("which companies rejected me?").
  if (
    /\?\s*$/.test(t) &&
    /^(?:which|who|how many|did|has|have|do|does|welche|wer|wie viele)\b/i.test(t) &&
    !/\bi(?:'ve|’ve|ve| have)?\s+been\s+rejected\b|\bi (got|was) rejected\b/i.test(t)
  ) {
    return false;
  }
  // Diagnosis questions that happen to contain "rejected" are not status reports.
  if (
    /\b(why|how|what|where|pattern|improve|fewer|holding)\b/i.test(t) &&
    !/\bi(?:'ve|’ve|ve| have)?\s+been\s+rejected\b|\bi (got|was) rejected\b|\b(said no|turned me down|hat mir abgesagt)\b/i.test(t)
  ) {
    return false;
  }
  return true;
}
