import { detectLanguage } from "../parseLocal.ts";
import { CATEGORY_SKILLS } from "../scoring.ts";
import { extractSkills, normalizeSkill } from "../skills.ts";

/** One achievement bullet from the CV's experience section, with where it happened. */
export interface CvAchievement {
  text: string;
  role: string;
  employer: string;
  /** The job is the current one ("present" in the CV). */
  current: boolean;
}

const HEADER = /^(?:\d{4}|[A-Z][a-z]{2}\s+\d{4})\s*[–—-]\s*(?:\d{4}|present|heute|today)\s+(.+)$/i;
const SECTION =
  /^(summary|profil|experience|berufserfahrung|erfahrung|skills|kenntnisse|education|ausbildung|languages|sprachen|projects|projekte|certifications)\b/i;
const STOP = new Set(
  "with from that this have will your their about into over under more most such than then them they were been being also only other each work team role using used including based across within build built data need needs must nice ensure ability strong good great experience years year"
    .split(" "),
);

function cleanEmployer(s: string): string {
  return s
    .replace(/\s*\((?:fictional|demo)\)/gi, "")
    .replace(/,\s*[A-ZÄÖÜ][\wäöüß .-]+$/, "")
    .trim();
}

/** Bullets under the experience section only (never the summary, skills or language lines). */
export function cvAchievements(cvText: string): CvAchievement[] {
  const out: CvAchievement[] = [];
  let inExperience = false;
  /** True until the first section header — short CVs with only bullets still count. */
  let beforeSections = true;
  let role = "";
  let employer = "";
  let current = false;
  for (const raw of cvText.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (SECTION.test(line) && line.length < 30) {
      beforeSections = false;
      inExperience = /^(experience|berufserfahrung|erfahrung|projects|projekte)/i.test(line);
      continue;
    }
    const b = line.match(/^[-•*]\s*(.+)$/);
    if (beforeSections) {
      if (b && b[1]!.length >= 24) {
        out.push({ text: b[1]!.trim().replace(/\.$/, ""), role: "", employer: "", current: true });
      }
      continue;
    }
    if (!inExperience) continue;
    const h = line.match(HEADER);
    if (h) {
      const [r, ...rest] = h[1]!.split(/,\s*/);
      role = r!.trim();
      employer = cleanEmployer(rest.join(", "));
      current = /(present|heute|today)\s/i.test(line);
      continue;
    }
    if (b && b[1]!.length >= 24) {
      out.push({ text: b[1]!.trim().replace(/\.$/, ""), role, employer, current });
    }
  }
  return out;
}

function words(s: string): string[] {
  return (s.toLowerCase().match(/[a-zäöüß][a-zäöüß-]{3,}/g) ?? []).filter((w) => !STOP.has(w));
}

/** Words of the ad that are not part of the company name. */
function adTerms(jobDescription: string, company: string): Set<string> {
  const skip = new Set(words(company));
  return new Set(words(jobDescription).filter((w) => !skip.has(w)));
}

/** The first thing the ad says the person will do. Imperative form fits "the chance to …". */
export function adFocusClause(jobDescription: string): string | null {
  const m =
    jobDescription.match(
      /\b(?:you['’]ll|you will|you would)\s+([a-z]+\s[^,.;\n]{6,80}?)(?:,|\.|;| and | und |\n|$)/i,
    ) ??
    jobDescription.match(
      /^[•\-*]\s*((?:Build|Own|Design|Develop|Create|Lead|Analy[sz]e|Run|Maintain|Define|Drive|Work|Partner|Du\s+\w+)\b[^.\n]{6,80})/im,
    ) ??
    jobDescription.match(
      /\b(?:du (?:wirst|entwickelst|baust|unterstützt)|ihre aufgaben)\s*[:\n]?\s*[•\-*]?\s*([^\n.]{10,80})/i,
    );
  return m ? m[1]!.trim().replace(/\s+/g, " ") : null;
}

export interface Evidence {
  a: CvAchievement;
  /** Ad words the bullet shares (what the letter can point to as the link). */
  shared: string[];
  /** Skills that are in both the bullet and the ad. */
  skills: string[];
  score: number;
}

/** Ranks CV bullets by how much they say about what the ad asks for; ties go to quantified bullets. */
export function pickEvidence(
  cvText: string,
  jobDescription: string,
  jobSkills: string[],
  company: string,
  title: string,
  max = 2,
): Evidence[] {
  const terms = adTerms(`${jobDescription} ${title}`, company);
  const wanted = new Set([...jobSkills, ...extractSkills(jobDescription)].map(normalizeSkill));
  const all = cvAchievements(cvText);
  const ranked = all.map((a) => {
    const skills = extractSkills(a.text)
      .map(normalizeSkill)
      .filter((s) => wanted.has(s) && !CATEGORY_SKILLS.has(s));
    const skillWords = new Set(extractSkills(a.text).map((k) => k.toLowerCase()));
    const shared = [...new Set(words(a.text).filter((w) => terms.has(w) && !skillWords.has(w)))];
    const score =
      shared.length * 2 + Math.min(skills.length, 2) * 1.5 + (/\d/.test(a.text) ? 1 : 0) + (a.current ? 1.5 : 0);
    return { a, shared, skills, score };
  });
  const order = new Map(all.map((a, i) => [a.text, i]));
  const top = ranked
    .filter((e) => e.score > 1.5 || (e.score > 0 && !e.a.current))
    .sort((x, y) => y.score - x.score)
    .slice(0, max);
  return top.sort((x, y) => (order.get(x.a.text) ?? 0) - (order.get(y.a.text) ?? 0));
}

/** "Owned the X" → "I owned the X". Null when the bullet doesn't start with a past-tense verb. */
export function firstPerson(bullet: string): string | null {
  const w = bullet.split(/\s+/)[0] ?? "";
  if (
    /^[A-Z][a-z]+(ed)$/.test(w) ||
    /^(Built|Led|Ran|Cut|Wrote|Drove|Set|Grew|Reduced|Won|Made|Taught|Shipped|Introduced|Designed)$/.test(w)
  ) {
    return `I ${bullet[0]!.toLowerCase()}${bullet.slice(1)}`;
  }
  return null;
}

/**
 * "Data Analyst – Parental Leave Cover (12 months)" → "Data Analyst (Parental Leave Cover, 12 months)";
 * "Product Analyst — Wattwagen" → "Product Analyst".
 */
export function letterTitle(title: string, company: string): string {
  const co = company.split(/\s+/)[0]!.toLowerCase();
  let t = title.replace(/\s*\((m\/w\/d|w\/m\/d|m\/f\/d|f\/m\/d|d\/f\/m|m\/w\/x|all genders?)\)/gi, "").trim();
  t = t.replace(/\s+[–—-]\s+([^–—-]+?)\s*\(([^)]+)\)$/, " ($1, $2)");
  t = t.replace(/\s+[–—-]\s+([^–—-]+)$/, (_m, q: string) =>
    q.trim().toLowerCase().split(/\s+/)[0] === co ? "" : ` (${q.trim()})`,
  );
  return t.trim();
}

export interface LetterParts {
  evidence: Evidence[];
  focus: string | null;
}

export function letterParts(
  cvText: string,
  jobDescription: string,
  jobSkills: string[],
  company: string,
  title: string,
): LetterParts {
  return {
    evidence: pickEvidence(cvText, jobDescription, jobSkills, company, title),
    focus: adFocusClause(jobDescription),
  };
}

/** The CV's current role ("present"), else the most recent one. */
export function currentRole(cvText: string): { role: string; employer: string; current: boolean } | null {
  const all = cvAchievements(cvText);
  const a = all.find((x) => x.current) ?? all[0];
  return a ? { role: a.role, employer: a.employer, current: a.current } : null;
}

/** Ad responsibility + must-have lines for the Nano prompt (skip salary). */
export function adBriefForNano(jobDescription: string): string {
  const lines = jobDescription
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/\b(salary|gehalt|€|eur|usd|\$)\b/i.test(l));
  const focus: string[] = [];
  for (const l of lines) {
    if (
      /\b(you['’]ll|you will|responsibilit|must have|requirements?|what you['’]ll|dein profil|ihre aufgaben|aufgaben|profil)\b/i.test(
        l,
      ) ||
      /^[•\-*]/.test(l)
    ) {
      focus.push(l.replace(/^[•\-*]\s*/, "").slice(0, 160));
    }
    if (focus.length >= 6) break;
  }
  return (focus.length ? focus : lines.slice(0, 4)).join("\n").slice(0, 900);
}

const BANNED_OPENERS_EN = [/^(?:dear[^\n]*\n\n)?(?:i am writing to apply|i'm applying for|i am applying for)\b/i];
const BANNED_OPENERS_DE = [/^(?:sehr geehrte[^\n]*\n\n)?(?:hiermit bewerbe ich mich|ich bewerbe mich auf die stelle)\b/i];

export interface CoverLetterCriticInput {
  draft: string;
  cvText: string;
  jobDescription: string;
  evidence: Evidence[];
  lang: "en" | "de";
}

/** Deterministic local critic for Nano cover-letter drafts. */
export function criticCoverLetter(input: CoverLetterCriticInput): { ok: true } | { ok: false; reason: string } {
  const body = input.draft
    .replace(/^Dear[^\n]*,\s*/i, "")
    .replace(/^Sehr geehrte[^\n]*,\s*/i, "")
    .replace(/^Hallo[^\n]*,\s*/i, "")
    .trim();
  const wordsCount = body.split(/\s+/).filter(Boolean).length;
  if (wordsCount < 110 || wordsCount > 230) {
    return { ok: false, reason: `word count ${wordsCount}` };
  }
  const openers = input.lang === "de" ? BANNED_OPENERS_DE : BANNED_OPENERS_EN;
  if (openers.some((re) => re.test(body))) {
    return { ok: false, reason: "banned opener" };
  }
  if (/\b(here is|here's|sure[,!]?\s+here|als ki|as an ai)\b/i.test(body)) {
    return { ok: false, reason: "leftover instructions" };
  }
  const detected = detectLanguage(body);
  if (input.lang === "de" && detected === "en" && !/\b(und|ich|bei|stelle|anzeige)\b/i.test(body)) {
    return { ok: false, reason: "wrong language" };
  }
  if (input.lang === "en" && detected === "de" && !/\b(the|and|with|for|at)\b/i.test(body)) {
    return { ok: false, reason: "wrong language" };
  }

  const allowed = new Set(
    [...extractSkills(input.cvText), ...extractSkills(input.jobDescription)].map((s) => normalizeSkill(s).toLowerCase()),
  );
  for (const skill of extractSkills(body)) {
    const n = normalizeSkill(skill).toLowerCase();
    if (!allowed.has(n) && !CATEGORY_SKILLS.has(normalizeSkill(skill))) {
      // Allow common soft words already filtered by extractSkills; reject clear tools not in sources.
      if (/^[A-Z]/.test(skill) || /[A-Z]{2,}/.test(skill) || /\b(snowflake|tableau|redshift|databricks|sagemaker)\b/i.test(skill)) {
        return { ok: false, reason: `invented skill ${skill}` };
      }
    }
  }

  if (input.evidence.length) {
    const lower = body.toLowerCase();
    const hit = input.evidence.some((e) => {
      const nums = e.a.text.match(/\d[\d,+%]*/g) ?? [];
      if (nums.some((n) => lower.includes(n.toLowerCase()))) return true;
      const content = words(e.a.text).filter((w) => w.length > 4).slice(0, 6);
      const matches = content.filter((w) => lower.includes(w));
      return matches.length >= 2;
    });
    if (!hit) return { ok: false, reason: "missing achievement phrases" };
  }

  return { ok: true };
}
