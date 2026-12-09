/**
 * Graph → tracker: turn Application nodes into Firestore-shaped Application rows.
 * When an id matches the Mira seed, use the rich demo record (steps, notes, history).
 */
import { companyId } from "../agents/ids.ts";
import { APP_STATUSES, createApplication, type Application, type AppStatus } from "../tracker.ts";
import { buildMiraApplications } from "./seed/miraStory.ts";
import type { GraphSession, GraphStatement } from "./types.ts";
import { runOrThrow } from "./session.ts";

export function listApplicationsForImport(): GraphStatement {
  return {
    name: "query.listApplicationsForImport",
    cypher: `
MATCH (a:Application)
OPTIONAL MATCH (a)-[:FOR]->(j:Job)
OPTIONAL MATCH (j)-[:POSTED_BY]->(c:Company)
OPTIONAL MATCH (a)-[:ENDED_WITH]->(r:Rejection)
RETURN a.id AS id,
       a.status AS status,
       a.date AS date,
       a.cvVersion AS cvVersion,
       a.archived AS archived,
       a.name AS name,
       j.id AS jobId,
       j.title AS jobTitle,
       c.id AS companyId,
       c.name AS companyName,
       r.date AS rejectionDate
ORDER BY coalesce(a.date, '') DESC, a.id
`,
  };
}

function asStatus(raw: unknown): AppStatus {
  const s = String(raw ?? "applied");
  return (APP_STATUSES as readonly string[]).includes(s) ? (s as AppStatus) : "applied";
}

function hydrateSparse(row: Record<string, unknown>): Application {
  const id = String(row.id);
  const company_name = String(row.companyName || "Unknown company");
  const vacancy_title = String(row.jobTitle || row.name || id);
  const status = asStatus(row.status);
  const applied = typeof row.date === "string" && row.date ? row.date.slice(0, 10) : null;
  const base = createApplication({
    company_name,
    vacancy_title,
    status,
    applied_on: applied,
    jobId: row.jobId ? String(row.jobId) : null,
    now: new Date(),
  });
  const app: Application = {
    ...base,
    id,
    company_id: row.companyId ? String(row.companyId) : companyId(company_name),
    cv_version: row.cvVersion ? String(row.cvVersion) : undefined,
    archived: Boolean(row.archived),
  };
  if (status === "rejected" && typeof row.rejectionDate === "string" && row.rejectionDate) {
    app.result = "fail";
  }
  return app;
}

/** Prefer Mira seed payloads for known demo ids; otherwise build a minimal tracker row. */
export function applicationsFromGraphRows(rows: Array<Record<string, unknown>>): Application[] {
  const miraById = new Map(buildMiraApplications().map((a) => [a.id, a]));
  const out: Application[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const id = String(row.id ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(miraById.get(id) ?? hydrateSparse(row));
  }
  return out;
}

/** Read Application nodes from an open Relate session → tracker applications. */
export async function importApplicationsFromGraph(session: GraphSession): Promise<Application[]> {
  const env = await runOrThrow(session, listApplicationsForImport());
  return applicationsFromGraphRows(env.rows ?? []);
}
