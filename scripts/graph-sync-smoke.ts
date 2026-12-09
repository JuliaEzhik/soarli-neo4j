/**
 * Part D smoke: sync tracker-shaped applications into :memory: Relate.
 *   npm run graph:sync
 */
import { changeStatus, createApplication, type Application } from "../packages/core/src/tracker.ts";
import { openNodeGraph } from "../packages/core/src/graph/nodeDriver.ts";
import { countByLabel, whatWentWrong } from "../packages/core/src/graph/queries.ts";
import { applySchema, runOrThrow } from "../packages/core/src/graph/session.ts";
import { syncUserApplications } from "../packages/core/src/graph/sync.ts";

function withId(a: ReturnType<typeof createApplication>, id: string): Application {
  return { ...a, id };
}

const now = new Date("2026-12-09T12:00:00");
let a1 = withId(
  createApplication({ company_name: "Siemens AG", vacancy_title: "Data Analyst", applied_on: "2026-11-01", now }),
  "app_1",
);
a1 = changeStatus(a1, "rejected", { date: "2026-11-12", now });

let a2 = withId(
  createApplication({ company_name: "Acme Fintech", vacancy_title: "Analytics Engineer", applied_on: "2026-11-05", now }),
  "app_2",
);
a2 = changeStatus(a2, "rejected", { date: "2026-11-20", now });

const ghost = withId(
  createApplication({ company_name: "Kranich Delivery", vacancy_title: "Product Analyst", applied_on: "2026-10-01", now }),
  "app_ghost",
);

const session = openNodeGraph({ uri: ":memory:" });
try {
  await applySchema(session);
  const sync = await syncUserApplications(session, {
    userId: "user_mira",
    userName: "Mira Beispiel",
    applications: [a1, a2, ghost],
    now,
  });
  const labels = await runOrThrow(session, countByLabel());
  const ww = await runOrThrow(session, whatWentWrong({ userId: "user_mira" }));
  console.log(
    JSON.stringify(
      {
        ok: true,
        sync: { applications: sync.applications, rejections: sync.rejections, insightLevels: sync.insights.map((i) => i.level) },
        labels: labels.rows,
        sampleInsight: ww.rows[0]?.text,
      },
      null,
      2,
    ),
  );
} finally {
  session.close?.();
}
