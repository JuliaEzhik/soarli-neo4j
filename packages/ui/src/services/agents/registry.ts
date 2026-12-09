import type { Agent, SpecialistId } from "@soarli/core";
import type { AgentContext } from "./context.ts";
import { interviewCoachAgent } from "./specialists/interviewCoach.ts";
import { jobScoutAgent } from "./specialists/jobScout.ts";
import { trackerAgent } from "./specialists/tracker.ts";

export type AgentRegistry = Partial<Record<SpecialistId, Agent<AgentContext>>>;

/** Specialists the Manager can route to. */
export const AGENT_REGISTRY: AgentRegistry = {
  jobScout: jobScoutAgent,
  tracker: trackerAgent,
  interviewCoach: interviewCoachAgent,
};
