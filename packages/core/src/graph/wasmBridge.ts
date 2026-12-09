/**
 * Browser adapter: the page never touches Relate WASM directly.
 * A dedicated module worker owns RelateDb; this session posts statements to it.
 *
 * The worker must copy public/relate/{relate.js,relate_bg.wasm,trap.js,snippets/}
 * and open `opfs://soarli` (or memory). See relatedb.ai/docs/get-started/browser/.
 */
import type { GraphEnvelope, GraphSession, GraphStatement } from "./types.ts";

export type WasmExecute = (statement: string, params?: Record<string, unknown>) => Promise<GraphEnvelope>;

/** Build a GraphSession from a worker `execute` function (envelope already JSON-parsed). */
export function wasmGraphSession(execute: WasmExecute): GraphSession {
  return {
    async run(statement: GraphStatement): Promise<GraphEnvelope> {
      const env = await execute(statement.cypher, statement.params);
      return {
        columns: env.columns ?? [],
        rows: env.rows ?? [],
        stats: env.stats,
        error: env.error ?? null,
      };
    },
  };
}
