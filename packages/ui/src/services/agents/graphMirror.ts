/**
 * Mirror live tracker applications into Relate after agent turns (Part D).
 * No-op when `ctx.graph` is missing (browser WASM not opened yet).
 */
import { syncUserApplications, type GraphSyncResult } from "@soarli/core";
import type { AgentContext } from "./context.ts";

export async function mirrorApplicationsToGraph(ctx: AgentContext): Promise<GraphSyncResult | null> {
  if (!ctx.graph) return null;
  const profileName =
    (ctx.app.profile as { displayName?: string; name?: string } | null)?.displayName ||
    (ctx.app.profile as { displayName?: string; name?: string } | null)?.name ||
    undefined;
  return syncUserApplications(ctx.graph, {
    userId: ctx.uid,
    userName: profileName,
    applications: ctx.applications.filter((a) => !a.archived),
    now: ctx.now,
    recompute: true,
  });
}
