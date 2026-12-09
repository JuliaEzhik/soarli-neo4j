import type { AgentStore, Application, Job } from "@soarli/core";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AssistantMessage } from "../assistant/types.ts";
import type { FeedDoc } from "../data.ts";

/** What every specialist receives. Context is shared only through `store` and the live app data. */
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
  /** Chat only: state of the conversational tracker engine (multi-step email/interview flows). */
  legacy?: { runtime: AssistantRuntimeState; recentMessages: AssistantMessage[] };
}

export interface LegacyData {
  reply: AssistantMessage;
  runtime: AssistantRuntimeState;
}
