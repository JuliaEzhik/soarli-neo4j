import { truncate } from "./text.ts";
import type { Job, ParsedJob } from "./types.ts";

export function parseJdPrompt(job: Pick<Job, "title" | "company" | "location" | "description">, maxChars: number): string {
  return [
    "Extract structured facts from this job posting. Use only what the posting says.",
    'Use "unknown", "" or 0 when a fact is not stated. Skills: short canonical names (e.g. "SQL", "BigQuery", "A/B testing").',
    "germanLevel: the German level REQUIRED for the role (none if not required or only a plus).",
    "contractType: fixed_term if the contract is limited/temporary/befristet.",
    "hrContact*: only a recruiter or hiring manager explicitly NAMED in the posting; otherwise empty strings. Never invent a person.",
    "",
    `Title: ${job.title}`,
    `Company: ${job.company}`,
    `Location: ${job.location}`,
    "Posting:",
    truncate(job.description, maxChars),
  ].join("\n");
}

/** Runs only on-device: contains the full CV. */
export function fitPrompt(
  cvText: string,
  job: Pick<Job, "title" | "company" | "location">,
  parsed: ParsedJob,
  jdExcerpt: string,
  dismissReasons: string[],
  prefsBlock = "",
): string {
  const lang = parsed.language === "de" ? "German" : "English";
  return [
    "You are a candid career coach. Compare the candidate CV with the job and answer in JSON.",
    "score: 0-100 fit. fitSummary: one sentence starting with the seniority track, e.g. 'Senior track fits: expert SQL on BigQuery, Python, KPI dashboards.'",
    "missing: required things NOT shown on the CV, marked (required) or (nice to have); separate with '; '.",
    "cvTip: one concrete sentence on how to tailor the CV opening for this job.",
    `linkedinMessage: 2-3 sentences in ${lang}, first person, to the HR contact${parsed.hrContact ? ` ${parsed.hrContact.name}` : ""}, saying I'm interested in this position and why I fit. No placeholders.`,
    prefsBlock,
    dismissReasons.length
      ? `The candidate pressed “Not for me” on earlier roles for: ${dismissReasons.slice(-8).join("; ")}. Lower the score when this job looks similar; respect those exclusions.`
      : "",
    "",
    `JOB: ${job.title} at ${job.company} (${job.location})`,
    `Skills: ${parsed.skills.join(", ")}; seniority ${parsed.seniority}; contract ${parsed.contractType}; language ${parsed.language}; German ${parsed.germanLevel}.`,
    "Excerpt:",
    jdExcerpt,
    "",
    "CV:",
    cvText,
  ]
    .filter((l) => l !== "")
    .join("\n");
}

/** Runs only on-device: extracts the non-identifying facts used for the anonymized profile. */
export function profileFactsPrompt(cvText: string): string {
  return [
    "From this CV extract ONLY non-identifying facts: total years of professional experience (number),",
    "role family (e.g. 'data engineering', 'product analytics'), up to 8 top hard skills (tools/technologies),",
    "and the city they are based in. Never output names, employers, schools, emails, phone numbers or links.",
    "",
    cvText,
  ].join("\n");
}

/** Cloud fallback for the LinkedIn message: receives only the anonymized profile. */
export function cloudMessagePrompt(anonProfile: string, job: Pick<Job, "title" | "company">, language: ParsedJob["language"], contactFirstName: string): string {
  return [
    `Write a 2-3 sentence LinkedIn message in ${language === "de" ? "German" : "English"} from a candidate to ${contactFirstName || "the recruiter"},`,
    `saying they are interested in the "${job.title}" position at ${job.company} and why they fit.`,
    "Use first person, no placeholders, no name signature.",
    `Candidate profile: ${anonProfile}`,
  ].join("\n");
}

export function researchPrompt(company: string, role: string): string {
  return [
    `I'm preparing for an interview at ${company} for the position of ${role}.`,
    "",
    "Act as my personal interview research assistant and create a comprehensive, easy-to-understand company briefing to help me prepare.",
    "",
    "Please include:",
    "",
    "1. **Company overview:** What the company does, size, locations and business model.",
    "2. **Products & services:** Main offerings and target customers.",
    "3. **Mission & values:** Company vision, culture and working environment.",
    "4. **Market & competitors:** Industry position and main competitors.",
    "5. **Recent news:** Latest developments, launches, partnerships and expansions.",
    "6. **Role-specific insights:** How this position contributes to the company and its business goals.",
    "",
    "### Interview preparation",
    "",
    "- 5 important facts I should know about the company.",
    "- 3 potential business challenges relevant to my position.",
    "- Key industry and role-specific KPIs.",
    "- 5 thoughtful questions to ask the interviewer.",
    '- A natural, personalized answer to: "What do you know about our company?"',
    "",
    "Use reliable, up-to-date sources and provide links. Clearly distinguish verified facts from assumptions. Never invent company information.",
    "",
    "Keep the briefing practical, structured and focused on helping me succeed in the interview.",
  ].join("\n");
}

export function compareJobsPrompt(anonProfile: string, jobs: Array<Pick<Job, "title" | "company" | "location"> & { skills: string[]; score: number }>): string {
  return [
    `Candidate profile: ${anonProfile}`,
    "Compare these jobs for this candidate. Rank the top 3 with one-line reasons, then list 2 patterns across the set (common missing skills, seniority mismatches).",
    ...jobs.map((j, i) => `${i + 1}. ${j.title} — ${j.company}, ${j.location}. Skills: ${j.skills.join(", ")}. Local fit ${j.score}%.`),
  ].join("\n");
}

export function interviewPrepSystem(anonProfile: string, job: { title: string; company: string }): string {
  return [
    `You are an interview coach. The candidate (${anonProfile}) is interviewing for "${job.title}" at ${job.company}.`,
    "Ask one question at a time, give short feedback on answers, and suggest stronger phrasing. Keep replies under 120 words.",
  ].join(" ");
}

/** Inputs for the interview briefing template. Use "unknown" when a field is not available. */
export interface InterviewPrepBriefingInput {
  company: string;
  role: string;
  /** Candidate's current/target role family, e.g. from profile facts. */
  currentRole: string;
  city: string;
  dateTime: string;
  format: string;
  interviewers: string;
  interviewStage: string;
  interviewLanguage: string;
  jobPosting: string;
  /** Anonymized candidate profile (years, skills, city) — never raw CV. */
  anonymizedProfile: string;
  /** Public job requirements / missing skills from the tracker card when known. */
  roleRequirements: string;
  fitHints: string;
  salaryExpectation: string;
  earliestStart: string;
  noticePeriod: string;
  workPermit: string;
  briefingLanguage: string;
}

function orUnknown(value: string | null | undefined): string {
  const v = (value ?? "").trim();
  return v || "unknown";
}

/** Full interview briefing prompt sent to the cloud; the chat only shows a short user line. */
export function interviewPrepBriefingPrompt(input: InterviewPrepBriefingInput): string {
  const company = orUnknown(input.company);
  const role = orUnknown(input.role);
  const currentRole = orUnknown(input.currentRole || input.role);
  const city = orUnknown(input.city);
  const dateTime = orUnknown(input.dateTime);
  const format = orUnknown(input.format);
  const interviewers = orUnknown(input.interviewers);
  const stage = orUnknown(input.interviewStage);
  const interviewLanguage = orUnknown(input.interviewLanguage) === "unknown" ? "English" : orUnknown(input.interviewLanguage);
  const jobPosting = orUnknown(input.jobPosting);
  const briefingLanguage = orUnknown(input.briefingLanguage) === "unknown" ? "English" : orUnknown(input.briefingLanguage);
  const profile = orUnknown(input.anonymizedProfile);
  const requirements = orUnknown(input.roleRequirements);
  const fitHints = orUnknown(input.fitHints);
  const salary = orUnknown(input.salaryExpectation);
  const start = orUnknown(input.earliestStart);
  const notice = orUnknown(input.noticePeriod);
  const permit = orUnknown(input.workPermit);

  return [
    `You prepare an interview briefing, a ${currentRole} based in ${city}.`,
    "",
    "Interview details:",
    `- Company: ${company}`,
    `- Role: ${role}`,
    `- Date and time: ${dateTime}`,
    `- Format: ${format}`,
    `- Interviewer(s): ${interviewers}`,
    `- Interview stage: ${stage}`,
    `- Language: ${interviewLanguage}`,
    `- Job posting: ${jobPosting}`,
    "",
    "Candidate profile (anonymized — do not invent employers, schools, names, or contact details):",
    profile,
    "",
    "Role requirements from the posting / tracker:",
    requirements,
    "",
    "Known fit hints from on-device analysis (may be incomplete):",
    fitHints,
    "",
    "Write a briefing with these sections:",
    "1. Header: company, role, date and time, format and link or address, interviewer.",
    "2. Job posting link.",
    "3. The company in plain words, with concrete examples:",
    "   - what it does, its main products or services, and its key clients",
    "   - size, locations, industry, and recent news (funding, launches, acquisitions, leadership changes)",
    "   - use a small table where it helps",
    "4. The role: its main tasks, the tech stack or tools, and the team it sits in, based on the posting.",
    "5. Fit table: each key requirement, matched with real experience from the candidate profile. Mark the gaps and suggest an honest way to answer about each one.",
    "6. Ready answers, short, in the interview language:",
    '   - "Tell me about yourself" (60 to 90 seconds)',
    `   - "Why do you want to work at ${company}?"`,
    '   - "Why this role?"',
    '   - "Why are you looking for a new job?"',
    "7. 2–3 STAR stories (situation, task, action, result) grounded only in the candidate profile, with real numbers only when present there.",
    "8. 5–8 likely questions for this stage, each with a short answer hint.",
    "9. 3–4 smart questions to ask the interviewer.",
    `10. Practical details: salary expectation ${salary}, earliest start date ${start}, notice period ${notice}, work permit or visa status ${permit}.`,
    "11. A quick checklist for the day: test the link, have the CV open, a quiet room, a glass of water, and join 5 minutes early.",
    "",
    "Rules:",
    "- Never invent facts, numbers or achievements. Use only the candidate profile, the job posting, and real sources, and list the links you used.",
    '- If something isn\'t known, write "unknown" instead of guessing.',
    "- Keep it short and easy to scan on a phone, with headings, short bullets and small tables.",
    `- Write the briefing in ${briefingLanguage}. Write the ready answers in the interview language (${interviewLanguage}).`,
  ].join("\n");
}

export function jdQualityPrompt(jd: { title: string; description: string; salaryBand: string; contractType: string }): string {
  return [
    "Review this job description for clarity and inclusive language. Do not rank or evaluate candidates.",
    "Return short bullet points under: Clarity, Inclusive language (flag gendered/ageist/exclusionary wording and suggest replacements), Missing info (salary, contract, location, language requirements), Suggested rewrite of the first paragraph.",
    "",
    `Title: ${jd.title}`,
    `Salary band: ${jd.salaryBand || "not provided"}`,
    `Contract: ${jd.contractType || "not provided"}`,
    jd.description,
  ].join("\n");
}

/**
 * Google Search grounding prompt for Learning Coach online finds.
 * Only skill/gap labels + a fixed need tag — never CV, notes, or company names.
 */
export function learningSearchPrompt(gaps: string[], needTag?: string): string {
  const labels = gaps.map((g) => g.trim()).filter(Boolean).slice(0, 3);
  const need = needTag?.trim() || "skill practice";
  return [
    `Find free courses or docs for these skills: ${labels.join(", ")}.`,
    `Need: ${need}.`,
    "Format: free course or docs.",
    "",
    "Return 3–5 reputable free courses, tutorials or official docs.",
    "For each: title and URL only.",
    "No company names, no personal advice, no invented employers.",
    "Prefer official docs and well-known free courses.",
  ].join("\n");
}
