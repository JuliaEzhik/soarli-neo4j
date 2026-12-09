import { AGENT_META, type Agent } from "@soarli/core";
import type { AgentContext } from "../context.ts";
import { runLegacyEngine } from "./legacy.ts";

export const interviewCoachAgent: Agent<AgentContext> = {
  meta: AGENT_META.interviewCoach,
  async run(req, ctx) {
    return runLegacyEngine("interviewCoach", req, ctx);
  },
};
