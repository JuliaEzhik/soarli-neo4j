/** Light on-device normalisation for NL scoring (no network). */

const CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bi['']m\b/g, "i am"],
  [/\bi['']ve\b/g, "i have"],
  [/\bi['']ll\b/g, "i will"],
  [/\bi['']d\b/g, "i would"],
  [/\bdon['']t\b/g, "do not"],
  [/\bdoesn['']t\b/g, "does not"],
  [/\bdidn['']t\b/g, "did not"],
  [/\bcan['']t\b/g, "cannot"],
  [/\bwont\b/g, "will not"],
  [/\bwon['']t\b/g, "will not"],
  [/\bisn['']t\b/g, "is not"],
  [/\baren['']t\b/g, "are not"],
  [/\bhaven['']t\b/g, "have not"],
  [/\bhasn['']t\b/g, "has not"],
  [/\bwhat['']s\b/g, "what is"],
  [/\bit['']s\b/g, "it is"],
  [/\blet['']s\b/g, "let us"],
];

const FOLD: Record<string, string> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  ß: "ss",
  á: "a",
  à: "a",
  â: "a",
  é: "e",
  è: "e",
  ê: "e",
  í: "i",
  ó: "o",
  ú: "u",
};

/** Collapse heyyy → hey, sooooo → so (keep first 2 of a run). */
function collapseRepeats(s: string): string {
  return s.replace(/(.)\1{2,}/g, "$1$1");
}

function foldChar(ch: string): string {
  return FOLD[ch] ?? ch;
}

export function normalizeText(raw: string): string {
  let s = raw.normalize("NFC").toLowerCase().replace(/[’`]/g, "'");
  for (const [re, to] of CONTRACTIONS) s = s.replace(re, to);
  s = [...s].map(foldChar).join("");
  // Keep letters, digits, spaces; drop emoji/punctuation (signals are word-based).
  s = s.replace(/[^\p{L}\p{N}\s]+/gu, " ");
  s = collapseRepeats(s).replace(/\s+/g, " ").trim();
  return s;
}

export function tokenize(raw: string): string[] {
  const n = normalizeText(raw);
  return n ? n.split(" ") : [];
}

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

/** True if `needle` appears as a whole word/phrase in tokens (boundaries on both sides). */
export function phraseInTokens(tokens: string[], phrase: string): boolean {
  const parts = normalizeText(phrase).split(" ").filter(Boolean);
  if (!parts.length || parts.length > tokens.length) return false;
  outer: for (let i = 0; i <= tokens.length - parts.length; i++) {
    for (let k = 0; k < parts.length; k++) {
      const t = tokens[i + k];
      const p = parts[k];
      if (t === p) continue;
      // Typo tolerance: edit distance ≤ 1 only when both words are long enough
      // (avoids chase↔case, jobs↔job false friends).
      if (p.length >= 5 && t.length >= 5 && editDistance(t, p) <= 1) continue;
      continue outer;
    }
    return true;
  }
  return false;
}

/** allOf within an optional token window (default: whole utterance). */
export function allPhrasesInTokens(tokens: string[], phrases: string[], window?: number): boolean {
  if (!phrases.length) return false;
  if (window === undefined || window <= 0 || window >= tokens.length) {
    return phrases.every((p) => phraseInTokens(tokens, p));
  }
  for (let start = 0; start < tokens.length; start++) {
    const slice = tokens.slice(start, start + window);
    if (phrases.every((p) => phraseInTokens(slice, p))) return true;
  }
  return false;
}
