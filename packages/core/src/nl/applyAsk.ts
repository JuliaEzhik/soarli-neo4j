/** "Which jobs can I apply for?", "where should I apply?", "what positions fit me?", "welche Stellen passen zu mir?" */
export const APPLY_ASK =
  /\b(?:can|could|should|may|might|shall)\s+i\s+(?:apply|go for)\b|\bi\s+(?:can|could|should)\s+apply\b|\bwhere\s+(?:can|should|to)\s+(?:i\s+)?apply\b|\b(?:fit|fits|suit|suits|match|matches)\s+(?:me|my\s+(?:cv|profile|skills|background))\b|\bworth applying\b|\bkann ich mich bewerben\b|\b(?:ich\s+)?(?:mich\s+)?bewerben\s+kann\b|\bkann ich mich\b[^?]*\bbewerben\b|\bpassen?\s+(?:zu\s+mir|am\s+besten)\b|\bwo\s+(?:soll|kann)\s+ich\s+mich\s+bewerben\b/i;

export function asksWhereToApply(raw: string): boolean {
  return APPLY_ASK.test(raw);
}
