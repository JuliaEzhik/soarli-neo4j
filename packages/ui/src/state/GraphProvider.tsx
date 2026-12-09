/**
 * Owns the browser Relate session (WASM worker + OPFS). Optional: if open fails, agents run without a graph.
 */
import { loadMiraDemo, type GraphSession } from "@soarli/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { openBrowserGraph, type BrowserGraph } from "../services/agents/relateBrowser.ts";

export type GraphMode = "opfs" | "memory" | "unavailable" | "loading";

export interface GraphContextValue {
  graph: GraphSession | null;
  mode: GraphMode;
  busy: boolean;
  loadDemo: (opts?: { userId?: string; userName?: string }) => Promise<{ applications: number; insights: number }>;
  deleteGraph: () => Promise<void>;
}

const Ctx = createContext<GraphContextValue | null>(null);

export function useGraph(): GraphContextValue {
  const c = useContext(Ctx);
  if (!c) throw new Error("useGraph must be used inside <GraphProvider>");
  return c;
}

/** Optional hook when Settings may render outside GraphProvider (tests). */
export function useGraphOptional(): GraphContextValue | null {
  return useContext(Ctx);
}

export function GraphProvider({ children }: { children: ReactNode }) {
  const [browser, setBrowser] = useState<BrowserGraph | null>(null);
  const [mode, setMode] = useState<GraphMode>("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    let handle: BrowserGraph | null = null;
    try {
      handle = openBrowserGraph();
    } catch {
      if (alive) {
        setMode("unavailable");
        setBrowser(null);
      }
      return;
    }
    setBrowser(handle);
    void handle
      .mode()
      .then((m) => {
        if (alive) setMode(m);
      })
      .catch(() => {
        if (alive) setMode("unavailable");
      });
    return () => {
      alive = false;
      handle?.terminate();
    };
  }, []);

  const loadDemo = useCallback(
    async (opts?: { userId?: string; userName?: string }) => {
      if (!browser || mode === "unavailable") throw new Error("Local graph is unavailable in this browser.");
      setBusy(true);
      try {
        return await loadMiraDemo(browser, opts);
      } finally {
        setBusy(false);
      }
    },
    [browser, mode],
  );

  const deleteGraph = useCallback(async () => {
    if (!browser || mode === "unavailable") throw new Error("Local graph is unavailable in this browser.");
    setBusy(true);
    try {
      await browser.run({
        name: "graph.wipe",
        cypher: "MATCH (n) DETACH DELETE n RETURN count(*) AS deleted",
      });
    } finally {
      setBusy(false);
    }
  }, [browser, mode]);

  const value = useMemo<GraphContextValue>(
    () => ({
      graph: mode === "unavailable" ? null : browser,
      mode,
      busy,
      loadDemo,
      deleteGraph,
    }),
    [browser, mode, busy, loadDemo, deleteGraph],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
