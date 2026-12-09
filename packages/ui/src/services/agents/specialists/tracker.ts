import { AGENT_META, type Agent } from "@soarli/core";
import type { AgentContext } from "../context.ts";
import { runLegacyEngine } from "./legacy.ts";

export const trackerAgent: Agent<AgentContext> = {
  meta: AGENT_META.tracker,
  async run(req, ctx) {
    return runLegacyEngine("tracker", req, ctx);
  },
};
