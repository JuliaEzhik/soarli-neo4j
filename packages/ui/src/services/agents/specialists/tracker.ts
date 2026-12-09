import {
  AGENT_META,
  archivePatch,
  companyId,
  duplicateLine,
  findCompanyMention,
  findDuplicates,
  parseCvVersion,
  parseDocument,
  sameCompany,
  titleTokens,
  unarchivePatch,
  type Agent,
  type AgentRequest,
  type AgentResult,
  type Application,
  type DuplicateHit,
} from "@soarli/core";
import { saveApplication } from "../../data.ts";
import type { AgentContext } from "../context.ts";
import { mirrorApplicationsList } from "../persistApplication.ts";
import { putCompany } from "../persist.ts";
import { runLegacyEngine } from "./legacy.ts";

export interface TrackerData {
  applicationIds: string[];
  duplicates?: DuplicateHit[];
}

type Result = AgentResult<TrackerData>;

function result(req: AgentRequest, text: string, data: TrackerData, extra: Partial<Result> = {}): Result {
  return { agent: "tracker", intent: req.intent, ok: true, text, data, engine: "rules", where: "LOCAL", stored: [], ...extra };
}

async function write(ctx: AgentContext, app: Application): Promise<void> {
  if (ctx.writeApplication) await ctx.writeApplication(app);
  else await saveApplication(ctx.app.services.db, ctx.uid, app);
  // Keep the in-memory list current so Relate sync in the same Manager turn sees the write.
  const i = ctx.applications.findIndex((a) => a.id === app.id);
  if (i >= 0) ctx.applications[i] = app;
  else ctx.applications.push(app);
  // Lockstep: mirror after every Tracker write when OPFS/WASM graph is open (Manager mirror remains a backup).
  await mirrorApplicationsList(ctx.uid, {
    graph: ctx.graph,
    applications: ctx.applications,
    userName:
      (ctx.app.profile as { displayName?: string; name?: string } | null)?.displayName ||
      (ctx.app.profile as { displayName?: string; name?: string } | null)?.name ||
      undefined,
  });
}

function label(a: Application): string {
  return `${a.vacancy_title} at ${a.company_name}`;
}

/** Applications the request points at: by company, then narrowed by title words in the text. */
function resolve(req: AgentRequest, pool: Application[]): Application[] {
  const company = typeof req.args.company === "string" ? req.args.company : findCompanyMention(req.text, pool.map((a) => a.company_name));
  const words = titleTokens(req.text);
  const byTitle = (a: Application) => {
    const t = [...titleTokens(a.vacancy_title)];
    return t.length > 0 && t.every((w) => words.has(w));
  };
  const hits = company ? pool.filter((a) => sameCompany(company, a.company_name)) : pool.filter(byTitle);
  if (hits.length > 1) {
    const narrowed = hits.filter(byTitle);
    if (narrowed.length) return narrowed;
  }
  return hits;
}

function pickOne(req: AgentRequest, hits: Application[], verb: string, empty: string): Result | Application {
  if (!hits.length) return result(req, empty, { applicationIds: [] }, { ok: false });
  if (hits.length > 1) {
    return result(req, `Which one should I ${verb.toLowerCase()}?`, { applicationIds: hits.map((h) => h.id) }, {
      choices: hits.slice(0, 6).map((a) => ({ label: label(a), value: `${verb} my ${a.vacancy_title} application at ${a.company_name}` })),
    });
  }
  return hits[0];
}

async function patch(ctx: AgentContext, app: Application, p: Partial<Application>): Promise<Application> {
  const next: Application = { ...app, ...p, company_id: app.company_id || companyId(app.company_name), updated_at: ctx.now.toISOString() };
  await write(ctx, next);
  await putCompany(ctx.store, ctx.uid, app.company_name, "tracker", "rules", ctx.now.getTime());
  return next;
}

async function archive(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const pick = pickOne(req, resolve(req, ctx.applications.filter((a) => !a.archived)), "Archive", "I couldn’t find an active application matching that. Name the company, e.g. “Archive my Siemens application”.");
  if (!("id" in pick && "company_name" in pick)) return pick;
  await patch(ctx, pick, archivePatch(ctx.now));
  return result(req, `Archived **${label(pick)}**. It’s hidden from My applications but kept — nothing was deleted.`, { applicationIds: [pick.id] }, {
    choices: [{ label: "Undo", value: `Unarchive my ${pick.vacancy_title} application at ${pick.company_name}` }],
  });
}

async function unarchive(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const pick = pickOne(req, resolve(req, ctx.applications.filter((a) => a.archived)), "Unarchive", "No archived application matches that.");
  if (!("id" in pick && "company_name" in pick)) return pick;
  await patch(ctx, pick, unarchivePatch());
  return result(req, `Restored **${label(pick)}** to My applications.`, { applicationIds: [pick.id] });
}

function listArchived(req: AgentRequest, ctx: AgentContext): Result {
  const rows = ctx.applications.filter((a) => a.archived);
  if (!rows.length) return result(req, "You have no archived applications.", { applicationIds: [] });
  const lines = rows.map((a) => `- ${label(a)}${a.archived_at ? ` — archived ${a.archived_at.slice(0, 10)}` : ""}`);
  return result(req, `Archived applications (${rows.length}):\n\n${lines.join("\n")}`, { applicationIds: rows.map((a) => a.id) });
}

async function setCvVersion(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const version = parseCvVersion(req.text);
  if (!version) return result(req, "Which CV version? For example: “I sent CV v3 to Siemens”.", { applicationIds: [] }, { ok: false });
  const pick = pickOne(req, resolve(req, ctx.applications.filter((a) => !a.archived)), "Set CV version for", "Which application? Name the company, e.g. “CV v3 for Siemens”.");
  if (!("id" in pick && "company_name" in pick)) return pick;
  await patch(ctx, pick, { cv_version: version });
  return result(req, `Saved: **${label(pick)}** got CV **${version}**.`, { applicationIds: [pick.id] });
}

async function addDocument(req: AgentRequest, ctx: AgentContext): Promise<Result> {
  const doc = parseDocument(req.text, ctx.now);
  if (!doc) return result(req, "Which document? e.g. “Add my portfolio https://… to Siemens” or “I attached a cover letter for Siemens”.", { applicationIds: [] }, { ok: false });
  const pick = pickOne(req, resolve(req, ctx.applications.filter((a) => !a.archived)), "Add the document to", "Which application? Name the company.");
  if (!("id" in pick && "company_name" in pick)) return pick;
  await patch(ctx, pick, { documents: [...(pick.documents ?? []), doc] });
  return result(req, `Added **${doc.name}** to ${label(pick)}. (Only the name${doc.url ? " and link" : ""} are saved — never the file.)`, { applicationIds: [pick.id] });
}

function checkDuplicate(req: AgentRequest, ctx: AgentContext): Result {
  const jobId = typeof req.args.jobId === "string" ? req.args.jobId : null;
  const job = jobId ? ctx.jobs.find((j) => j.id === jobId) : null;
  const company =
    job?.company ??
    (typeof req.args.company === "string" ? req.args.company : null) ??
    findCompanyMention(req.text, [...ctx.applications.map((a) => a.company_name), ...ctx.jobs.map((j) => j.company)]);
  if (!company) return result(req, "Which company? e.g. “Did I already apply to Kranich Delivery?”", { applicationIds: [] }, { ok: false });
  const hits = findDuplicates({ company, title: job?.title, jobId: job?.id, url: job?.url }, ctx.applications);
  const name = company.replace(/\s*\(demo\)\s*$/i, "");
  if (!hits.length) return result(req, `No — nothing at ${name} in your tracker yet.`, { applicationIds: [], duplicates: [] });
  return result(req, `Yes — ${hits.length === 1 ? "one entry" : `${hits.length} entries`} at ${name}:\n\n${hits.map((h) => `- ${duplicateLine(h)}`).join("\n")}`, {
    applicationIds: hits.map((h) => h.applicationId),
    duplicates: hits,
  });
}

export const trackerAgent: Agent<AgentContext> = {
  meta: AGENT_META.tracker,
  async run(req, ctx) {
    switch (req.intent) {
      case "archive":
        return archive(req, ctx);
      case "unarchive":
        return unarchive(req, ctx);
      case "list_archived":
        return listArchived(req, ctx);
      case "set_cv_version":
        return setCvVersion(req, ctx);
      case "add_document":
        return addDocument(req, ctx);
      case "check_duplicate":
        return checkDuplicate(req, ctx);
      default:
        return runLegacyEngine("tracker", req, ctx);
    }
  },
};
