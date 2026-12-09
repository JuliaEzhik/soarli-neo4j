import { describe, expect, it } from "vitest";
import { companyId, skillId } from "../agents/ids.ts";
import { insightLevelForEvidence } from "./evidence.ts";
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
} from "./merge.ts";
import { whatWentWrong } from "./queries.ts";
import { applySchema, runAll, runOrThrow } from "./session.ts";
import { rejectionStageToGraph, stageId } from "./stages.ts";
import { openNodeGraph } from "./nodeDriver.ts";

describe("evidence rule", () => {
  it("never upgrades a single rejection past observation", () => {
    expect(insightLevelForEvidence(1)).toBe("observation");
    expect(insightLevelForEvidence(2)).toBe("possible_pattern");
    expect(insightLevelForEvidence(2, true)).toBe("pattern");
    expect(insightLevelForEvidence(3)).toBe("pattern");
  });
});

describe("stage mapping", () => {
  it("maps tracker rejection stages onto Part B Stage names", () => {
    expect(rejectionStageToGraph("cv_screen")).toBe("ats_screening");
    expect(stageId("ats_screening")).toBe("stage_ats_screening");
  });
});

describe("Relate Node schema + MERGE smoke", () => {
  it("applies schema and links a rejection without inventing a reason", async () => {
    const session = openNodeGraph({ uri: ":memory:" });
    try {
      const { applied } = await applySchema(session);
      expect(applied.some((n) => n.startsWith("constraint."))).toBe(true);

      const uid = "user_mira";
      const appId = "app_demo_1";
      const jobId = "job_demo_1";
      const coId = companyId("Acme Analytics GmbH");
      const rejId = "rej_demo_1";
      const st = stageId("ats_screening");

      await runAll(session, [
        mergeUser({ id: uid, name: "Mira Beispiel" }),
        mergeCompany({ id: coId, name: "Acme Analytics GmbH" }),
        mergeJob({ id: jobId, title: "Data Analyst", url: "https://example.com/jobs/1" }),
        mergeApplication({ id: appId, status: "rejected", date: "2026-11-01", archived: false }),
        mergeRejection({ id: rejId, date: "2026-11-08", reasonKnown: false }),
        linkUserAppliedTo(uid, appId),
        linkApplicationForJob(appId, jobId),
        linkJobPostedBy(jobId, coId),
        linkApplicationEndedWith(appId, rejId),
        linkRejectionAtStage(rejId, st),
      ]);

      const stages = await runOrThrow(session, {
        name: "test.countStages",
        cypher: "MATCH (s:Stage) RETURN count(s) AS n",
      });
      expect(stages.rows[0]?.n).toBe(7);

      const path = await runOrThrow(session, {
        name: "test.path",
        cypher: `
MATCH (u:User {id: $uid})-[:APPLIED_TO]->(a:Application)-[:ENDED_WITH]->(r:Rejection)-[:AT_STAGE]->(s:Stage)
RETURN u.name AS user, a.status AS status, r.reasonKnown AS reasonKnown, s.name AS stage
`,
        params: { uid },
      });
      expect(path.rows[0]).toMatchObject({
        user: "Mira Beispiel",
        status: "rejected",
        reasonKnown: false,
        stage: "ats_screening",
      });

      // No Insight yet → whatWentWrong returns empty (observation created in Part C).
      const ww = await runOrThrow(session, whatWentWrong({ userId: uid, applicationId: appId }));
      expect(ww.rows).toEqual([]);

      expect(skillId("SQL")).toBe("sk_sql");
    } finally {
      session.close?.();
    }
  });
});
