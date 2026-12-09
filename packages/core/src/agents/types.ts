import type { Engine, Where } from "../types.ts";

/** The Manager is the only agent the user talks to; specialists never call each other. */
export type SpecialistId = "jobScout" | "tracker" | "followUp" | "interviewCoach" | "writer" | "learningCoach" | "optimizer";
export type AgentId = "manager" | SpecialistId;

export const SPECIALIST_IDS: readonly SpecialistId[] = ["jobScout", "tracker", "followUp", "interviewCoach", "writer", "learningCoach", "optimizer"];

export interface AgentMeta {
  id: AgentId;
  label: string;
  /** One line, shown in the trace panel and used in the router prompt. */
  description: string;
  /** Intents this agent accepts. The Manager rejects anything else. */
  intents: readonly string[];
}

export const AGENT_META: Record<AgentId, AgentMeta> = {
  manager: {
    id: "manager",
    label: "Soarli (Manager)",
    description: "Understands the request, routes it to one specialist and composes the answer. Handles greetings and general job-search chat.",
    intents: ["general", "daily_plan"],
  },
  jobScout: {
    id: "jobScout",
    label: "Job Scout",
    description: "Recommends the best-matching jobs for the CV and gives concrete CV tips per job. Also open positions, fit comparison, search filters, company research.",
    intents: ["top_matches", "cv_tips", "legacy"],
  },
  tracker: {
    id: "tracker",
    label: "Tracker",
    description: "Works in My applications: statuses (including “I’ve been rejected from X”), dates, interviews, CV version, documents, archive (never hard delete), pasted recruiting emails, duplicate/repost checks.",
    intents: ["archive", "unarchive", "list_archived", "set_cv_version", "add_document", "check_duplicate", "legacy"],
  },
  followUp: {
    id: "followUp",
    label: "Follow-up",
    description: "Finds stale applications waiting for a reply and proposes when/how to nudge. Not for reporting rejections (that is Tracker).",
    intents: ["stale", "plan_for_company"],
  },
  interviewCoach: {
    id: "interviewCoach",
    label: "Interview Coach",
    description: "Learns from rejected applications in My applications: uses roadmap stage + stored interview/personal notes. Also patterns and interview prep.",
    intents: ["from_application", "analyze_notes", "patterns", "legacy"],
  },
  writer: {
    id: "writer",
    label: "Writer",
    description: "Drafts cover letters, recruiter replies, follow-up emails and answers to application questions in the user's style.",
    intents: ["cover_letter", "recruiter_reply", "follow_up_email", "application_answer"],
  },
  learningCoach: {
    id: "learningCoach",
    label: "Learning Coach",
    description: "Reads stored weaknesses and recommends real, verified learning resources (courses, articles, videos) grouped by weakness.",
    intents: ["recommend", "feedback", "search_online"],
  },
  optimizer: {
    id: "optimizer",
    label: "Optimizer",
    description: "Scores a pasted cover letter, recruiter email, form answer or interview answer per criterion, suggests 1–3 improvements and an improved version; tracks recurring weaknesses.",
    intents: ["evaluate", "progress"],
  },
};

export type AgentEngine = Engine | "none";

/** Pointer to a stored Firestore doc (users/{uid}/{collection}/{id}). */
export interface StoredRef {
  collection: string;
  id: string;
}

/** A specialist may *suggest* work for another specialist. Only the Manager decides whether to run it. */
export interface Handoff {
  to: SpecialistId;
  intent: string;
  args: Record<string, unknown>;
  reason: string;
  /** Run in the same turn (no user decision needed). Otherwise offered as a choice chip. */
  auto: boolean;
  /** Chip label when not auto. */
  label?: string;
}

export interface AgentRequest<A extends Record<string, unknown> = Record<string, unknown>> {
  requestId: string;
  text: string;
  intent: string;
  args: A;
}

export interface AgentResult<D = unknown> {
  agent: AgentId;
  intent: string;
  ok: boolean;
  /** Markdown for the chat bubble. */
  text: string;
  /** Structured payload (JSON-serialisable) for screens. */
  data: D;
  engine: AgentEngine;
  where: Where;
  stored: StoredRef[];
  handoffs?: Handoff[];
  choices?: Array<{ label: string; value: string }>;
  error?: string;
}

export interface TraceStep {
  agent: AgentId;
  /** e.g. "route", "top_matches", "handoff→writer". */
  action: string;
  ok: boolean;
  ms: number;
  engine: AgentEngine;
  where?: Where;
  note?: string;
}

export type RouteSource = "llm" | "rules" | "ui" | "sticky" | "context";

export interface RouteDecision {
  agent: AgentId;
  intent: string;
  args: Record<string, unknown>;
  confidence: number;
  source: RouteSource;
  reason: string;
  /** Specialists the Manager runs after the primary one, in order (Manager-orchestrated, never agent-to-agent). */
  followUps?: Array<{ to: SpecialistId; intent: string; args: Record<string, unknown> }>;
}

export interface AgentRun {
  id: string;
  at: number;
  /** Short request summary — never the CV. Truncated user text. */
  request: string;
  route: RouteDecision;
  /** Rule-router pick when the LLM decided (lets the trace show disagreements). */
  rulesRoute?: Pick<RouteDecision, "agent" | "intent" | "confidence">;
  steps: TraceStep[];
  agents: AgentId[];
  ok: boolean;
  totalMs: number;
}

/** Shared agent contract. `Ctx` is supplied by the host (the UI binds Firebase, the CV and stored data). */
export interface Agent<Ctx, D = unknown> {
  meta: AgentMeta;
  run(req: AgentRequest, ctx: Ctx): Promise<AgentResult<D>>;
}

export function emptyResult(agent: AgentId, intent: string, text: string, ok = true): AgentResult<null> {
  return { agent, intent, ok, text, data: null, engine: "none", where: "LOCAL", stored: [] };
}
