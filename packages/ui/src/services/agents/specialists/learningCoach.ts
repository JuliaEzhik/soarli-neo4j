import {
  AGENT_META,
  formatRecommendationMarkdown,
  groupByWeakness,
  matchResources,
  stableId,
  type Agent,
  type AgentRequest,
  type AgentResult,
  type LearningResourceDoc,
  type MatchedResource,
  type StoredRef,
  type WeaknessDoc,
} from "@soarli/core";
import type { AgentContext } from "../context.ts";
import { learnNextFromGraph, levelLabel } from "../graphReads.ts";

export interface LearnGroup {
  skillId: string;
  label: string;
  kind: WeaknessDoc["kind"];
  occurrences: number;
  reportedBy: WeaknessDoc["reportedBy"];
  resources: Array<{
    id: string;
    title: string;
    url: string;
    provider: string;
    format: LearningResourceDoc["format"];
    free: boolean;
    why: string;
    verifiedAt: string;
  }>;
}

export interface PatternLearnGroup {
  insight: string;
  level: string;
  levelLabel: string;
  courses: Array<{ title: string; provider: string; url: string; free: boolean }>;
}

export interface LearningCoachData {
  groups: LearnGroup[];
  /** Courses grouped under graph Patterns / Possible patterns (Part F). */
  patternGroups: PatternLearnGroup[];
  weaknessCount: number;
  resourceCount: number;
}

type Result = AgentResult<LearningCoachData>;

function toGroups(weaknesses: WeaknessDoc[], matches: MatchedResource[]): LearnGroup[] {
  return groupByWeakness(weaknesses, matches).map(({ weakness: w, resources }) => ({
    skillId: w.skillId,
    label: w.label,
    kind: w.kind,
    occurrences: w.occurrences,
    reportedBy: w.reportedBy,
    resources: resources.map((m) => ({
      id: m.resource.id,
      title: m.resource.title,
      url: m.resource.url,
      provider: m.resource.provider,
      format: m.resource.format,
      free: m.resource.free,
      why: m.why,
      verifiedAt: m.verifiedAt,
    })),
  }));
}

async function storeMatches(ctx: AgentContext, matches: MatchedResource[]): Promise<StoredRef[]> {
  const now = ctx.now.getTime();
  const stored: StoredRef[] = [];
  for (const m of matches) {
    const id = stableId("lr", m.resource.id, ...m.weaknessIds.slice().sort());
    const doc: LearningResourceDoc = {
      id,
      uid: ctx.uid,
      createdAt: now,
      source: "learningCoach",
      engine: "rules",
      resourceId: m.resource.id,
      title: m.resource.title,
      url: m.resource.url,
      provider: m.resource.provider,
      format: m.resource.format,
      free: m.resource.free,
      weaknessIds: m.weaknessIds,
      why: m.why,
      verifiedAt: m.verifiedAt,
    };
    await ctx.store.put("learningResources", doc);
    stored.push({ collection: "learningResources", id });
  }
  return stored;
}

async function recommend(_req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const weaknesses = await ctx.store.list<WeaknessDoc>("weaknesses", { limit: 50 });
  const matches = matchResources(weaknesses, { perWeakness: 2 });
  const groups = toGroups(weaknesses, matches);
  const stored = matches.length ? await storeMatches(ctx, matches) : [];

  let patternGroups: PatternLearnGroup[] = [];
  if (ctx.graph) {
    try {
      const fromGraph = await learnNextFromGraph(ctx.graph, ctx.uid);
      patternGroups = fromGraph.map((g) => ({
        insight: g.insight,
        level: g.level,
        levelLabel: levelLabel(g.level),
        courses: g.courses,
      }));
    } catch {
      patternGroups = [];
    }
  }

  const weaknessMd = formatRecommendationMarkdown(
    groups.map((g) => ({
      weakness: {
        id: g.skillId,
        uid: ctx.uid,
        createdAt: 0,
        source: "learningCoach",
        engine: "rules",
        skillId: g.skillId,
        label: g.label,
        kind: g.kind,
        reportedBy: g.reportedBy,
        occurrences: g.occurrences,
        lastSeenAt: 0,
        refs: [],
      },
      resources: matches.filter((m) => m.weaknessIds.includes(g.skillId)),
    })),
  );
  const patternMd = patternGroups.length
    ? [
        "### From your local graph patterns",
        ...patternGroups.flatMap((g) => [
          `**${g.levelLabel}** — ${g.insight}`,
          ...g.courses.map((c) => `- [${c.title}](${c.url})${c.provider ? ` · ${c.provider}` : ""}`),
          "",
        ]),
      ].join("\n")
    : "";

  return {
    agent: "learningCoach",
    intent: "recommend",
    ok: true,
    text: [patternMd, weaknessMd].filter(Boolean).join("\n\n") || "No learning matches yet.",
    data: { groups, patternGroups, weaknessCount: weaknesses.length, resourceCount: matches.length },
    engine: "rules",
    where: "LOCAL",
    stored,
  };
}

export const learningCoachAgent: Agent<AgentContext> = {
  meta: AGENT_META.learningCoach,
  async run(req, ctx) {
    if (req.intent === "recommend") return recommend(req, ctx);
    return {
      agent: "learningCoach",
      intent: req.intent,
      ok: false,
      text: `Learning Coach doesn’t handle “${req.intent}”. Ask what to learn next.`,
      data: { groups: [], patternGroups: [], weaknessCount: 0, resourceCount: 0 },
      engine: "none",
      where: "LOCAL",
      stored: [],
    };
  },
};
