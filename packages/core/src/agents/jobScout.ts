import { extractSkills, normalizeSkill } from "../skills.ts";

export interface CvTip {
  skill: string;
  /** missing = the ad asks for it and the CV doesn't show it; strengthen = on the CV but without proof. */
  kind: "missing" | "strengthen";
  tip: string;
}

export interface MatchCandidate {
  jobId: string;
  title: string;
  company: string;
  url: string;
  score: number;
  passes: boolean;
  jdSkills: string[];
}

/** Skills that are domains or soft skills: a missing one isn't something to "add a line" about. */
const SOFT = new Set(["Stakeholder", "Agile", "Marketplace", "KPI dashboards", "Product analytics"]);

const LIST_LINE = /^\s*(skills|tools|tech(nologies| stack)?|stack|kenntnisse)\b|(,[^,]+){3,}/i;

function hasMetric(line: string): boolean {
  return /\d/.test(line.replace(/\b(19|20)\d{2}\b/g, "").replace(/\b[ABC][12]\b/g, ""));
}

function cvLinesWith(cvText: string, skill: string): string[] {
  return cvText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && extractSkills(l).includes(skill));
}

/**
 * Concrete CV tips for one job, grounded in the CV text and the job's skills.
 * Never suggests claiming a skill the CV doesn't show; numbers are always the user's own.
 */
export function buildCvTips(cvText: string, jdSkills: string[], max = 3): CvTip[] {
  if (cvText.trim().length <= 50) return [];
  const cvSkills = new Set(extractSkills(cvText));
  const wanted = [...new Set(jdSkills.map(normalizeSkill))];
  const missing: CvTip[] = [];
  const strengthen: CvTip[] = [];

  for (const skill of wanted) {
    if (SOFT.has(skill)) continue;
    if (!cvSkills.has(skill)) {
      missing.push({
        skill,
        kind: "missing",
        tip: `${skill} is in the ad but not on your CV. If you’ve used it, add one line on where and what you did with it — if not, leave it out.`,
      });
      continue;
    }
    const lines = cvLinesWith(cvText, skill);
    if (!lines.length || lines.some(hasMetric)) continue;
    const onlyListed = lines.every((l) => LIST_LINE.test(l));
    strengthen.push({
      skill,
      kind: "strengthen",
      tip: onlyListed
        ? `${skill} is only listed in your skills. Add one bullet with a project where you used it and what changed.`
        : `Add a metric to your ${skill} work (time saved, % change, data volume, users) — use your real number.`,
    });
  }

  const out: CvTip[] = [];
  while (out.length < max && (missing.length || strengthen.length)) {
    if (missing.length) out.push(missing.shift()!);
    if (out.length < max && strengthen.length) out.push(strengthen.shift()!);
  }
  return out;
}

/** Best jobs first: passing dealbreakers, then fit score, then newest input order. */
export function rankTopMatches<T extends MatchCandidate>(items: T[], exclude: Set<string>, n = 5): T[] {
  return items
    .filter((m) => !exclude.has(m.jobId) && m.score > 0)
    .map((m, i) => ({ m, i }))
    .sort((a, b) => Number(b.m.passes) - Number(a.m.passes) || b.m.score - a.m.score || a.i - b.i)
    .slice(0, n)
    .map(({ m }) => m);
}
