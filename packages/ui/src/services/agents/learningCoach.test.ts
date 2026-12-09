import { MemoryAgentStore, reportWeaknesses, skillId, type LearningResourceDoc, type WeaknessDoc } from "@soarli/core";
import { describe, expect, it } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AgentContext } from "./context.ts";
import { runManager } from "./manager.ts";
import { learningCoachAgent, type LearningCoachData } from "./specialists/learningCoach.ts";

function ctx(): AgentContext {
  return {
    app: {
      device: "unavailable",
      runner: { text: async () => ({ text: "", where: "LOCAL" }), json: async () => ({ data: {}, where: "LOCAL" }) },
    } as unknown as SoarliContext,
    uid: "u1",
    jobs: [],
    applications: [],
    feeds: [],
    store: new MemoryAgentStore(),
    now: new Date("2026-12-09T12:00:00Z"),
  };
}

describe("Learning Coach specialist", () => {
  it("recommends verified resources for stored weaknesses and persists them", async () => {
    const c = ctx();
    await reportWeaknesses(c.store, c.uid, [
      { skillId: skillId("SQL"), label: "SQL", kind: "skill", agent: "jobScout", engine: "rules", ref: "cv1" },
      { skillId: skillId("Quantifying impact", "communication"), label: "Quantifying impact", kind: "communication", agent: "optimizer", engine: "rules", ref: "ev1" },
    ]);

    const out = await runManager({ text: "What should I learn next?", route: { agent: "learningCoach", intent: "recommend" } }, c, {
      learningCoach: learningCoachAgent,
    });
    expect(out.run.agents).toEqual(["manager", "learningCoach"]);
    const data = out.results[0].data as LearningCoachData;
    expect(data.resourceCount).toBeGreaterThan(0);
    expect(data.groups.some((g) => g.label === "SQL")).toBe(true);
    expect(data.groups.every((g) => g.resources.every((r) => r.url.startsWith("https://")))).toBe(true);
    expect(out.reply.text).toMatch(/http/);

    const saved = await c.store.list<LearningResourceDoc>("learningResources");
    expect(saved.length).toBe(data.resourceCount);
    expect(saved[0].source).toBe("learningCoach");
  });

  it("explains when nothing is stored yet", async () => {
    const c = ctx();
    const out = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    expect(out.results[0].ok).toBe(true);
    expect((out.results[0].data as LearningCoachData).resourceCount).toBe(0);
    expect(out.reply.text).toMatch(/Top matches|Coach/);
    expect(await c.store.list<WeaknessDoc>("weaknesses")).toHaveLength(0);
  });
});
