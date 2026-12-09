import { extractSkills } from "./skills.ts";
import type { ContractType, GermanLevel, HrContact, ParsedJob, RemoteMode, Seniority } from "./types.ts";

export const GERMAN_CITIES = [
  "Berlin",
  "Munich",
  "München",
  "Hamburg",
  "Frankfurt",
  "Cologne",
  "Köln",
  "Stuttgart",
  "Düsseldorf",
  "Leipzig",
  "Dresden",
  "Nuremberg",
  "Nürnberg",
  "Hannover",
  "Bremen",
  "Karlsruhe",
  "Mannheim",
  "Bonn",
  "Essen",
  "Dortmund",
  "Potsdam",
  "Heidelberg",
  "Freiburg",
  "Aachen",
  "Münster",
];

const CITY_ALIASES: Record<string, string> = { münchen: "Munich", köln: "Cologne", nürnberg: "Nuremberg" };

export function canonicalCity(city: string): string {
  const c = city.trim();
  return CITY_ALIASES[c.toLowerCase()] ?? c;
}

export function detectContractType(text: string): ContractType {
  const t = text.toLowerCase();
  if (/werkstudent|working student/.test(t)) return "working_student";
  if (/\bintern(ship)?\b|praktikum/.test(t)) return "internship";
  if (/freelanc|contractor\b|freiberuf/.test(t)) return "freelance";
  if (
    /fixed[- ]term|befristet|temporary contract|maternity cover|elternzeitvertretung|\d+[- ]month contract|limited to \d+ months/.test(
      t,
    ) &&
    !/unbefristet/.test(t)
  )
    return "fixed_term";
  if (/permanent|unbefristet|full[- ]time|festanstellung|vollzeit/.test(t)) return "permanent";
  return "unknown";
}

const LEVELS: GermanLevel[] = ["none", "A1", "A2", "B1", "B2", "C1", "C2", "native"];

export function germanLevelRank(level: GermanLevel): number {
  return LEVELS.indexOf(level);
}

export function detectGermanLevel(text: string): GermanLevel {
  const t = text.replace(/\s+/g, " ");
  const cefr = t.match(/(?:german|deutsch)[^.\n]{0,60}?\b([ABC][12])\b|\b([ABC][12])\b[^.\n]{0,30}?(?:german|deutsch)/i);
  if (cefr) return (cefr[1] || cefr[2]).toUpperCase() as GermanLevel;
  if (/(native|mother tongue|muttersprach)[^.\n]{0,30}(german|deutsch)|(german|deutsch)[^.\n]{0,30}(native|muttersprach)/i.test(t))
    return "native";
  if (/(german|deutsch)[^.]{0,40}(a plus|nice to have|an advantage|not required|von vorteil|wünschenswert|ein plus)/i.test(t)) return "none";
  if (/(fluent|business[- ]fluent|verhandlungssicher|fließend|excellent)[^.\n]{0,30}(german|deutsch)|(german|deutsch)[^.\n]{0,25}(fluent|verhandlungssicher|fließend)/i.test(t))
    return "C1";
  if (/(good|solid|very good|sehr gute|gute) (knowledge of |command of )?(german|deutsch)/i.test(t)) return "B2";
  return "none";
}

export function detectLanguage(text: string): "en" | "de" | "other" {
  const words = text.toLowerCase().match(/\b[a-zäöüß]+\b/g) ?? [];
  if (!words.length) return "other";
  const de = new Set(["und", "die", "der", "das", "wir", "sie", "mit", "für", "ist", "auf", "eine", "bei", "deine", "dein", "du"]);
  const en = new Set(["and", "the", "we", "you", "with", "for", "is", "on", "our", "your", "are", "to", "of"]);
  let d = 0;
  let e = 0;
  for (const w of words) {
    if (de.has(w)) d++;
    else if (en.has(w)) e++;
  }
  if (d === 0 && e === 0) return "other";
  return d > e ? "de" : "en";
}

export function detectSeniority(text: string): Seniority {
  const t = text.toLowerCase();
  if (/\b(head of|lead|principal)\b/.test(t)) return "lead";
  if (/\bstaff\b/.test(t)) return "staff";
  if (/\bsenior\b|\bsr\.?\b/.test(t)) return "senior";
  if (/\bjunior\b|\bjr\.?\b|entry[- ]level|graduate/.test(t)) return "junior";
  if (/\bmid[- ]?level\b|\bmedior\b|\b[2-4]\+? years\b/.test(t)) return "mid";
  return "unknown";
}

export function detectRemote(text: string): RemoteMode {
  const t = text.toLowerCase();
  if (/fully remote|remote[- ]first|100% remote|remote \(germany\)|remote in germany/.test(t)) return "remote";
  if (/hybrid/.test(t)) return "hybrid";
  if (/on[- ]?site|in the office|vor ort/.test(t)) return "onsite";
  if (/\bremote\b/.test(t)) return "remote";
  return "unknown";
}

function parseAmount(raw: string, k?: string): number {
  const n = Number(raw.replace(/[.,\s](?=\d{3}\b)/g, "").replace(",", "."));
  if (!Number.isFinite(n)) return 0;
  return k ? Math.round(n * 1000) : Math.round(n);
}

export function detectSalary(text: string): { min: number; max: number; currency: string } {
  const re =
    /(€|eur|euro)?\s?(\d{2,3}(?:[.,\s]\d{3})?)\s?(k)?\s?(?:€|eur)?\s?(?:-|–|to|bis)\s?(€|eur)?\s?(\d{2,3}(?:[.,\s]\d{3})?)\s?(k)?\s?(€|eur|euro)?/i;
  const m = text.match(re);
  if (m && (m[1] || m[4] || m[7] || m[3] || m[6])) {
    let min = parseAmount(m[2], m[3] || m[6]);
    let max = parseAmount(m[5], m[6] || m[3]);
    if (min < 1000) min *= 1000;
    if (max < 1000) max *= 1000;
    if (min > 10000 && max >= min) return { min, max, currency: "EUR" };
  }
  const single = text.match(/(?:from|ab|starting at|min(?:imum)?\.?)\s?(€|eur)?\s?(\d{2,3}(?:[.,\s]\d{3})?)\s?(k)?\s?(€|eur)?/i);
  if (single && (single[1] || single[3] || single[4])) {
    let v = parseAmount(single[2], single[3]);
    if (v < 1000) v *= 1000;
    if (v > 10000) return { min: v, max: 0, currency: "EUR" };
  }
  return { min: 0, max: 0, currency: "" };
}

export function detectVisa(text: string): "yes" | "no" | "unknown" {
  const t = text.toLowerCase();
  if (/(no|not|unable to|cannot|can't) (offer |provide )?(visa )?sponsor/.test(t) || /must (already )?have (a valid )?(eu )?work permit|eu citizenship required/.test(t))
    return "no";
  if (/visa sponsorship|relocation support|we sponsor visas|blue card support/.test(t)) return "yes";
  return "unknown";
}

/**
 * Only extracts a contact that is literally written in the posting
 * ("Your contact: Jane Doe, Talent Acquisition"), never guesses.
 */
export function detectHrContact(text: string): HrContact | null {
  const prefix = text.match(/(?:your contact(?: person)?|contact person|ansprechpartner(?:in)?|your recruiter|questions\? (?:reach out to|contact))\s*(?:is\s*)?[:\-–]?\s*/i);
  if (prefix?.index === undefined) return null;
  const rest = text.slice(prefix.index + prefix[0].length);
  const m = rest.match(/^([A-ZÄÖÜ][a-zäöüß]+(?:[ -][A-ZÄÖÜ][a-zäöüß]+){1,2})(?:\s*[,(–-]\s*([^,)\n]{3,60}))?/);
  if (!m) return null;
  const url = text.match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[\w\-%]+\/?/i)?.[0] ?? "";
  const role = (m[2] ?? "").replace(/\s*[–-]?\s*https?:.*$/, "").trim().replace(/[).]+$/, "");
  return { name: m[1].trim(), role, url };
}

/** Deterministic, offline JD parser. Used when no on-device model is available. */
export function parseJobLocally(input: { title?: string; company?: string; location?: string; description: string }): ParsedJob {
  const full = `${input.title ?? ""}\n${input.description}`;
  const salary = detectSalary(full);
  const city = input.location || GERMAN_CITIES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(full)) || "";
  return {
    title: input.title ?? "",
    company: input.company ?? "",
    location: city,
    skills: extractSkills(full),
    seniority: detectSeniority(input.title || full),
    contractType: detectContractType(full),
    language: detectLanguage(input.description),
    germanLevel: detectGermanLevel(full),
    remote: detectRemote(full),
    salaryMin: salary.min,
    salaryMax: salary.max,
    salaryCurrency: salary.currency,
    visaSponsorship: detectVisa(full),
    hrContact: detectHrContact(input.description),
  };
}

