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
  // Diagnosis questions that happen to contain "rejected" are not status reports.
  if (
    /\b(why|how|what|where|pattern|improve|fewer|holding)\b/i.test(t) &&
    !/\bi(?:'ve|’ve|ve| have)?\s+been\s+rejected\b|\bi (got|was) rejected\b|\b(said no|turned me down|hat mir abgesagt)\b/i.test(t)
  ) {
    return false;
  }
  return true;
}
