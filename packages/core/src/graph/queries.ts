import type { GraphStatement } from "./types.ts";

/**
 * Named Cypher for Part E. Keep evidence visible; never invent reasons.
 * Sync / Insight writers fill the graph; these only read.
 */

/** E1 — What went wrong? (one application or overall). */
export function whatWentWrong(p: { userId: string; applicationId?: string | null }): GraphStatement {
  return {
    name: "query.whatWentWrong",
    cypher: `
MATCH (u:User {id: $userId})-[:APPLIED_TO]->(a:Application)
WHERE $applicationId IS NULL OR a.id = $applicationId
OPTIONAL MATCH (a)-[:ENDED_WITH]->(r:Rejection)
OPTIONAL MATCH (i:Insight)-[:SUPPORTED_BY]->(r)
OPTIONAL MATCH (i)-[:ABOUT]->(about)
OPTIONAL MATCH (i)-[:SUPPORTED_BY]->(ev)
WITH a, i, collect(DISTINCT about) AS aboutNodes, collect(DISTINCT ev) AS evidence
WHERE i IS NOT NULL
RETURN a.id AS applicationId,
       a.status AS status,
       i.id AS insightId,
       i.text AS text,
       i.level AS level,
       i.confidence AS confidence,
       i.evidenceCount AS evidenceCount,
       [x IN aboutNodes | {labels: labels(x), id: x.id, name: coalesce(x.name, x.text, x.id)}] AS about,
       size(evidence) AS evidenceLinks
ORDER BY
  CASE i.level WHEN 'pattern' THEN 0 WHEN 'possible_pattern' THEN 1 ELSE 2 END,
  i.confidence DESC
`,
    params: { userId: p.userId, applicationId: p.applicationId ?? null },
  };
}

/** Relationships for the applications behind one answer, including non-rejections.
 * Separate collections avoid counting an application twice when it has several links. */
export function reviewFactors(userId: string, applicationIds: string[]): GraphStatement {
  return {
    name: "query.reviewFactors",
    cypher: `
MATCH (:User {id: $userId})-[:APPLIED_TO]->(a:Application)
WHERE a.id IN $applicationIds
OPTIONAL MATCH (a)-[:FOR]->(j:Job)-[:POSTED_BY]->(:Company)-[:IN_INDUSTRY]->(ind:Industry)
OPTIONAL MATCH (j)-[:OF_ROLE]->(rf:RoleFamily)
OPTIONAL MATCH (a)-[:REVEALED_GAP]->(g)
RETURN a.id AS applicationId, collect(DISTINCT ind.name) AS industries,
       collect(DISTINCT rf.name) AS roles, collect(DISTINCT g.name) AS gaps`,
    params: { userId, applicationIds },
  };
}

/** Rejections grouped by industry (chat: “from which industries was I rejected?”). */
export function rejectionsByIndustry(p: { userId: string }): GraphStatement {
  return {
    name: "query.rejectionsByIndustry",
    cypher: `
MATCH (u:User {id: $userId})-[:APPLIED_TO]->(a:Application)-[:ENDED_WITH]->(r:Rejection)
OPTIONAL MATCH (a)-[:FOR]->(:Job)-[:POSTED_BY]->(:Company)-[:IN_INDUSTRY]->(ind:Industry)
WITH coalesce(ind.name, '(unknown industry)') AS industry, count(DISTINCT r) AS rejections
RETURN industry, rejections
ORDER BY rejections DESC, industry
`,
    params: { userId: p.userId },
  };
}

/** E2 — Where should I focus? Stage reach rates by industry and role family. */
export function whereToFocus(p: { userId: string }): GraphStatement {
  return {
    name: "query.whereToFocus",
    cypher: `
MATCH (u:User {id: $userId})-[:APPLIED_TO]->(a:Application)-[:FOR]->(j:Job)
OPTIONAL MATCH (j)-[:POSTED_BY]->(:Company)-[:IN_INDUSTRY]->(ind:Industry)
OPTIONAL MATCH (j)-[:OF_ROLE]->(rf:RoleFamily)
OPTIONAL MATCH (a)-[:REACHED]->(st:Stage)
WITH coalesce(ind.name, '(unknown industry)') AS industry,
     coalesce(rf.name, '(unknown role)') AS roleFamily,
     st.name AS stage,
     count(DISTINCT a) AS applications
WHERE stage IS NOT NULL
RETURN industry, roleFamily, stage, applications
ORDER BY applications DESC, industry, roleFamily, stage
`,
    params: { userId: p.userId },
  };
}

/** E3 — What should I learn next? Courses for strongest insights, prefer BUILDS_ON skills. */
export function whatToLearnNext(p: { userId: string }): GraphStatement {
  return {
    name: "query.whatToLearnNext",
    cypher: `
MATCH (u:User {id: $userId})-[:APPLIED_TO]->(:Application)-[:ENDED_WITH]->(:Rejection)<-[:SUPPORTED_BY]-(i:Insight)
WHERE i.level IN ['possible_pattern', 'pattern']
OPTIONAL MATCH (i)-[:ABOUT]->(about)
OPTIONAL MATCH (cDirect:Course)-[:TEACHES]->(about)
OPTIONAL MATCH (u)-[:APPLIED_TO]->(:Application)-[:REVEALED_GAP]->(revealed)
OPTIONAL MATCH (cGap:Course)-[:TEACHES]->(revealed)
WITH u, i, coalesce(cDirect, cGap) AS c, coalesce(about, revealed) AS gap
WHERE c IS NOT NULL
OPTIONAL MATCH (u)-[:HAS_SKILL]->(have:Skill)
OPTIONAL MATCH (need:Skill)<-[:TEACHES]-(c)
OPTIONAL MATCH (need)-[:BUILDS_ON]->(have)
WITH i, c, gap, count(DISTINCT have) AS buildsOnHave
RETURN i.level AS insightLevel,
       i.text AS insight,
       i.confidence AS confidence,
       c.id AS courseId,
       c.title AS title,
       c.provider AS provider,
       c.url AS url,
       c.free AS free,
       c.hours AS hours,
       buildsOnHave
ORDER BY
  CASE i.level WHEN 'pattern' THEN 0 ELSE 1 END,
  i.confidence DESC,
  buildsOnHave DESC
LIMIT 25
`,
    params: { userId: p.userId },
  };
}

/** E4 — Everything connected to a company (by id or exact name). */
export function everythingForCompany(p: { companyId?: string | null; name?: string | null }): GraphStatement {
  return {
    name: "query.everythingForCompany",
    cypher: `
MATCH (c:Company)
WHERE ($companyId IS NOT NULL AND c.id = $companyId) OR ($name IS NOT NULL AND c.name = $name)
OPTIONAL MATCH (j:Job)-[:POSTED_BY]->(c)
OPTIONAL MATCH (a:Application)-[:FOR]->(j)
OPTIONAL MATCH (a)-[:ENDED_WITH]->(r:Rejection)
OPTIONAL MATCH (c)-[:IN_INDUSTRY]->(ind:Industry)
RETURN c.id AS companyId,
       c.name AS company,
       ind.name AS industry,
       collect(DISTINCT {jobId: j.id, title: j.title, url: j.url}) AS jobs,
       collect(DISTINCT {applicationId: a.id, status: a.status, date: a.date}) AS applications,
       collect(DISTINCT {rejectionId: r.id, date: r.date, reasonKnown: r.reasonKnown}) AS rejections
`,
    params: { companyId: p.companyId ?? null, name: p.name ?? null },
  };
}

/** E5 — Have I already applied? (reposts / DUPLICATE_OF). */
export function alreadyApplied(p: { userId: string; jobId: string }): GraphStatement {
  return {
    name: "query.alreadyApplied",
    cypher: `
MATCH (j:Job {id: $jobId})
OPTIONAL MATCH (j)-[:DUPLICATE_OF*0..2]-(dup:Job)
WITH j, collect(DISTINCT dup) AS dups
WITH [j] + [d IN dups WHERE d IS NOT NULL | d] AS jobs
UNWIND jobs AS job
MATCH (u:User {id: $userId})-[:APPLIED_TO]->(a:Application)-[:FOR]->(job)
RETURN DISTINCT
  a.id AS applicationId,
  a.status AS status,
  a.date AS date,
  job.id AS jobId,
  job.title AS title,
  job.id = $jobId AS exactJob
ORDER BY date DESC
`,
    params: { userId: p.userId, jobId: p.jobId },
  };
}

/** Count nodes by label — smoke / health. */
export function countByLabel(): GraphStatement {
  return {
    name: "query.countByLabel",
    cypher: `
MATCH (n)
UNWIND labels(n) AS label
RETURN label, count(*) AS n
ORDER BY n DESC, label
`,
  };
}
