/**
 * Agent outputs as stored under users/{uid}/{collection}/{id} (Firestore emulator).
 * Every doc carries ids for user, company, job, application, skill/weakness and resource
 * so the data can be mirrored 1:1 into a graph (nodes = ids, edges = id fields).
 * Never stored: raw CV text, preferences, salary floor, visa status.
 */
import type { AgentEngine, AgentId, AgentRun } from "./types.ts";

export const AGENT_COLLECTIONS = {
  companies: "companies",
  skills: "skills",
  cvWeaknesses: "cvWeaknesses",
  interviewInsights: "interviewInsights",
  rejectionReasons: "rejectionReasons",
  replyEvaluations: "replyEvaluations",
  weaknesses: "weaknesses",
  learningResources: "learningResources",
  learningFeedback: "learningFeedback",
  followUps: "followUps",
  drafts: "drafts",
  agentRuns: "agentRuns",
} as const;

export type AgentCollection = (typeof AGENT_COLLECTIONS)[keyof typeof AGENT_COLLECTIONS];

interface BaseDoc {
  id: string;
  uid: string;
  createdAt: number;
  /** Which agent wrote it. */
  source: AgentId;
  engine: AgentEngine;
}

export interface CompanyDoc extends BaseDoc {
  name: string;
  normalized: string;
}

export type GapKind = "skill" | "communication";

export interface SkillDoc extends BaseDoc {
  label: string;
  kind: GapKind;
}

/** Job Scout: one row per (job, skill) gap or strength tip. */
export interface CvWeaknessDoc extends BaseDoc {
  jobId: string;
  companyId: string;
  skillId: string;
  skillLabel: string;
  /** missing = the posting asks for it and the CV doesn't show it; strengthen = in the CV but weakly evidenced. */
  kind: "missing" | "strengthen";
  tip: string;
  matchScore: number;
}

export type InsightKind = "went_well" | "weak_answer" | "suggestion";

/** Interview Coach: findings from pasted notes. `evidence` is always a quote from the user's own text. */
export interface InterviewInsightDoc extends BaseDoc {
  noteId: string;
  applicationId: string | null;
  companyId: string;
  kind: InsightKind;
  label: string;
  evidence: string;
  skillId: string | null;
}

export interface RejectionReasonDoc extends BaseDoc {
  noteId: string;
  applicationId: string | null;
  companyId: string;
  /** Normalised reason key, e.g. "more_experience". */
  reason: string;
  label: string;
  evidence: string;
  skillId: string | null;
}

export type ReplyKind = "cover_letter" | "recruiter_email" | "form_answer" | "interview_answer";

export const REPLY_CRITERIA = ["relevance", "evidence", "clarity", "tone", "length"] as const;
export type ReplyCriterion = (typeof REPLY_CRITERIA)[number];

/** Optimizer: one evaluated reply. Scores are 1–5 from the deterministic rubric so they're comparable over time. */
export interface ReplyEvaluationDoc extends BaseDoc {
  kind: ReplyKind;
  jobId: string | null;
  applicationId: string | null;
  companyId: string;
  scores: Record<ReplyCriterion, number>;
  /** Mean of the criteria, 1–5, one decimal. */
  overall: number;
  improvements: string[];
  improved: string;
  improvedEngine: AgentEngine;
  /** Gap ids detected in this reply (e.g. gap_no-metrics-in-answers, sk_sql). */
  gapIds: string[];
  gapLabels: string[];
  wordCount: number;
  /** The reply itself (the user's own text, private to the user). */
  text: string;
}

/** Where a learning gap came from (Phase 1 learning-plan evidence). */
export type WeaknessEvidenceOrigin = "your_notes" | "cv_analysis" | "stage_template";

/** One application (or CV-job compare) that revealed this gap. */
export interface WeaknessEvidence {
  /** Tracker application id when known. Older Job Scout writes may store a job id here. */
  applicationId: string;
  /** Feed/job id from Top matches — used to resolve applicationId at read time. */
  jobId?: string;
  company: string;
  stage?: string;
  origin: WeaknessEvidenceOrigin;
  at: number;
}

/** Recurring weakness node. Doc id = skillId so every agent upserts the same node. */
export interface WeaknessDoc extends BaseDoc {
  skillId: string;
  label: string;
  kind: GapKind;
  /** Which agents reported it and how often. */
  reportedBy: Partial<Record<AgentId, number>>;
  occurrences: number;
  lastSeenAt: number;
  /** Example refs (doc ids in other collections) for graph edges. */
  refs: string[];
  /**
   * Distinct applications that revealed this gap (deduped by applicationId on merge).
   * Old docs without `evidence` are treated as stage_template / unknown — level capped at observation.
   */
  evidence?: WeaknessEvidence[];
}

export interface LearningResourceDoc extends BaseDoc {
  resourceId: string;
  title: string;
  url: string;
  provider: string;
  format: "course" | "article" | "video" | "docs" | "book" | "programme";
  free: boolean;
  weaknessIds: string[];
  why: string;
  verifiedAt: string;
}

/** On-device tip rating (ids + enums only — never free text / CV / notes). */
export interface LearningFeedbackDoc {
  id: string;
  uid: string;
  createdAt: number;
  planId: string;
  gapIds: string[];
  gapLabels: string[];
  resourceIds: string[];
  formats: string[];
  rating: "helpful" | "not_helpful" | "different";
  reason?: "too_basic" | "too_advanced" | "too_long" | "wrong_topic" | "format";
  preferredFormat?: string;
  source: "chip" | "text";
  /** AnswerScope period the tips were shown in (ranking only — never evidence). */
  scopePeriod?: "all history" | "last 30 days" | "last week";
  scopeIndustry?: string;
  scopeRejectionIds?: string[];
}

export interface FollowUpDoc extends BaseDoc {
  applicationId: string;
  companyId: string;
  action: "follow_up_now" | "wait" | "thank_you" | "check_in";
  dueOn: string;
  channel: "email" | "linkedin";
  reason: string;
  /** Date the plan is anchored on (applied / interview day). */
  anchor: string;
  stepTitle?: string;
  answerExpectedOn?: string;
}

/** Writer: metadata of a generated draft. The text itself stays in the chat (it may quote the CV). */
export interface DraftDoc extends BaseDoc {
  kind: "cover_letter" | "recruiter_reply" | "follow_up_email" | "application_answer";
  jobId: string | null;
  applicationId: string | null;
  companyId: string;
  followUpId: string | null;
  wordCount: number;
  /** Numbers the model added that weren't in the CV/posting, replaced with placeholders. */
  replacedNumbers: number;
}

export type AgentRunDoc = AgentRun & { uid: string };
