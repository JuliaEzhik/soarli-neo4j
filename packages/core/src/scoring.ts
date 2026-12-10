import { canonicalCity, GERMAN_CITIES } from "./parseLocal.ts";
import { extractSkills, normalizeSkill } from "./skills.ts";
import type { FitResult, Job, ParsedJob, ProfileFacts, Seniority } from "./types.ts";

const ROLE_FAMILIES: Array<[RegExp, string]> = [
  [/data engineer/i, "data engineering"],
  [/analytics engineer/i, "analytics engineering"],
  [/product analyst|data analyst|bi analyst|business intelligence/i, "data & product analytics"],
  [/data scientist|machine learning/i, "data science"],
  [/software engineer|developer|frontend|backend|full[- ]stack/i, "software engineering"],
  [/product manager/i, "product management"],
  [/designer/i, "product design"],
];

/** Role families close enough that skills transfer. */
const ADJACENT: Record<string, string[]> = {
  "data & product analytics": ["analytics engineering", "data science", "data engineering"],
  "analytics engineering": ["data & product analytics", "data engineering"],
  "data engineering": ["analytics engineering", "data science", "software engineering"],
  "data science": ["data & product analytics", "data engineering"],
  "software engineering": ["data engineering"],
};

export function roleFamilyOf(title: string): string | null {
  return ROLE_FAMILIES.find(([re]) => re.test(title))?.[1] ?? (/\banaly(st|tics)\b/i.test(title) ? "data & product analytics" : null);
}

function familyAdjustment(cvFamily: string, jobTitle: string): number {
  const jobFamily = roleFamilyOf(jobTitle);
  if (!jobFamily) return -22;
  if (jobFamily === cvFamily) return 6;
  return ADJACENT[cvFamily]?.includes(jobFamily) ? -6 : -30;
}

/** Domains rather than tools; the anonymized profile lists tools, like "Python, Spark, dbt". */
export const CATEGORY_SKILLS = new Set([
  "Product analytics",
  "Data quality",
  "KPI dashboards",
  "Stakeholder",
  "Agile",
  "Marketplace",
  "ETL",
  "Data modeling",
]);

export function extractProfileFacts(cvText: string, now = new Date()): ProfileFacts {
  const head = cvText.split("\n").slice(0, 12).join("\n");
  const roleFamily = ROLE_FAMILIES.find(([re]) => re.test(head))?.[1] ?? ROLE_FAMILIES.find(([re]) => re.test(cvText))?.[1] ?? "tech";

  let years = 0;
  for (const m of cvText.matchAll(/(\d{1,2})\+?\s*(?:years|yrs|jahre)/gi)) years = Math.max(years, Number(m[1]));
  if (!years) {
    const ys = [...cvText.matchAll(/\b(19[89]\d|20[0-3]\d)\b/g)].map((m) => Number(m[1]));
    if (ys.length) years = Math.max(0, now.getFullYear() - Math.min(...ys));
  }

  const cityHit = GERMAN_CITIES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(cvText));
  const tools = extractSkills(cvText).filter((s) => !CATEGORY_SKILLS.has(s));
  return { years, roleFamily, skills: tools.slice(0, 8), city: cityHit ? canonicalCity(cityHit) : "" };
}

function seniorityFromYears(years: number): Seniority {
  if (years >= 8) return "staff";
  if (years >= 5) return "senior";
  if (years >= 2) return "mid";
  return "junior";
}

const RANK: Record<Seniority, number> = { junior: 0, mid: 1, senior: 2, staff: 3, lead: 3, unknown: -1 };

const TRACK_LABEL: Record<Seniority, string> = {
  junior: "Junior track",
  mid: "Mid-level track",
  senior: "Senior track",
  staff: "Staff track",
  lead: "Lead track",
  unknown: "Profile",
};

export function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0)));
}

/** Deterministic fit score used when Gemini Nano is not available. Never leaves the device. */
export function scoreFitLocally(cvText: string, parsed: ParsedJob, job: Pick<Job, "title" | "company">): FitResult {
  const facts = extractProfileFacts(cvText);
  const cvSkills = new Set(extractSkills(cvText).map((s) => s.toLowerCase()));
  const jdSkills = [...new Set(parsed.skills.map(normalizeSkill))];
  const matched = jdSkills.filter((s) => cvSkills.has(s.toLowerCase()));
  const missing = jdSkills.filter((s) => !cvSkills.has(s.toLowerCase()));

  // A posting that names only one or two of your skills is weak evidence; full credit needs ≥ 4.
  const ratio = jdSkills.length ? matched.length / Math.max(jdSkills.length, 4) : 0.2;
  const mine = seniorityFromYears(facts.years);
  const gap = parsed.seniority === "unknown" ? 0 : RANK[parsed.seniority] - RANK[mine];
  const seniorityAdj = gap === 0 ? 8 : gap === 1 || gap === -1 ? 0 : -15;
  const score = clampScore(30 + 56 * ratio + seniorityAdj + familyAdjustment(facts.roleFamily, job.title));

  const track = TRACK_LABEL[parsed.seniority === "unknown" ? mine : parsed.seniority];
  const fitSummary = matched.length
    ? `${track} fits: ${matched.slice(0, 6).join(", ")}.`
    : `${track}: few direct skill matches with your CV.`;
  const missingText = missing.length ? `${missing.slice(0, 4).join(", ")} not shown on CV` : "Nothing critical missing";
  const cvTip = matched.length
    ? `Open with '${matched.slice(0, 3).join(" + ")}'${missing[0] ? ` and add one concrete example of ${missing[0]}` : ""}.`
    : `Lead with transferable projects closest to ${job.title}.`;

  return {
    score,
    matchedSkills: matched,
    missingSkills: missing,
    fitSummary,
    missing: missingText,
    cvTip,
    linkedinMessage: draftMessageLocally(parsed.language, job, matched.length ? matched : facts.skills, parsed.hrContact?.name),
  };
}

export function draftMessageLocally(
  language: ParsedJob["language"],
  job: Pick<Job, "title" | "company">,
  skills: string[],
  contactName?: string,
): string {
  const first = contactName?.split(" ")[0];
  const top = skills.slice(0, 3).join(", ");
  if (language === "de") {
    return `${first ? `Hallo ${first}` : "Hallo"}, ich interessiere mich sehr für die Position ${job.title} bei ${job.company}. ${
      top ? `Mit meiner Erfahrung in ${top} passe ich gut zu den Anforderungen. ` : ""
    }Ich würde mich über einen kurzen Austausch freuen.`;
  }
  return `${first ? `Hi ${first}` : "Hi"}, I'm interested in the ${job.title} position at ${job.company}. ${
    top ? `My background in ${top} lines up well with the role. ` : ""
  }I'd be glad to share more about how I could help the team.`;
}
