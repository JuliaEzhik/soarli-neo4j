import { AGENT_META, type Agent } from "@soarli/core";
import type { AgentContext } from "../context.ts";
import { runLegacyEngine } from "./legacy.ts";

export const jobScoutAgent: Agent<AgentContext> = {
  meta: AGENT_META.jobScout,
  async run(req, ctx) {
    return runLegacyEngine("jobScout", req, ctx);
  },
};
