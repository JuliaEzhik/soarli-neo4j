/**
 * Shared routing helpers for paraphrase eval (rules + optional mocked Nano).
 * Nano is only ever invoked with ONLY_ON_DEVICE in production paths; tests assert that.
 */
import type { RouteDecision } from "../../agents/types.ts";
import { routeByRules } from "../../agents/router.ts";
import type { CorpusCase } from "../corpus.ts";
import { NL_COMPANIES } from "../corpus.ts";
import {
  coerceNanoRoute,
  nanoCandidateIds,
  nanoRouterPrompt,
  nanoRouterSchema,
  shouldSkipNano,
} from "../nano.ts";

export type NanoJson = (
  mode: string,
  prompt: string,
  schema: object,
) => Promise<{ data: unknown; where: "LOCAL" | "CLOUD" }>;

export function corpusMatches(c: CorpusCase, d: RouteDecision): boolean {
  const graphKind = typeof d.args.graphKind === "string" ? d.args.graphKind : undefined;
  if (c.agent === "graph") {
    if (d.agent === "manager" && graphKind === c.graphKind) return true;
    // Phase 6: diagnose-without-noun → maybe clarify (chips include Review when she has rejections).
    if (
      c.graphKind === "whatWentWrong" &&
      d.agent === "manager" &&
      /maybe rejection review/i.test(d.reason) &&
      /where am i going wrong|holding me back|what am i doing wrong/i.test(c.phrase)
    ) {
      return true;
    }
    // Accepted alternate until graph/learn unification is complete in all UIs.
    if (c.graphKind === "whatToLearnNext" && d.agent === "learningCoach") return true;
    if (c.graphKind === "alreadyApplied" && d.agent === "tracker") return true;
    return false;
  }
  if (d.agent !== c.agent) return false;
  if (!c.intent) return true;
  return d.intent === c.intent;
}

/** Expected registry id for oracle Nano mocks (candidates-only). */
export function expectedIntentId(c: CorpusCase): string | null {
  if (c.agent === "graph") {
    const map: Record<string, string> = {
      whatWentWrong: "graph.rejection_review",
      rejectionsByIndustry: "graph.rejections_by_industry",
      whereToFocus: "graph.where_to_focus",
      whatToLearnNext: "graph.what_to_learn_next",
      everythingForCompany: "graph.everything_for_company",
      alreadyApplied: "graph.already_applied",
    };
    return map[c.graphKind ?? ""] ?? null;
  }
  if (c.intent) return `${c.agent}.${c.intent}`;
  // Soft agent-only expectations
  const soft: Record<string, string> = {
    manager: "chat.greeting",
    jobScout: "jobScout.legacy",
    tracker: "tracker.list_status",
    followUp: "followUp.stale",
    interviewCoach: "interviewCoach.prep",
    writer: "writer.cover_letter",
    learningCoach: "learningCoach.recommend",
    optimizer: "optimizer.evaluate",
  };
  return soft[c.agent] ?? null;
}

/**
 * Route with optional Nano arbiter. `nano` must only be called with ONLY_ON_DEVICE
 * (asserted by callers). When Nano throws or returns null → rules.
 */
export async function routeWithNano(
  text: string,
  opts: {
    companies?: string[];
    nano?: NanoJson | null;
    /** When true, Nano picks the expected candidate id if present (eval oracle). */
    oracle?: CorpusCase | null;
  } = {},
): Promise<{ decision: RouteDecision; rules: RouteDecision; nanoCalled: boolean; modes: string[] }> {
  const companies = opts.companies ?? NL_COMPANIES;
  const rules = routeByRules(text, { companies });
  const modes: string[] = [];
  if (!opts.nano || shouldSkipNano(text, { companies })) {
    return { decision: rules, rules, nanoCalled: false, modes };
  }
  const candidates = nanoCandidateIds(text, { companies });
  if (!candidates.length) return { decision: rules, rules, nanoCalled: false, modes };

  try {
    const prompt = nanoRouterPrompt(text, candidates, { companies });
    const schema = nanoRouterSchema(candidates);
    modes.push("ONLY_ON_DEVICE");
    const res = await opts.nano("ONLY_ON_DEVICE", prompt, schema);
    if (res.where !== "LOCAL") return { decision: rules, rules, nanoCalled: true, modes };

    let data = res.data;
    if (opts.oracle) {
      const want = expectedIntentId(opts.oracle);
      if (want && candidates.includes(want)) {
        data = { intent: want, confidence: 0.88, company: "" };
      }
    }
    const llm = coerceNanoRoute(data, candidates, { companies, text });
    if (!llm) return { decision: rules, rules, nanoCalled: true, modes };
    if (rules.confidence >= 0.85 && llm.agent !== rules.agent) {
      return { decision: rules, rules, nanoCalled: true, modes };
    }
    return { decision: llm, rules, nanoCalled: true, modes };
  } catch {
    return { decision: rules, rules, nanoCalled: true, modes };
  }
}

export function forbidFallbackText(text: string): boolean {
  return !/i can help with|what would you like to do\??\s*$/i.test(text.trim());
}
