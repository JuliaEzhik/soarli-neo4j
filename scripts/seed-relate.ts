/**
 * Write the Mira Beispiel demo graph to ./relate-store (markdown, for GitHub + CLI).
 *
 *   npm run seed:relate
 */
import { mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { loadMiraDemo } from "../packages/core/src/graph/seed/miraStory.ts";
import { openNodeGraph } from "../packages/core/src/graph/nodeDriver.ts";
import { countByLabel, whatWentWrong } from "../packages/core/src/graph/queries.ts";
import { runOrThrow } from "../packages/core/src/graph/session.ts";

const uri = resolve(process.env.RELATE_URI || "relate-store");
rmSync(uri, { recursive: true, force: true });
mkdirSync(uri, { recursive: true });
process.env.RELATE_SNAPSHOT_FORMAT = process.env.RELATE_SNAPSHOT_FORMAT || "markdown";

const session = openNodeGraph({ uri });
try {
  const loaded = await loadMiraDemo(session);
  session.checkpoint();
  const labels = await runOrThrow(session, countByLabel());
  const ww = await runOrThrow(session, whatWentWrong({ userId: "user_mira_beispiel" }));
  const levels = ww.rows.reduce<Record<string, number>>((acc, r) => {
    const k = String(r.level);
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
  console.log(
    JSON.stringify(
      {
        ok: true,
        uri,
        applications: loaded.applications,
        insightsComputed: loaded.insights,
        labels: labels.rows,
        whatWentWrongLevels: levels,
      },
      null,
      2,
    ),
  );
} finally {
  session.close?.();
}
