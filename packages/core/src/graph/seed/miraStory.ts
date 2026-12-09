/**
 * Fictional demo graph for Mira Beispiel (demo/cv_demo.txt).
 * Story: ATS cluster in Data roles, SQL-themed interview losses in Logistics,
 * better progress in Mobility/Software, a few lone Observations, two reposts.
 */
import { companyId, skillId, stableId } from "../../agents/ids.ts";
import resourcesCatalog from "../../agents/resources.json" with { type: "json" };
import { buildCardSnapshot } from "../../card.ts";
import {
  changeStatus,
  createApplication,
  emptyStep,
  type Application,
  type InterviewStep,
} from "../../tracker.ts";
import {
  linkJobDuplicateOf,
  linkNoteMentions,
  linkRejectionPointsTo,
  mergeCourse,
  mergeReply,
  mergeSkill,
  mergeTopic,
  mergeWeaknessNode,
} from "../merge.ts";
import { applySchema, runAll, runOrThrow } from "../session.ts";
import { syncUserApplications } from "../sync.ts";
import type { GraphSession, GraphStatement } from "../types.ts";

export const MIRA_USER_ID = "user_mira_beispiel";
export const MIRA_USER_NAME = "Mira Beispiel";

const NOW = new Date("2026-12-09T12:00:00Z");

type Res = { id: string; title: string; url: string; provider: string; free: boolean; skills?: string[] };

function step(partial: Partial<InterviewStep> & Pick<InterviewStep, "id" | "short_name">): InterviewStep {
  return {
    ...emptyStep(1),
    title: partial.short_name,
    status: "complete",
    ...partial,
  };
}

// Fictional snapshots at submission, not scores inferred later from outcomes.
// Unlisted applications intentionally represent older rows without snapshots.
type DemoFit = { hoursAfterPosting: number; score: number; matched: string[]; missing: string[] };
const demoFit: Partial<Record<string, DemoFit>> = {
  app_ats_1: { hoursAfterPosting: 192, score: 58, matched: ["SQL", "Python"], missing: ["Snowflake", "Tableau"] },
  app_ats_3: { hoursAfterPosting: 246, score: 81, matched: ["SQL", "Python", "dbt"], missing: ["Snowflake", "SAS"] },
  app_ats_4: { hoursAfterPosting: 150, score: 85, matched: ["SQL", "Python", "dbt"], missing: ["Snowflake"] },
  app_one_1: { hoursAfterPosting: 28, score: 21, matched: ["Excel"], missing: ["SEO", "Campaign management"] },
  app_one_2: { hoursAfterPosting: 14, score: 17, matched: ["Product analytics"], missing: ["Roadmap planning", "Product discovery"] },
  app_one_3: { hoursAfterPosting: 36, score: 22, matched: ["SQL"], missing: ["Energy forecasting", "Grid modelling"] },
  app_ats_7: { hoursAfterPosting: 9, score: 86, matched: ["SQL", "Python", "dbt"], missing: [] },
  app_log_1: { hoursAfterPosting: 31, score: 84, matched: ["SQL", "Python", "dbt"], missing: [] },
  app_prog_1: { hoursAfterPosting: 7, score: 93, matched: ["SQL", "Python", "dbt", "BigQuery"], missing: [] },
  app_prog_2: { hoursAfterPosting: 20, score: 89, matched: ["SQL", "dbt", "Looker"], missing: [] },
  app_prog_3: { hoursAfterPosting: 43, score: 82, matched: ["SQL", "Python"], missing: ["Amplitude"] },
};

function base(
  id: string,
  company: string,
  title: string,
  applied: string,
  extra: Partial<Application> = {},
): Application {
  const app = {
    ...createApplication({
      company_name: company,
      vacancy_title: title,
      applied_on: applied,
      now: NOW,
      required_skills: extra.required_skills ?? ["SQL", "Python", "dbt"],
      job_description: extra.job_description ?? `${title} at ${company}.`,
      jobId: extra.jobId,
    }),
    id,
    company_id: companyId(company),
    ...extra,
  };
  const fit = demoFit[id];
  if (!fit) return app;
  const appliedAt = Date.parse(`${applied}T12:00:00Z`);
  const publishedAt = appliedAt - fit.hoursAfterPosting * 3_600_000;
  const card = buildCardSnapshot({
    id: app.jobId || stableId("job", app.company_id, title),
    sourceId: "seed",
    title, company, location: "", url: "", description: app.job_description, postedAt: publishedAt,
  }, null, appliedAt);
  return {
    ...app, appliedAt,
    required_skills: [...fit.matched, ...fit.missing],
    card: {
      ...card, publishedAt, hasFit: true, matchScore: fit.score,
      matchedSkills: [...fit.matched], missingSkills: [...fit.missing],
      summary: `${card.summary} Matches: ${fit.matched.join(", ")}.`,
      missing: fit.missing.join(", "),
    },
  };
}

function reject(app: Application, date: string): Application {
  return changeStatus(app, "rejected", { date, now: NOW, result: "fail" });
}

/** ~30 applications across ~12 companies — narrative arcs for the evidence rule. */
export function buildMiraApplications(): Application[] {
  const apps: Application[] = [];
  const sqlNote = "Blanked on window functions (PARTITION BY). SQL felt shaky under pressure.";

  // Titles must be unique across Job nodes (markdown vault filenames collide on title).
  const ats = [
    ["app_ats_1", "Spree Analytics GmbH", "Data Analyst — Spree", "2026-09-02", "2026-09-08", "SaaS analytics"],
    ["app_ats_2", "Elbe Insights", "Junior Data Analyst — Elbe", "2026-09-05", "2026-09-12", "Software BI"],
    ["app_ats_3", "Nordstern Bank AG", "Data Analyst — Nordstern", "2026-09-10", "2026-09-18", "FinTech banking"],
    ["app_ats_4", "Rhine Pay GmbH", "Analytics Engineer — Rhine Pay", "2026-09-14", "2026-09-21", "FinTech payments"],
    ["app_ats_5", "Spree Analytics GmbH", "Product Analyst — Spree", "2026-09-20", "2026-09-27", "SaaS product"],
    ["app_ats_6", "Nordstern Bank AG", "BI Analyst — Nordstern", "2026-10-01", "2026-10-07", "FinTech"],
    ["app_ats_7", "Bytewald Software", "Data Analyst — Bytewald", "2026-10-05", "2026-10-11", "Software"],
    ["app_ats_8", "Rhine Pay GmbH", "Data Analyst — Rhine Pay", "2026-10-08", "2026-10-15", "FinTech"],
    ["app_ats_9", "Spree Analytics GmbH", "Analytics Engineer — Spree", "2026-11-03", "2026-11-09", "SaaS"],
    ["app_ats_10", "Nordstern Bank AG", "Product Analyst — Nordstern", "2026-11-06", "2026-11-13", "FinTech"],
    ["app_ats_11", "Rhine Pay GmbH", "BI Analyst — Rhine Pay", "2026-11-11", "2026-11-18", "FinTech"],
  ] as const;
  for (const [id, co, title, applied, rej, blob] of ats) {
    apps.push(reject(base(id, co, title, applied, { job_description: `${title} ${blob} at ${co}` }), rej));
  }

  const logistics = [
    ["app_log_1", "Kranich Delivery GmbH", "Senior Data Analyst — Kranich", "2026-10-12", "2026-10-28"],
    ["app_log_2", "ParcelFox Logistics", "Analytics Engineer — ParcelFox", "2026-10-18", "2026-11-05"],
    ["app_log_3", "Fleetwise Mobility", "Data Analyst — Fleetwise Logistics", "2026-10-22", "2026-11-12"],
    ["app_log_4", "Kranich Delivery GmbH", "Product Analyst — Kranich Logistics", "2026-11-01", "2026-11-20"],
  ] as const;
  for (const [id, co, title, applied, rej] of logistics) {
    apps.push(
      reject(
        base(id, co, title, applied, {
          status: "interviewing",
          job_description: `Logistics delivery marketplace analytics at ${co}`,
          interview_steps: [
            step({ id: "hr", short_name: "HR Screen", status: "passed", interview_notes: "Motivation ok." }),
            step({
              id: "tech",
              short_name: "Technical Interview",
              status: "failed",
              interview_notes: sqlNote,
              notes: "Need to drill SQL windows before next logistics round.",
            }),
          ],
        }),
        rej,
      ),
    );
  }

  apps.push(
    base("app_prog_1", "Wattwagen Mobility GmbH", "Senior Data Analyst — Wattwagen", "2026-11-10", {
      status: "interviewing",
      job_description: "Mobility OEM analytics, pricing and fleets",
      interview_steps: [
        step({ id: "hr", short_name: "HR Screen", status: "passed" }),
        step({ id: "tech", short_name: "Technical Interview", status: "passed", interview_notes: "SQL case went well; discussed dbt." }),
        step({ id: "hm", short_name: "Hiring Manager", status: "pending", scheduled_at: "2026-12-16T10:00:00Z" }),
      ],
    }),
  );
  apps.push(
    changeStatus(
      base("app_prog_2", "Looker Labs Berlin", "Analytics Engineer", "2026-10-28", {
        status: "interviewing",
        job_description: "Software SaaS analytics engineering",
        interview_steps: [step({ id: "hr", short_name: "HR Screen", status: "passed" })],
      }),
      "offer",
      { date: "2026-12-02", now: NOW, result: "pass" },
    ),
  );
  apps.push(
    base("app_prog_3", "Alexander Thamm GmbH", "Senior / Staff Product Analyst", "2026-11-15", {
      status: "interviewing",
      job_description: "Software consulting product analytics",
      interview_steps: [step({ id: "hr", short_name: "HR Screen", status: "passed" })],
    }),
  );

  apps.push(reject(base("app_one_1", "CleverCart AG", "Marketing Analyst", "2026-11-02", { required_skills: ["Excel", "SQL"], job_description: "Retail e-commerce marketing" }), "2026-11-09"));
  apps.push(reject(base("app_one_2", "Siemens AG", "Product Manager", "2026-12-01", { required_skills: ["Product analytics"], job_description: "Industrial product management" }), "2026-12-08"));
  apps.push(reject(base("app_one_3", "Grünstrom Energy", "Data Analyst — Grünstrom", "2026-11-08", { job_description: "Energy climate grid analytics" }), "2026-11-14"));

  apps.push(base("app_ghost_1", "Bytewald Software", "BI Developer — Bytewald", "2026-10-01", { status: "applied" }));
  apps.push(base("app_ghost_2", "Elbe Insights", "Data Engineer — Elbe", "2026-09-28", { status: "applied" }));

  apps.push(reject(base("app_dup_a", "ParcelFox Logistics", "Data Analyst — ParcelFox (Sep)", "2026-09-01", { job_description: "Logistics data analyst" }), "2026-09-10"));
  apps.push(
    base("app_dup_b", "ParcelFox Logistics", "Data Analyst — ParcelFox (Nov repost)", "2026-11-25", {
      status: "applied",
      notes: "Looks like a repost of the September listing.",
      job_description: "Logistics data analyst (repost)",
    }),
  );

  apps.push(
    base("app_live_1", "Wattwagen Mobility GmbH", "Product Analyst — Wattwagen", "2026-12-05", {
      status: "applied",
      job_description: "Mobility product analytics",
    }),
  );

  // Top up toward ~30 applications
  apps.push(reject(base("app_ats_12", "Bytewald Software", "Product Analyst — Bytewald", "2026-11-16", { job_description: "Software product analytics" }), "2026-11-22"));
  apps.push(reject(base("app_ats_13", "Elbe Insights", "Analytics Engineer — Elbe", "2026-11-18", { job_description: "Software analytics eng" }), "2026-11-24"));
  apps.push(
    base("app_prog_4", "Looker Labs Berlin", "Data Analyst — Looker Labs", "2026-12-02", {
      status: "applied",
      job_description: "Software SaaS data analyst",
    }),
  );
  apps.push(
    base("app_ghost_3", "CleverCart AG", "Growth Analyst — CleverCart", "2026-10-05", {
      status: "applied",
      job_description: "Retail growth analytics",
    }),
  );

  return apps;
}

export function miraSkills(): Array<{ name: string; level: number }> {
  return [
    { name: "SQL", level: 3 },
    { name: "Python", level: 3 },
    { name: "dbt", level: 2 },
    { name: "BigQuery", level: 3 },
    { name: "Airflow", level: 2 },
    { name: "Looker", level: 2 },
    { name: "pandas", level: 3 },
  ];
}

function loadCatalog(): Res[] {
  return resourcesCatalog as Res[];
}

/** Verified Learning Coach resources → Course nodes (real URLs only). */
export function courseStatements(limit = 25): GraphStatement[] {
  const list = loadCatalog().filter((r) => r.free !== false).slice(0, limit);
  const out: GraphStatement[] = [];
  for (const r of list) {
    out.push(
      mergeCourse({
        id: `course_${r.id}`,
        title: r.title,
        provider: r.provider,
        url: r.url,
        free: true,
        level: null,
        hours: null,
      }),
    );
    for (const sk of r.skills ?? []) {
      const sid = skillId(sk);
      if (!sid) continue;
      out.push(mergeSkill({ id: sid, name: sk }));
      out.push({
        name: "link.teaches",
        cypher: `
MATCH (c:Course {id: $courseId}), (s:Skill {id: $skillId})
MERGE (c)-[:TEACHES]->(s)
RETURN c.id AS courseId, s.id AS skillId
`,
        params: { courseId: `course_${r.id}`, skillId: sid },
      });
    }
  }
  return out;
}

/**
 * Full Mira demo into an open Relate session (Node markdown store or browser OPFS).
 * Wipes existing nodes first so “Load demo data” is idempotent.
 */
export async function loadMiraDemo(
  session: GraphSession,
  opts?: { userId?: string; userName?: string },
): Promise<{ applications: number; insights: number }> {
  const userId = opts?.userId ?? MIRA_USER_ID;
  const userName = opts?.userName ?? MIRA_USER_NAME;

  await runOrThrow(session, {
    name: "seed.wipe",
    cypher: "MATCH (n) DETACH DELETE n RETURN count(*) AS deleted",
  });
  await applySchema(session);

  const applications = buildMiraApplications();
  await syncUserApplications(session, {
    userId,
    userName,
    applications,
    skills: miraSkills(),
    now: NOW,
    recompute: true,
  });

  const topicSql = { id: "topic_sql_window_functions", name: "SQL window functions" };
  await runOrThrow(session, mergeTopic(topicSql));
  for (const appId of ["app_log_1", "app_log_2", "app_log_3", "app_log_4"]) {
    await runOrThrow(session, linkNoteMentions(`${appId}_tech_interview`, topicSql.id, "Topic")).catch(() => undefined);
    await runOrThrow(session, linkRejectionPointsTo(stableId("rej", appId), topicSql.id, "Topic")).catch(() => undefined);
  }

  await runOrThrow(session, {
    name: "seed.duplicateParcelFox",
    cypher: `
MATCH (a:Application {id: 'app_dup_a'})-[:FOR]->(ja:Job)
MATCH (b:Application {id: 'app_dup_b'})-[:FOR]->(jb:Job)
MERGE (jb)-[:DUPLICATE_OF]->(ja)
RETURN ja.id AS original, jb.id AS repost
`,
  });
  void linkJobDuplicateOf;
  void companyId;

  const gapId = skillId("No metrics in answers", "communication");
  await runOrThrow(session, mergeWeaknessNode({ id: gapId, text: "No metrics in answers", kind: "communication" }));
  for (let i = 1; i <= 10; i++) {
    const rid = `reply_mira_${i}`;
    await runOrThrow(
      session,
      mergeReply({
        id: rid,
        type: i % 2 === 0 ? "cover_letter" : "recruiter_email",
        score: 2.4 + (i % 4) * 0.4,
        date: `2026-11-${String(8 + i).padStart(2, "0")}`,
        name: `Mira reply ${i}`,
      }),
    );
    await runOrThrow(session, {
      name: "seed.replyLinks",
      cypher: `
MATCH (u:User {id: $uid}), (r:Reply {id: $rid}), (w:Weakness {id: $wid})
MERGE (u)-[:WROTE]->(r)
MERGE (r)-[:SHOWS]->(w)
RETURN r.id AS id
`,
      params: { uid: userId, rid, wid: gapId },
    });
  }

  await runAll(session, courseStatements(25));

  await runOrThrow(session, {
    name: "seed.teachesWeakness",
    cypher: `
MATCH (c:Course)
WHERE c.id IN ['course_mit-star', 'course_harvard-resume', 'course_plain-language']
MATCH (w:Weakness {id: $wid})
MERGE (c)-[:TEACHES]->(w)
RETURN count(*) AS n
`,
    params: { wid: gapId },
  }).catch(() => undefined);

  const again = await syncUserApplications(session, {
    userId,
    userName,
    applications,
    skills: miraSkills(),
    now: NOW,
    recompute: true,
  });

  return { applications: applications.length, insights: again.insights.length };
}
