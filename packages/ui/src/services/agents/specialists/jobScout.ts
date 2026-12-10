import {
  AGENT_META,
  analyzeJob,
  buildCvTips,
  cvHash,
  findCompanyMention,
  findLeaks,
  rankTopMatches,
  reportWeaknesses,
  stableId,
  type Agent,
  type AgentEngine,
  type AgentRequest,
  type AgentResult,
  type Analysis,
  type CvTip,
  type CvWeaknessDoc,
  type Handoff,
  type Job,
  type StoredRef,
} from "@soarli/core";
import { loadAnalysis, saveAnalysis } from "../../profile.ts";
import type { AgentContext } from "../context.ts";
import { putCompany, putSkill } from "../persist.ts";
import { runLegacyEngine } from "./legacy.ts";

export interface TopMatch {
  jobId: string;
  title: string;
  company: string;
  companyId: string;
  url: string;
  location: string;
  score: number;
  passes: boolean;
  fitEngine: AgentEngine;
  summary: string;
  tips: CvTip[];
}

export interface JobScoutData {
  matches: TopMatch[];
  scored: number;
  needsCv: boolean;
}

const MAX_SCORED = 40;

async function analysisFor(job: Job, ctx: AgentContext, hash: string): Promise<Analysis> {
  const { profile, cfg, services } = ctx.app;
  const cached = await loadAnalysis(services.local, ctx.uid, job.id, hash);
  if (cached) return cached;
  // Rules only here: the feed's on-device queue upgrades these to Gemini Nano in the background.
  const a = await analyzeJob(job, { cvText: profile.cvText, prefs: profile.prefs, runner: null, cfg, online: ctx.app.online });
  await saveAnalysis(services.local, ctx.uid, a);
  return a;
}

function strip(company: string): string {
  return company.replace(/\s*\(demo\)\s*$/i, "").trim();
}

function excludedJobIds(ctx: AgentContext): Set<string> {
  const ids = new Set<string>();
  for (const a of ctx.applications) if (a.jobId && !a.archived) ids.add(a.jobId);
  for (const d of ctx.app.profile.dismissals) ids.add(d.jobId);
  return ids;
}

async function storeTips(ctx: AgentContext, m: TopMatch, engine: AgentEngine, hash: string): Promise<StoredRef[]> {
  const { store, uid } = ctx;
  const now = ctx.now.getTime();
  const stored: StoredRef[] = [];
  const reports = [];
  for (const t of m.tips) {
    if (findLeaks(t.tip, { cvText: ctx.app.profile.cvText }).length) continue;
    const sid = await putSkill(store, uid, t.skill, "skill", "jobScout", engine, now);
    const id = stableId("cvw", m.jobId, sid, hash);
    const doc: CvWeaknessDoc = {
      id,
      uid,
      createdAt: now,
      source: "jobScout",
      engine,
      jobId: m.jobId,
      companyId: m.companyId,
      skillId: sid,
      skillLabel: t.skill,
      kind: t.kind,
      tip: t.tip,
      matchScore: m.score,
    };
    await store.put("cvWeaknesses", doc);
    stored.push({ collection: "cvWeaknesses", id });
    const linkedApp = ctx.applications.find((a) => a.jobId && a.jobId === m.jobId);
    reports.push({
      skillId: sid,
      label: t.skill,
      kind: "skill" as const,
      agent: "jobScout" as const,
      engine,
      ref: id,
      evidence: {
        applicationId: linkedApp?.id ?? m.jobId,
        jobId: m.jobId,
        company: strip(m.company) || m.company,
        origin: "cv_analysis" as const,
        at: now,
      },
    });
  }
  await reportWeaknesses(store, uid, reports, now);
  return stored;
}

function render(matches: TopMatch[], single: boolean): string {
  if (!matches.length) return "No scored jobs yet. Open **New positions** (or add jobs) and I’ll rank them against your CV.";
  const lines = matches.map((m, i) => {
    const head = `${single ? "" : `${i + 1}. `}**${m.title}** — ${strip(m.company)} · ${m.score}% fit${m.passes ? "" : " (fails a dealbreaker)"}`;
    const tips = m.tips.length ? m.tips.map((t) => `   - ${t.tip}`).join("\n") : "   - Your CV already covers what this ad asks for.";
    return `${head}\n${tips}`;
  });
  return `${single ? "CV tips for this job" : "Your top matches"} (scored on this device; tips use only what your CV says):\n\n${lines.join("\n")}`;
}

async function topMatches(req: AgentRequest, ctx: AgentContext): Promise<AgentResult<JobScoutData>> {
  const { profile } = ctx.app;
  const needsCv = profile.cvText.trim().length <= 50;
  if (needsCv) {
    return {
      agent: "jobScout",
      intent: req.intent,
      ok: true,
      text: "Import your CV in **Settings** first — I only give tips grounded in your real CV.",
      data: { matches: [], scored: 0, needsCv },
      engine: "none",
      where: "LOCAL",
      stored: [],
    };
  }

  const hash = cvHash(profile.cvText, profile.prefs);
  const single = req.intent === "cv_tips";
  const wanted =
    typeof req.args.jobId === "string"
      ? req.args.jobId
      : typeof req.args.jobRef === "string"
        ? req.args.jobRef
        : typeof req.args.listRef === "string"
          ? req.args.listRef
          : null;
  const company = typeof req.args.company === "string" ? req.args.company : findCompanyMention(req.text, ctx.jobs.map((j) => j.company));
  let pool = [...ctx.jobs].sort((a, b) => (b.createdAt ?? b.postedAt) - (a.createdAt ?? a.postedAt));
  if (wanted) pool = pool.filter((j) => j.id === wanted);
  else if (single) {
    pool = pool.filter((j) => (company ? strip(j.company).toLowerCase() === strip(company).toLowerCase() : false));
  }
  pool = pool.slice(0, MAX_SCORED);

  const analyses: Array<{ job: Job; a: Analysis }> = [];
  for (const job of pool) {
    ctx.signal?.throwIfAborted();
    analyses.push({ job, a: await analysisFor(job, ctx, hash) });
  }

  const candidates = analyses.map(({ job, a }) => ({
    jobId: job.id,
    title: job.title,
    company: job.company,
    url: job.url,
    score: a.fit.score,
    passes: a.passes,
    jdSkills: a.parsed.skills,
    location: job.location,
    fitEngine: a.fitEngine as AgentEngine,
    summary: a.fit.fitSummary,
  }));
  const ranked = single ? candidates.slice(0, 1) : rankTopMatches(candidates, excludedJobIds(ctx), 5);

  const engine: AgentEngine = ranked.some((r) => r.fitEngine === "nano") ? "nano" : "rules";
  const matches: TopMatch[] = [];
  const stored: StoredRef[] = [];
  for (const r of ranked) {
    const cid = await putCompany(ctx.store, ctx.uid, r.company, "jobScout", engine, ctx.now.getTime());
    const m: TopMatch = { ...r, companyId: cid, tips: buildCvTips(profile.cvText, r.jdSkills, single ? 5 : 3) };
    matches.push(m);
    stored.push(...(await storeTips(ctx, m, engine, hash)));
  }

  const handoffs: Handoff[] = [];
  if (matches.some((m) => m.tips.length)) {
    handoffs.push({ to: "learningCoach", intent: "recommend", args: {}, reason: "gaps found", auto: false, label: "What should I learn next?" });
  }
  if (matches[0]) {
    handoffs.push({
      to: "writer",
      intent: "cover_letter",
      args: { jobId: matches[0].jobId },
      reason: "best match",
      auto: false,
      label: `Write a cover letter for ${strip(matches[0].company)}`,
    });
  }

  return {
    agent: "jobScout",
    intent: req.intent,
    ok: true,
    text: single && !matches.length ? `I couldn’t find that job in your feed${company ? ` (${company})` : ""}.` : render(matches, single),
    data: { matches, scored: analyses.length, needsCv },
    engine,
    where: "LOCAL",
    stored,
    handoffs,
  };
}

export const jobScoutAgent: Agent<AgentContext> = {
  meta: AGENT_META.jobScout,
  async run(req, ctx) {
    if (req.intent === "top_matches" || req.intent === "cv_tips") return topMatches(req, ctx);
    return runLegacyEngine("jobScout", req, ctx);
  },
};
