/**
 * Part C smoke: 1 rejection → Observation; add 2 more → Pattern; print whatWentWrong.
 *   npm run graph:insights
 */
import { companyId } from "../packages/core/src/agents/ids.ts";
import { recomputeInsights } from "../packages/core/src/graph/insights.ts";
import {
  linkApplicationEndedWith,
  linkApplicationForJob,
  linkJobPostedBy,
  linkRejectionAtStage,
  linkUserAppliedTo,
  mergeApplication,
  mergeCompany,
  mergeJob,
  mergeRejection,
  mergeUser,
} from "../packages/core/src/graph/merge.ts";
import { openNodeGraph } from "../packages/core/src/graph/nodeDriver.ts";
import { whatWentWrong } from "../packages/core/src/graph/queries.ts";
import { applySchema, runAll, runOrThrow } from "../packages/core/src/graph/session.ts";
import { stageId } from "../packages/core/src/graph/stages.ts";

const session = openNodeGraph({ uri: ":memory:" });
try {
  await applySchema(session);
  const uid = "user_mira";
  const co = companyId("Acme Analytics");

  await runAll(session, [
    mergeUser({ id: uid, name: "Mira Beispiel" }),
    mergeCompany({ id: co, name: "Acme Analytics" }),
  ]);

  for (let i = 1; i <= 3; i++) {
    await runAll(session, [
      mergeJob({ id: `job_${i}`, title: `Data Analyst ${i}` }),
      mergeApplication({ id: `app_${i}`, status: "rejected", date: `2026-1${i}-01` }),
      mergeRejection({ id: `rej_${i}`, date: `2026-1${i}-08`, reasonKnown: false }),
      linkUserAppliedTo(uid, `app_${i}`),
      linkApplicationForJob(`app_${i}`, `job_${i}`),
      linkJobPostedBy(`job_${i}`, co),
      linkApplicationEndedWith(`app_${i}`, `rej_${i}`),
      linkRejectionAtStage(`rej_${i}`, stageId("ats_screening")),
    ]);
    const { insights } = await recomputeInsights(session, uid);
    const stage = insights.find((x) => x.dimension === "stage");
    console.log(`after ${i}:`, stage?.level, `evidence=${stage?.evidenceCount}`);
  }

  const ww = await runOrThrow(session, whatWentWrong({ userId: uid }));
  console.log(JSON.stringify({ whatWentWrong: ww.rows }, null, 2));
} finally {
  session.close?.();
}
