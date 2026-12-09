/**
 * Apply Soarli graph constraints + Stage seeds to a Relate store.
 * Default: markdown demo directory ./relate-store (created if missing).
 *
 *   npm run graph:schema
 *   RELATE_URI=:memory: npm run graph:schema
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { applySchema } from "../packages/core/src/graph/session.ts";
import { openNodeGraph } from "../packages/core/src/graph/nodeDriver.ts";
import { countByLabel } from "../packages/core/src/graph/queries.ts";
import { runOrThrow } from "../packages/core/src/graph/session.ts";

const uri = process.env.RELATE_URI || resolve("relate-store");
if (uri !== ":memory:" && !uri.endsWith(".rl")) {
  mkdirSync(uri, { recursive: true });
}

// Markdown snapshot for the committed demo store (judges can browse .md notes).
if (!process.env.RELATE_SNAPSHOT_FORMAT && uri !== ":memory:" && !uri.endsWith(".rl")) {
  process.env.RELATE_SNAPSHOT_FORMAT = "markdown";
}

const session = openNodeGraph({ uri });
try {
  const { applied } = await applySchema(session);
  session.checkpoint();
  const counts = await runOrThrow(session, countByLabel());
  console.log(JSON.stringify({ uri, applied: applied.length, labels: counts.rows }, null, 2));
} finally {
  session.close?.();
}
