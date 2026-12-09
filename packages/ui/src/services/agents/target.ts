import { extractSkills, findCompanyMention, sameCompany, type AgentRequest, type Application, type Job } from "@soarli/core";
import type { AgentContext } from "./context.ts";

/** The job a request is about, from My applications or the feed. */
export interface JobTarget {
  title: string;
  company: string;
  description: string;
  skills: string[];
  contactName?: string;
  app: Application | null;
  job: Job | null;
}

export function stripDemo(company: string): string {
  return company.replace(/\s*\(demo\)\s*$/i, "").trim();
}

function fromApp(app: Application, job: Job | null): JobTarget {
  const description = app.job_description || job?.description || "";
  return {
    title: app.vacancy_title,
    company: app.company_name,
    description,
    skills: app.required_skills.length ? app.required_skills : extractSkills(description),
    contactName: app.card?.hrContact?.name || undefined,
    app,
    job,
  };
}

function fromJob(job: Job): JobTarget {
  return { title: job.title, company: job.company, description: job.description ?? "", skills: extractSkills(job.description ?? ""), app: null, job };
}

/** Explicit ids first (applicationId, jobId), then the company named in args or text. */
export function resolveJobTarget(req: AgentRequest, ctx: AgentContext): JobTarget | null {
  const a = req.args;
  const active = ctx.applications.filter((x) => !x.archived);
  if (typeof a.applicationId === "string") {
    const app = ctx.applications.find((x) => x.id === a.applicationId);
    if (app) return fromApp(app, ctx.jobs.find((j) => j.id === app.jobId) ?? null);
  }
  if (typeof a.jobId === "string") {
    const app = active.find((x) => x.jobId === a.jobId);
    const job = ctx.jobs.find((j) => j.id === a.jobId) ?? null;
    if (app) return fromApp(app, job);
    if (job) return fromJob(job);
  }
  const company =
    typeof a.company === "string" ? a.company : findCompanyMention(req.text, [...active.map((x) => x.company_name), ...ctx.jobs.map((j) => stripDemo(j.company))]);
  if (!company) return null;
  const app = active.filter((x) => sameCompany(company, x.company_name)).sort((x, y) => y.updated_at.localeCompare(x.updated_at))[0];
  if (app) return fromApp(app, ctx.jobs.find((j) => j.id === app.jobId) ?? null);
  const job = ctx.jobs.find((j) => sameCompany(company, stripDemo(j.company)));
  return job ? fromJob(job) : null;
}
