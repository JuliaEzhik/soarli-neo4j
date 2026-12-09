/**
 * Mirror live tracker applications into Relate after agent turns (Part D).
 * No-op when `ctx.graph` is missing (browser WASM not opened yet).
 */
import {
  recomputeInsights,
  syncRevealedGap,
  syncUserApplications,
  type GraphSyncResult,
  type WeaknessDoc,
} from "@soarli/core";
import type { AgentContext } from "./context.ts";

export async function mirrorApplicationsToGraph(ctx: AgentContext): Promise<GraphSyncResult | null> {
  if (!ctx.graph) return null;
  const profileName =
    (ctx.app.profile as { displayName?: string; name?: string } | null)?.displayName ||
    (ctx.app.profile as { displayName?: string; name?: string } | null)?.name ||
    undefined;
  const weaknesses = await ctx.store.list<WeaknessDoc>("weaknesses", { limit: 50 }).catch(() => [] as WeaknessDoc[]);
  const gapIds = [...new Set(weaknesses.map((w) => w.skillId).filter(Boolean))];

  // Seed courses first; defer insight recompute until REVEALED_GAP links exist.
  const sync = await syncUserApplications(ctx.graph, {
    userId: ctx.uid,
    userName: profileName,
    applications: ctx.applications.filter((a) => !a.archived),
    gapIds,
    now: ctx.now,
    recompute: false,
  });

  for (const w of weaknesses) {
    if (!w.skillId || !w.label) continue;
    const kind = w.kind === "communication" ? "communication" : "skill";
    const appIds = [
      ...new Set([
        ...(w.evidence ?? []).map((e) => e.applicationId).filter(Boolean),
        ...(w.refs ?? []).filter(Boolean),
      ]),
    ];
    for (const applicationId of appIds) {
      if (!ctx.applications.some((a) => a.id === applicationId)) continue;
      await syncRevealedGap(
        ctx.graph,
        applicationId,
        { id: w.skillId, text: w.label, kind },
        w.source || "weakness",
      ).catch(() => undefined);
    }
  }

  const again = await recomputeInsights(ctx.graph, ctx.uid);
  return {
    ...sync,
    insights: again.insights,
    wrote: [...new Set([...sync.wrote, "insight.recompute"])],
  };
}
