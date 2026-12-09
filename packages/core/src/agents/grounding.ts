/**
 * "Never invent data" guards for generated text. Models may rephrase; they may not add numbers
 * or quotes that the user never wrote.
 */

export const NUMBER_PLACEHOLDER = "[add your real number]";

const NUMBER = /(?<![\w[])\d[\d.,]*(?:\s?%|\s?k\b|\s?x\b)?/gi;

function digitsOf(s: string): string {
  return s.replace(/[^\d]/g, "");
}

/** Replace numbers in `output` that appear in none of `sources` with a placeholder. */
export function guardInventedNumbers(output: string, sources: string[]): { text: string; replaced: string[] } {
  const known = new Set<string>();
  for (const src of sources) for (const m of src.match(NUMBER) ?? []) known.add(digitsOf(m));
  const replaced: string[] = [];
  const text = output.replace(NUMBER, (m) => {
    const d = digitsOf(m);
    if (!d || known.has(d)) return m;
    replaced.push(m.trim());
    return NUMBER_PLACEHOLDER;
  });
  return { text, replaced };
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[“”„"«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when `quote` (≥ 8 chars) literally appears in `source` (case/whitespace-insensitive). */
export function quoteInSource(quote: string, source: string): boolean {
  const q = norm(quote).replace(/^["'.\s]+|["'.\s]+$/g, "");
  return q.length >= 8 && norm(source).includes(q);
}

/** The sentence of `source` that contains `match` — used as verbatim evidence. */
export function sentenceAround(source: string, index: number, maxLen = 220): string {
  const before = source.slice(0, index);
  const start = Math.max(before.lastIndexOf(". "), before.lastIndexOf("\n"), before.lastIndexOf("! "), before.lastIndexOf("? ")) + 1;
  const rest = source.slice(index);
  const endRel = rest.search(/[.!?](\s|$)|\n/);
  const end = endRel < 0 ? source.length : index + endRel + 1;
  const s = source.slice(start, end).trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1).trimEnd()}…` : s;
}
