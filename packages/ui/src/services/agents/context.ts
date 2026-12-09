import type { AgentStore, Application, GraphSession, Job } from "@soarli/core";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AssistantMessage } from "../assistant/types.ts";
import type { FeedDoc } from "../data.ts";

/** What every specialist receives. Context is shared through `store` (Firestore) and optional Relate `graph`. */
export interface AgentContext {
  app: SoarliContext;
  uid: string;
  jobs: Job[];
  applications: Application[];
  feeds: FeedDoc[];
  store: AgentStore;
  now: Date;
  signal?: AbortSignal;
  /** Writes users/{uid}/applications/{id}; defaults to Firestore. */
  writeApplication?: (app: Application) => Promise<void>;
  /** Local Relate session (WASM OPFS or Node). Specialists never open the store themselves. */
  graph?: GraphSession;
  /** Chat only: state of the conversational tracker engine (multi-step email/interview flows). */
  legacy?: { runtime: AssistantRuntimeState; recentMessages: AssistantMessage[] };
}

export interface LegacyData {
  reply: AssistantMessage;
  runtime: AssistantRuntimeState;
}
