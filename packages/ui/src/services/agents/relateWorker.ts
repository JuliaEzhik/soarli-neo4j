/**
 * Dedicated module worker that owns Relate WASM + OPFS (opfs://soarli).
 * The page never imports the engine — only posts statements.
 */
/// <reference lib="webworker" />
import init, { RelateDb } from "@relate/relate-wasm";
import { isWasmTrap } from "@relate/relate-wasm/trap.js";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";

type Opened = { db: RelateDb; mode: "opfs" | "memory" };

const ready: Promise<Opened> = (async () => {
  await init(wasmUrl);
  try {
    const db = await RelateDb.open("opfs://soarli");
    return { db, mode: "opfs" as const };
  } catch {
    return { db: new RelateDb(), mode: "memory" as const };
  }
})();

self.onmessage = async (event: MessageEvent<{ id: number; statement: string; params?: Record<string, unknown> }>) => {
  const { id, statement, params } = event.data;
  try {
    const opened = await ready;
    const envelope = JSON.parse(opened.db.execute(statement, params ? JSON.stringify(params) : null));
    (self as DedicatedWorkerGlobalScope).postMessage({ id, envelope, mode: opened.mode });
  } catch (err) {
    (self as DedicatedWorkerGlobalScope).postMessage({
      id,
      failed: String((err as Error)?.message ?? err),
      trap: isWasmTrap(err),
    });
  }
};
