import {
  assertCloudSafe,
  buildAnonymizedProfile,
  buildCloudPreview,
  cloudMessagePrompt,
  compareJobsPrompt,
  extractProfileFacts,
  interviewPrepBriefingPrompt,
  interviewPrepSystem,
  jdQualityPrompt,
  learningSearchPrompt,
  researchPrompt,
  type InterviewPrepBriefingInput,
  type Job,
  type LearningSearchNeedTag,
  type ParsedJob,
} from "@soarli/core";
import type { ChatSession } from "firebase/ai";
import type { SoarliContext } from "../state/SoarliProvider.tsx";
import type { GroundedResult } from "./runner.ts";

export class CloudDeclined extends Error {
  constructor() {
    super("You declined the cloud request. Nothing was sent.");
  }
}

export function anonymizedProfile(ctx: Pick<SoarliContext, "profile">): string {
  const facts = ctx.profile.facts ?? extractProfileFacts(ctx.profile.cvText);
  return buildAnonymizedProfile(facts);
}

function leakCtx(ctx: Pick<SoarliContext, "profile">) {
  return { cvText: ctx.profile.cvText, salaryFloor: ctx.profile.prefs.salaryFloor, needsVisa: ctx.profile.prefs.needsVisaSponsorship };
}

async function gate(ctx: SoarliContext, preview: ReturnType<typeof buildCloudPreview>) {
  if (ctx.cloudAvailable === false) {
    const { CloudUnavailable } = await import("./cloudErrors.ts");
    throw new CloudUnavailable();
  }
  if (!ctx.online) throw new Error("You're offline. Cloud features need a connection; on-device features keep working.");
  if (!(await ctx.approve(preview))) throw new CloudDeclined();
  assertCloudSafe(preview);
}

export async function researchCompany(ctx: SoarliContext, company: string, role: string): Promise<GroundedResult> {
  const prompt = researchPrompt(company, role);
  await gate(
    ctx,
    buildCloudPreview({
      task: "companyResearch",
      title: `Research ${company}`,
      fields: [
        { label: "Company", value: company },
        { label: "Role", value: role },
      ],
      prompt,
      model: ctx.cfg.researchModel,
      notes: ["Grounding with Google Search is enabled for this request.", "No CV, profile, salary or visa data is included."],
      ctx: leakCtx(ctx),
    }),
  );
  return ctx.runner.grounded(prompt);
}

export async function cloudLinkedInMessage(ctx: SoarliContext, job: Pick<Job, "title" | "company">, parsed: Pick<ParsedJob, "language" | "hrContact">): Promise<string> {
  const anon = anonymizedProfile(ctx);
  const first = parsed.hrContact?.name.split(" ")[0] ?? "";
  const prompt = cloudMessagePrompt(anon, job, parsed.language, first);
  await gate(
    ctx,
    buildCloudPreview({
      task: "draftMessage",
      title: "Draft LinkedIn message in the cloud",
      fields: [
        { label: "Anonymized profile", value: anon },
        { label: "Job", value: `${job.title} at ${job.company}` },
        { label: "Recipient first name", value: first || "(none)" },
      ],
      prompt,
      model: ctx.cfg.cloudModel,
      ctx: leakCtx(ctx),
    }),
  );
  return (await ctx.runner.text("ONLY_IN_CLOUD", prompt)).text.trim();
}

/** Writer cloud rewrite: the prompt carries only the anonymized profile and public job facts. */
export async function cloudWriterDraft(ctx: SoarliContext, prompt: string, job: { title: string; company: string }, kindLabel: string): Promise<string> {
  await gate(
    ctx,
    buildCloudPreview({
      task: "writerDraft",
      title: `Draft a ${kindLabel} in the cloud`,
      fields: [
        { label: "Anonymized profile", value: anonymizedProfile(ctx) || "(none)" },
        { label: "Job", value: `${job.title} at ${job.company}` },
      ],
      prompt,
      model: ctx.cfg.cloudModel,
      notes: ["Your CV text and anything you pasted stay on this device."],
      ctx: leakCtx(ctx),
    }),
  );
  return (await ctx.runner.text("ONLY_IN_CLOUD", prompt)).text.trim();
}

export async function compareJobs(ctx: SoarliContext, jobs: Array<Pick<Job, "title" | "company" | "location"> & { skills: string[]; score: number }>): Promise<string> {
  const anon = anonymizedProfile(ctx);
  const prompt = compareJobsPrompt(anon, jobs);
  await gate(
    ctx,
    buildCloudPreview({
      task: "compareJobs",
      title: `Compare ${jobs.length} jobs in the cloud`,
      fields: [
        { label: "Anonymized profile", value: anon },
        { label: "Jobs", value: `${jobs.length} public postings (title, company, location, skills, local fit %)` },
      ],
      prompt,
      model: ctx.cfg.cloudModel,
      ctx: leakCtx(ctx),
    }),
  );
  return (await ctx.runner.text("ONLY_IN_CLOUD", prompt)).text;
}

export async function startInterviewPrep(ctx: SoarliContext, job: { title: string; company: string }): Promise<ChatSession> {
  const anon = anonymizedProfile(ctx);
  const system = interviewPrepSystem(anon, job);
  await gate(
    ctx,
    buildCloudPreview({
      task: "interviewPrep",
      title: "Start interview prep chat",
      fields: [
        { label: "Anonymized profile", value: anon },
        { label: "Job", value: `${job.title} at ${job.company}` },
      ],
      prompt: system,
      model: ctx.cfg.cloudModel,
      notes: ["Your chat answers are also sent to the cloud. Avoid personal details in them."],
      ctx: leakCtx(ctx),
    }),
  );
  return ctx.runner.chat(system);
}

/** One-shot interview briefing (AI helper). Uses Grounding with Google Search like company research. */
export async function interviewPrepBriefing(ctx: SoarliContext, input: InterviewPrepBriefingInput): Promise<GroundedResult> {
  const prompt = interviewPrepBriefingPrompt(input);
  await gate(
    ctx,
    buildCloudPreview({
      task: "interviewPrep",
      title: `Interview prep · ${input.company}`,
      fields: [
        { label: "Company", value: input.company },
        { label: "Role", value: input.role },
        { label: "Anonymized profile", value: input.anonymizedProfile || "(none)" },
        { label: "Interview", value: [input.dateTime, input.format, input.interviewStage].filter(Boolean).join(" · ") || "unknown" },
      ],
      prompt,
      model: ctx.cfg.researchModel,
      notes: [
        "Grounding with Google Search is enabled for this request.",
        "Only the anonymized profile and public job/interview facts are included — not your raw CV.",
      ],
      ctx: leakCtx(ctx),
    }),
  );
  return ctx.runner.grounded(prompt);
}

/**
 * Opt-in Google Search for Learning Coach: skill/gap labels + fixed need tag only.
 * Never sends CV, notes, company names, or anonymized profile.
 */
export async function searchLearningResources(
  ctx: SoarliContext,
  input: {
    gaps: string[];
    needTag?: LearningSearchNeedTag | string;
    weaknessLabels?: string[];
    companies?: string[];
  },
): Promise<GroundedResult> {
  if (ctx.cloudAvailable === false) {
    const { CloudUnavailable } = await import("./cloudErrors.ts");
    throw new CloudUnavailable();
  }
  const gaps = [...new Set(input.gaps.map((g) => g.trim()).filter(Boolean))].slice(0, 3);
  if (!gaps.length) throw new Error("No skill gap to search for.");
  const needTag = (input.needTag || "skill practice").trim();
  const prompt = learningSearchPrompt(gaps, needTag);
  await gate(
    ctx,
    buildCloudPreview({
      task: "learningSearch",
      title: "Search learning resources online",
      fields: [
        { label: "Gaps", value: gaps.join(", ") },
        { label: "Need tag", value: needTag },
        { label: "Format", value: "free course or docs" },
      ],
      prompt,
      model: ctx.cfg.researchModel,
      notes: [
        "Grounding with Google Search is enabled for this request.",
        "Only the skill labels above are sent — not your CV, notes, or company names.",
      ],
      ctx: leakCtx(ctx),
      allowedGaps: gaps,
      learningAllow: {
        weaknessLabels: input.weaknessLabels,
        companies: input.companies,
        cvText: ctx.profile.cvText,
      },
    }),
  );
  return ctx.runner.grounded(prompt);
}

export async function jdQualityHints(ctx: SoarliContext, jd: { title: string; description: string; salaryBand: string; contractType: string }): Promise<string> {
  const prompt = jdQualityPrompt(jd);
  await gate(
    ctx,
    buildCloudPreview({
      task: "jdQuality",
      title: "JD quality hints",
      fields: [
        { label: "Job title", value: jd.title },
        { label: "Job description", value: `${jd.description.length} characters of your draft` },
      ],
      prompt,
      model: ctx.cfg.cloudModel,
      notes: ["No candidate data is involved. We never rank candidates."],
    }),
  );
  return (await ctx.runner.text("ONLY_IN_CLOUD", prompt)).text;
}

/** One-time approval for parsing public postings in the cloud when Gemini Nano isn't available. */
export async function approveCloudParse(ctx: SoarliContext, example?: Job): Promise<boolean> {
  try {
    await gate(
      ctx,
      buildCloudPreview({
        task: "parseJD",
        title: "Allow cloud fallback for parsing job posts",
        fields: [
          { label: "What is sent", value: "Only the public job posting text (title, company, location, description)." },
          { label: "Never sent", value: "Your CV, preferences, salary floor, visa status or match scores." },
        ],
        prompt: example ? `Title: ${example.title}\nCompany: ${example.company}\nLocation: ${example.location}\nPosting:\n${example.description.slice(0, 600)}…` : "(public job posting text)",
        model: ctx.cfg.cloudModel,
        notes: ["Fit scoring and dealbreakers always stay on this device."],
      }),
    );
    return true;
  } catch {
    return false;
  }
}
