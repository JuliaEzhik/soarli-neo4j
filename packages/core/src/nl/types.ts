import type { AgentId } from "../agents/types.ts";

/** Relate graph read kinds answered in Manager chat (same ids as graphReads). */
export type GraphReadKind =
  | "whatWentWrong"
  | "whereToFocus"
  | "whatToLearnNext"
  | "everythingForCompany"
  | "alreadyApplied"
  | "rejectionsByIndustry";

export type SignalMode = "anyOf" | "allOf";

/** Weighted word/phrase group for the Phase 2 scorer. Matched with word boundaries. */
export interface SignalGroup {
  terms: string[];
  weight: number;
  mode: SignalMode;
  /** Optional max distance (in tokens) between matched terms for allOf. */
  window?: number;
}

export type IntentRoute =
  | { agent: AgentId; intent: string }
  | { graph: GraphReadKind };

export interface IntentDef {
  id: string;
  route: IntentRoute;
  /** One sentence for Gemini Nano: when to pick this intent. */
  useWhen: string;
  /** One sentence for Gemini Nano: when NOT to pick this intent. */
  notFor: string;
  /** Casual EN + DE examples. Must never reuse the paraphrase eval corpus. */
  examples: string[];
  positive: SignalGroup[];
  negative: SignalGroup[];
  needsCompany?: boolean;
  slots?: string[];
}

export function isGraphRoute(route: IntentRoute): route is { graph: GraphReadKind } {
  return "graph" in route;
}

export function isAgentRoute(route: IntentRoute): route is { agent: AgentId; intent: string } {
  return "agent" in route;
}
