/**
 * Browser GraphSession backed by a dedicated Relate WASM worker (OPFS opfs://soarli).
 */
import { wasmGraphSession, type GraphEnvelope, type GraphSession } from "@soarli/core";

export type BrowserGraph = GraphSession & {
  mode: () => Promise<"opfs" | "memory" | "unavailable">;
  terminate: () => void;
};

export function openBrowserGraph(): BrowserGraph {
  let mode: "opfs" | "memory" | "unavailable" = "unavailable";
  const worker = new Worker(new URL("./relateWorker.ts", import.meta.url), { type: "module" });
  const pending = new Map<number, { resolve: (e: GraphEnvelope & { mode?: string }) => void; reject: (e: Error) => void }>();
  let nextId = 0;

  worker.onmessage = (event: MessageEvent<{ id: number; envelope?: GraphEnvelope; failed?: string; mode?: string }>) => {
    const { id, envelope, failed, mode: m } = event.data;
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (m === "opfs" || m === "memory") mode = m;
    if (failed) p.reject(new Error(failed));
    else if (envelope?.error) p.reject(new Error(envelope.error));
    else p.resolve({ ...(envelope as GraphEnvelope), mode: m });
  };

  worker.onerror = (err) => {
    for (const [, p] of pending) p.reject(new Error(err.message || "Relate worker failed"));
    pending.clear();
    mode = "unavailable";
  };

  const execute = (statement: string, params?: Record<string, unknown>) =>
    new Promise<GraphEnvelope>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, statement, params });
    });

  const session = wasmGraphSession(execute);
  return {
    ...session,
    mode: async () => {
      if (mode !== "unavailable") return mode;
      try {
        await execute("RETURN 1 AS ok");
        return mode === "unavailable" ? "memory" : mode;
      } catch {
        return "unavailable";
      }
    },
    terminate: () => worker.terminate(),
  };
}
