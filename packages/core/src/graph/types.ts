/**
 * Soarli Relate graph model (hackathon Part B).
 * Node `id` values reuse existing tracker / agent doc ids (Application.id, companyId(), skillId(), …).
 */

/** Funnel stages stored on Stage nodes and REACHED / AT_STAGE / ENDED_WITH edges. */
export const GRAPH_STAGES = [
  "ats_screening",
  "recruiter",
  "hiring_manager",
  "technical",
  "case_study",
  "final",
  "offer",
] as const;
export type GraphStageName = (typeof GRAPH_STAGES)[number];

/** Application.status in the graph. "no_response" = no reply after 4 weeks — never a Rejection. */
export const GRAPH_APP_STATUSES = [
  "pre_applied",
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "withdrawn",
  "no_response",
] as const;
export type GraphAppStatus = (typeof GRAPH_APP_STATUSES)[number];

export type WeaknessKind = "skill" | "communication";
export type InsightLevel = "observation" | "possible_pattern" | "pattern";

export interface GraphUser {
  id: string;
  name?: string;
}

export interface GraphSkill {
  id: string;
  name: string;
  category?: string;
}

export interface GraphWeakness {
  id: string;
  text: string;
  kind: WeaknessKind;
}

export interface GraphTopic {
  id: string;
  name: string;
}

export interface GraphJob {
  id: string;
  title: string;
  url?: string;
}

export interface GraphCompany {
  id: string;
  name: string;
}

export interface GraphIndustry {
  id: string;
  name: string;
}

export interface GraphRoleFamily {
  id: string;
  name: string;
}

export interface GraphApplication {
  id: string;
  status: GraphAppStatus;
  date?: string | null;
  /** Epoch ms when the user pressed Applied in Soarli (exact). */
  appliedAt?: number | null;
  /** Epoch ms of the job's posted/published time frozen from the application card. */
  jobPostedAt?: number | null;
  cvVersion?: string | null;
  archived?: boolean;
}

export interface GraphStage {
  id: string;
  name: GraphStageName;
}

export interface GraphInterviewStep {
  id: string;
  type: string;
  date?: string | null;
}

export interface GraphNote {
  id: string;
  text: string;
}

export interface GraphRejection {
  id: string;
  date: string;
  reasonText?: string;
  reasonKnown: boolean;
}

export interface GraphReply {
  id: string;
  type: string;
  score: number;
  date: string;
}

export interface GraphInsight {
  id: string;
  text: string;
  level: InsightLevel;
  confidence: number;
  evidenceCount: number;
}

export interface GraphCourse {
  id: string;
  title: string;
  provider: string;
  url: string;
  hours?: number | null;
  level?: string | null;
  free: boolean;
}

/** One parameterized Cypher statement (never concatenate values into the string). */
export interface GraphStatement {
  name: string;
  cypher: string;
  params?: Record<string, unknown>;
}

export interface GraphEnvelope {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  stats?: Record<string, number>;
  error?: string | null;
}

/** Sole I/O surface: every Relate call goes through a GraphSession. */
export interface GraphSession {
  run(statement: GraphStatement): Promise<GraphEnvelope>;
  close?(): Promise<void> | void;
}
