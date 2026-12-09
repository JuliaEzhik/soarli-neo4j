import type { AgentStore, Application, Job } from "@soarli/core";
import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from "react";
import type { AgentContext } from "../services/agents/context.ts";
import { FirestoreAgentStore } from "../services/agents/firestoreStore.ts";
import { runManager, type ManagerOutcome, type ManagerRequest } from "../services/agents/manager.ts";
import type { FeedDoc } from "../services/data.ts";
import { useSoarli } from "./SoarliProvider.tsx";

export interface AgentsContextValue {
  store: FirestoreAgentStore;
  /** Every request — chat or screen — goes through the Manager. */
  dispatch(req: ManagerRequest, extra?: Pick<AgentContext, "signal" | "legacy">): Promise<ManagerOutcome>;
}

const Ctx = createContext<AgentsContextValue | null>(null);

export function useAgents(): AgentsContextValue {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAgents must be used inside <AgentsProvider>");
  return c;
}

export function AgentsProvider({
  jobs,
  applications,
  feeds,
  children,
}: {
  jobs: Job[];
  applications: Application[];
  feeds: FeedDoc[];
  children: ReactNode;
}) {
  const app = useSoarli();
  const uid = app.user?.uid ?? "anonymous";
  const store = useMemo(() => new FirestoreAgentStore(app.services.db, uid), [app.services.db, uid]);
  const latest = useRef({ app, jobs, applications, feeds });
  latest.current = { app, jobs, applications, feeds };

  const dispatch = useCallback(
    (req: ManagerRequest, extra: Pick<AgentContext, "signal" | "legacy"> = {}) => {
      const cur = latest.current;
      const ctx: AgentContext = {
        app: cur.app,
        uid,
        jobs: cur.jobs,
        applications: cur.applications,
        feeds: cur.feeds,
        store: store as AgentStore,
        now: new Date(),
        ...extra,
      };
      return runManager(req, ctx);
    },
    [store, uid],
  );

  const value = useMemo(() => ({ store, dispatch }), [store, dispatch]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
