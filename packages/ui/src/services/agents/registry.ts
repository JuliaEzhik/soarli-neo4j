import type { Agent, SpecialistId } from "@soarli/core";
import type { AgentContext } from "./context.ts";
import { followUpAgent } from "./specialists/followUp.ts";
import { interviewCoachAgent } from "./specialists/interviewCoach.ts";
import { jobScoutAgent } from "./specialists/jobScout.ts";
import { learningCoachAgent } from "./specialists/learningCoach.ts";
import { optimizerAgent } from "./specialists/optimizer.ts";
import { trackerAgent } from "./specialists/tracker.ts";
import { writerAgent } from "./specialists/writer.ts";

export type AgentRegistry = Partial<Record<SpecialistId, Agent<AgentContext>>>;

/** Specialists the Manager can route to. */
export const AGENT_REGISTRY: AgentRegistry = {
  jobScout: jobScoutAgent,
  tracker: trackerAgent,
  followUp: followUpAgent,
  interviewCoach: interviewCoachAgent,
  writer: writerAgent,
  learningCoach: learningCoachAgent,
  optimizer: optimizerAgent,
};
