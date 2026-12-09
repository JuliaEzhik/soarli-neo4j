import type { AgentEngine, AgentId, AgentRequest, AgentResult } from "@soarli/core";
import { handleAssistantTurn } from "../../assistant/orchestrator.ts";
import type { AgentContext, LegacyData } from "../context.ts";

const CLOUD_ASK = /\b(research|prep|prepare|brief)\b/i;

/**
 * Runs Soarli's original conversational engine (tracker flows, pasted emails, filters, fit comparison,
 * company research, interview prep). Specialists own the intents; the engine is their shared toolset.
 */
export async function runLegacyEngine(agent: AgentId, req: AgentRequest, ctx: AgentContext): Promise<AgentResult<LegacyData | null>> {
  if (!ctx.legacy) {
    return { agent, intent: req.intent, ok: false, text: "Ask this in the Soarli chat.", data: null, engine: "none", where: "LOCAL", stored: [] };
  }
  const out = await handleAssistantTurn({
    text: req.text,
    ctx: ctx.app,
    applications: ctx.applications.filter((a) => !a.archived),
    feeds: ctx.feeds,
    jobs: ctx.jobs,
    runtime: ctx.legacy.runtime,
    recentMessages: ctx.legacy.recentMessages,
    signal: ctx.signal,
  });
  const engine: AgentEngine = CLOUD_ASK.test(req.text) ? "cloud" : "rules";
  return {
    agent,
    intent: req.intent,
    ok: out.reply.status !== "error",
    text: out.reply.text,
    data: { reply: out.reply, runtime: out.runtime },
    engine,
    where: engine === "cloud" ? "CLOUD" : "LOCAL",
    stored: [],
  };
}
