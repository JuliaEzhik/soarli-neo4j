/**
 * Node.js Relate driver (native bindings). Import only from Node scripts/tests —
 * never from the browser bundle.
 *
 *   import { openNodeGraph } from "@soarli/core/graph/node";
 */
import { createRequire } from "node:module";
import type { GraphEnvelope, GraphSession, GraphStatement } from "./types.ts";

type RelateDatabase = {
  connect: () => RelateConnection;
  close?: () => void;
  checkpoint?: () => void;
};
type RelateConnection = {
  query: (cypher: string, params?: Record<string, unknown>) => {
    columns: string[];
    rows: Array<Record<string, unknown>>;
    stats: Record<string, number>;
  };
  close?: () => void;
};
type RelateModule = {
  Database: { open: (uri: string, options?: { readOnly?: boolean }) => RelateDatabase };
};

function loadRelate(): RelateModule {
  const require = createRequire(import.meta.url);
  return require("@relate/relate") as RelateModule;
}

export interface NodeGraphOptions {
  /** `:memory:`, directory path, or `.rl` file. */
  uri: string;
  readOnly?: boolean;
}

export function openNodeGraph(opts: NodeGraphOptions): GraphSession & { checkpoint(): void } {
  const { Database } = loadRelate();
  const db = Database.open(opts.uri, { readOnly: opts.readOnly });
  const conn = db.connect();

  return {
    async run(statement: GraphStatement): Promise<GraphEnvelope> {
      try {
        const result = conn.query(statement.cypher, statement.params);
        return {
          columns: result.columns ?? [],
          rows: result.rows ?? [],
          stats: result.stats,
          error: null,
        };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return { columns: [], rows: [], error: message };
      }
    },
    checkpoint() {
      db.checkpoint?.();
    },
    close() {
      conn.close?.();
      db.close?.();
    },
  };
}
