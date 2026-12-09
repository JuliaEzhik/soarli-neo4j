/**
 * Part B smoke: schema + tiny rejection path in :memory:, print path JSON.
 *   npm run graph:smoke
 */
import { companyId } from "../packages/core/src/agents/ids.ts";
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
import { applySchema, runAll, runOrThrow } from "../packages/core/src/graph/session.ts";
import { stageId } from "../packages/core/src/graph/stages.ts";

const session = openNodeGraph({ uri: ":memory:" });
try {
  await applySchema(session);
  const uid = "user_smoke";
  const co = companyId("Siemens AG");
  await runAll(session, [
    mergeUser({ id: uid, name: "Smoke Tester" }),
    mergeCompany({ id: co, name: "Siemens AG" }),
    mergeJob({ id: "job_smoke", title: "Product Manager" }),
    mergeApplication({ id: "app_smoke", status: "rejected", date: "2026-12-01" }),
    mergeRejection({ id: "rej_smoke", date: "2026-12-09", reasonKnown: false }),
    linkUserAppliedTo(uid, "app_smoke"),
    linkApplicationForJob("app_smoke", "job_smoke"),
    linkJobPostedBy("job_smoke", co),
    linkApplicationEndedWith("app_smoke", "rej_smoke"),
    linkRejectionAtStage("rej_smoke", stageId("ats_screening")),
  ]);

  const path = await runOrThrow(session, {
    name: "smoke.path",
    cypher: `
MATCH (u:User {id: $uid})-[:APPLIED_TO]->(a)-[:FOR]->(j)-[:POSTED_BY]->(c)
MATCH (a)-[:ENDED_WITH]->(r)-[:AT_STAGE]->(s)
RETURN u.name AS user, c.name AS company, j.title AS role, a.status AS status, s.name AS stage, r.reasonKnown AS reasonKnown
`,
    params: { uid },
  });
  console.log(JSON.stringify({ ok: true, path: path.rows }, null, 2));
} finally {
  session.close?.();
}
