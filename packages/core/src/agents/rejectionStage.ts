/**
 * Infer where in the funnel a rejection happened from the application's own
 * roadmap (status history + interview steps + their notes) — not from a paste box.
 */
import { userFacingAppNotes } from "../applicationNotes.ts";
import { extractSkills } from "../skills.ts";
import type { Application, InterviewStep } from "../tracker.ts";

export type RejectionStage = "cv_screen" | "hr_screen" | "technical" | "behavioural" | "unknown";

export const REJECTION_STAGE_LABEL: Record<RejectionStage, string> = {
  cv_screen: "Rejected right after apply (CV / screening)",
  hr_screen: "Rejected after HR / first screen",
  technical: "Rejected after a technical interview",
  behavioural: "Rejected after a behavioural interview",
  unknown: "Rejected — stage unclear",
};

/** Short stage name for parentheses / learning intros (never nested "right after apply (CV / screening)"). */
export const REJECTION_STAGE_SHORT: Record<RejectionStage, string> = {
  cv_screen: "CV screening",
  hr_screen: "HR / first screen",
  technical: "technical round",
  behavioural: "behavioural round",
  unknown: "unclear stage",
};

const HR_RE = /\b(hr|recruiter|recruiting|talent|people\s*ops|phone\s*screen|screening\s*call|first\s*call|kennlerngespräch|vorstellungsgespräch\s*hr)\b/i;
const TECH_RE =
  /\b(tech(nical)?|coding|code\s*pair|pair\s*programm|live\s*coding|system\s*design|architecture|case\s*study|take[\s-]?home|assignment|sql|python|data\s*challenge|whiteboard|fachlich|technisches?\s*gespräch)\b/i;
const BEHAV_RE =
  /\b(behaviou?ral|behavioral|culture|values|soft\s*skills|stakeholder|leadership|conflict|tell\s*me\s*about\s*a\s*time|star\b|kompeten[cz]|persönlich(keit)?)\b/i;

function stepBlob(s: InterviewStep): string {
  return [s.short_name, s.title, s.description, s.with_people, s.notes, s.interview_notes].join("\n");
}

function classifyStep(s: InterviewStep): RejectionStage | null {
  const t = stepBlob(s);
  if (TECH_RE.test(t)) return "technical";
  if (BEHAV_RE.test(t)) return "behavioural";
  if (HR_RE.test(t)) return "hr_screen";
  return null;
}

/** Prefer the latest completed/failed interview step; otherwise the last step on the roadmap. */
function decisiveStep(app: Application): InterviewStep | null {
  const steps = [...app.interview_steps].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  if (!steps.length) return null;
  const failed = [...steps].reverse().find((s) => s.status === "failed");
  if (failed) return failed;
  const done = [...steps].reverse().find((s) => s.status === "complete" || s.status === "passed");
  if (done) return done;
  return steps[steps.length - 1];
}

/**
 * Where the rejection most likely happened.
 * - No interview steps → CV / ATS screen after apply.
 * - Otherwise → type of the last meaningful interview step.
 */
export function classifyRejectionStage(app: Application): RejectionStage {
  if (app.status !== "rejected") return "unknown";
  const steps = app.interview_steps ?? [];
  const history = app.status_history ?? [];
  if (!steps.length) {
    const onlyApplied = history.every((e) => e.to_status === "applied" || e.to_status === "pre_applied" || e.to_status === "rejected");
    return onlyApplied || history.every((e) => e.to_status !== "interviewing") ? "cv_screen" : "unknown";
  }
  const step = decisiveStep({ ...app, interview_steps: steps });
  if (!step) return "unknown";
  return classifyStep(step) ?? "hr_screen";
}

export interface ApplicationNoteChunk {
  source: "application" | "status" | "step_personal" | "step_interview";
  label: string;
  text: string;
}

/** All notes the user already typed into the tracker for this application. */
export function collectApplicationNotes(app: Application): ApplicationNoteChunk[] {
  const out: ApplicationNoteChunk[] = [];
  // Chat create commands are events, not notes — never treat them as feedback.
  const appNotes = userFacingAppNotes(app);
  if (appNotes) out.push({ source: "application", label: "Application notes", text: appNotes });
  for (const e of app.status_history) {
    if (e.note.trim()) out.push({ source: "status", label: `Status → ${e.to_status}`, text: e.note.trim() });
  }
  const steps = [...app.interview_steps].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  for (const s of steps) {
    const name = s.short_name || s.title || "Interview step";
    if (s.notes.trim()) out.push({ source: "step_personal", label: `${name} · personal notes`, text: s.notes.trim() });
    if (s.interview_notes.trim()) out.push({ source: "step_interview", label: `${name} · interview notes`, text: s.interview_notes.trim() });
  }
  return out;
}

export function applicationNotesCorpus(app: Application): string {
  return collectApplicationNotes(app)
    .map((c) => `[${c.label}]\n${c.text}`)
    .join("\n\n")
    .trim();
}

export interface StageAdvice {
  stage: RejectionStage;
  headline: string;
  /** What this stage usually means. */
  meaning: string;
  /** Concrete next actions (no invented CV facts). */
  actions: string[];
  /** Communication / skill labels to feed Learning Coach. */
  focusGaps: Array<{ label: string; kind: "skill" | "communication" }>;
  /** True when we should ask the user what went wrong (no useful notes). */
  needsConversation: boolean;
  /** Suggested chat prompts for Soarli. */
  talkPrompts: string[];
}

/** Stage-specific coaching. Uses notes + required_skills from the application; never invents experience. */
export function adviceForRejectionStage(app: Application, stage: RejectionStage, corpus: string): StageAdvice {
  const skills = [...new Set([...(app.required_skills ?? []), ...extractSkills(`${app.job_description}\n${corpus}`)])].slice(0, 6);
  const hasNotes = corpus.replace(/\s+/g, " ").trim().length >= 40;

  if (stage === "cv_screen") {
    return {
      stage,
      headline: REJECTION_STAGE_LABEL.cv_screen,
      meaning: "You were filtered before interviews — usually the CV didn’t pass ATS / recruiter scoring against the posting.",
      actions: [
        "Open Top matches for this role’s skills and apply only the CV tips that reword what’s already on your CV (add real metrics you can defend).",
        skills.length ? `Check the posting asks for: ${skills.join(", ")} — if you’ve used them, make that explicit in the CV bullets.` : "Compare your CV bullets to the posting’s must-have skills.",
        "Ask Soarli for a cover letter that only uses facts from your CV.",
      ],
      focusGaps: [
        { label: "Quantifying impact", kind: "communication" },
        { label: "Tailoring to the job", kind: "communication" },
        ...skills.slice(0, 2).map((label) => ({ label, kind: "skill" as const })),
      ],
      needsConversation: false,
      talkPrompts: [
        `Help me strengthen my CV for ${app.vacancy_title} at ${app.company_name} using only what’s already in my CV.`,
        "Show my top matches",
      ],
    };
  }

  if (stage === "hr_screen") {
    return {
      stage,
      headline: REJECTION_STAGE_LABEL.hr_screen,
      meaning: "You passed the CV gate but the first human conversation didn’t land — usually self-presentation, motivation, or “why us / why this role”.",
      actions: hasNotes
        ? [
            "Re-read your HR/screen notes below: tighten a 60-second “about me” that names the role and one concrete result from your CV.",
            "Prepare a specific “why this company” answer (product, market, or team — not generic passion).",
          ]
        : [
            "You didn’t leave notes on that HR step. Tell Soarli what they asked and how you answered — we’ll rebuild a clearer self-introduction together.",
            "Practise a short pitch: role you want → 1–2 proof points from your CV → why this company.",
          ],
      focusGaps: [
        { label: "Confident framing", kind: "communication" },
        { label: "Company research", kind: "communication" },
        { label: "Interview confidence", kind: "communication" },
      ],
      needsConversation: !hasNotes,
      talkPrompts: [
        `I was rejected after the HR screen at ${app.company_name} for ${app.vacancy_title}. Help me improve my self-presentation.`,
        hasNotes ? "" : `After the HR call at ${app.company_name}, here’s what happened: `,
      ].filter(Boolean),
    };
  }

  if (stage === "technical") {
    return {
      stage,
      headline: REJECTION_STAGE_LABEL.technical,
      meaning: "The technical round is where tool depth and problem-solving show. We only coach from your notes and the skills on the posting / your CV — never invent experience.",
      actions: hasNotes
        ? [
            "From your interview notes, list the questions or topics that felt weak.",
            skills.length ? `Prioritise practice on: ${skills.join(", ")} — only claim what your CV already supports.` : "Match weak topics to free courses in Learn next.",
            "Rewrite one answer with a real metric or example from your CV.",
          ]
        : [
            "There isn’t enough technical feedback in your step notes. Tell Soarli which topics or tasks went wrong (SQL, system design, take-home…).",
            "We’ll map those topics to verified learning resources — still without inventing CV claims.",
          ],
      focusGaps: [
        ...skills.slice(0, 3).map((label) => ({ label, kind: "skill" as const })),
        { label: "Quantifying impact", kind: "communication" },
      ],
      needsConversation: !hasNotes,
      talkPrompts: [
        `I was rejected after the technical interview at ${app.company_name}. Topics that went poorly: `,
        "What should I learn next?",
      ],
    };
  }

  if (stage === "behavioural") {
    return {
      stage,
      headline: REJECTION_STAGE_LABEL.behavioural,
      meaning: "Behavioural rounds test structured stories (STAR): Situation, Task, Action, Result — with a real outcome from your experience.",
      actions: [
        "Pick 3 stories from your CV (conflict, delivery under pressure, stakeholder pushback).",
        "Write each as STAR: Situation → Task → Action (your verbs) → Result (a number if you have one).",
        "Watch one short STAR guide and practise out loud once.",
      ],
      focusGaps: [
        { label: "Concrete examples (STAR)", kind: "communication" },
        { label: "Behavioural questions", kind: "communication" },
        { label: "Quantifying impact", kind: "communication" },
      ],
      needsConversation: !hasNotes,
      talkPrompts: [
        `Help me practise STAR answers for ${app.company_name} using only stories from my CV.`,
        "What should I learn next?",
      ],
    };
  }

  return {
    stage: "unknown",
    headline: REJECTION_STAGE_LABEL.unknown,
    meaning: "Your roadmap doesn’t clearly show which interview was last. Add short names to interview steps (HR, Technical, Behavioural) so coaching can specialise.",
    actions: [
      "Open the interview steps and set clear short names, or tell Soarli which round was last.",
      hasNotes ? "We’ll still use the notes you already saved." : "Add a few lines in interview notes about what was asked.",
    ],
    focusGaps: [{ label: "Interview confidence", kind: "communication" }],
    needsConversation: true,
    talkPrompts: [`I was rejected at ${app.company_name} for ${app.vacancy_title}. The last round was: `],
  };
}
