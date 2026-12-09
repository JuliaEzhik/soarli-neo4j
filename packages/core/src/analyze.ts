import { checkDealbreakers, normalizePreferences, prefsPromptBlock } from "./dealbreakers.ts";
import { parseJobLocally } from "./parseLocal.ts";
import { findLeaks, modeForParse, type Mode } from "./privacyRouter.ts";
import { fitPrompt, parseJdPrompt, profileFactsPrompt } from "./prompts.ts";
import { RC_DEFAULTS, type RoutingConfig } from "./remoteConfig.ts";
import { coerceFit, coerceParsedJob, coerceProfileFacts, FIT_SCHEMA, JD_PARSE_SCHEMA, PROFILE_FACTS_SCHEMA } from "./schemas.ts";
import { extractProfileFacts, scoreFitLocally } from "./scoring.ts";
import { hashString, truncate } from "./text.ts";
import type { Analysis, Engine, FitResult, Job, ParsedJob, Preferences, ProfileFacts, Where } from "./types.ts";

/**
 * Abstraction over Firebase AI Logic so the pipeline is testable.
 * `where` must come from `response.inferenceSource` (ON_DEVICE → LOCAL, IN_CLOUD → CLOUD).
 * Must throw when the requested mode can't be served (e.g. ONLY_ON_DEVICE without Gemini Nano).
 */
export interface ModelRunner {
  json(mode: Mode, prompt: string, schema: object): Promise<{ data: unknown; where: Where }>;
}

export interface AnalyzeContext {
  cvText: string;
  prefs: Preferences;
  runner: ModelRunner | null;
  cfg?: RoutingConfig;
  allowCloudParse?: boolean;
  online?: boolean;
  dismissReasons?: string[];
  /** Jobs the user brought in explicitly always get the on-device model. */
  skipTriage?: boolean;
}

export const MAX_CV_CHARS = 6000;

/** Bump when parsing or scoring changes so cached on-device analyses are recomputed. */
export const ANALYSIS_VERSION = 6;

export function cvHash(cvText: string, prefs: Preferences): string {
  return hashString(`v${ANALYSIS_VERSION}\n${cvText}\n${JSON.stringify(normalizePreferences(prefs))}`);
}

function engineFor(where: Where): Engine {
  return where === "LOCAL" ? "nano" : "cloud";
}

export async function parseJob(job: Job, ctx: AnalyzeContext): Promise<{ parsed: ParsedJob; where: Where; engine: Engine }> {
  const cfg = ctx.cfg ?? RC_DEFAULTS;
  const local = parseJobLocally(job);
  const mode = modeForParse(job.description.length, { allowCloudParse: !!ctx.allowCloudParse, online: ctx.online ?? true, cfg });
  let parsed = local;
  let where: Where = "LOCAL";
  let engine: Engine = "rules";
  if (ctx.runner && mode !== "LOCAL_RULES") {
    try {
      const res = await ctx.runner.json(mode, parseJdPrompt(job, cfg.maxOnDeviceJdChars), JD_PARSE_SCHEMA);
      parsed = coerceParsedJob(res.data, job.description, local);
      where = res.where;
      engine = engineFor(res.where);
    } catch {
      /* Gemini Nano unavailable and no cloud opt-in: local rules */
    }
  }
  // Facts the employer entered explicitly beat model guesses.
  if (job.contractType && job.contractType !== "unknown") parsed = { ...parsed, contractType: job.contractType };
  if (job.hrContact?.name) parsed = { ...parsed, hrContact: job.hrContact };
  if (job.location && !parsed.location) parsed = { ...parsed, location: job.location };
  return { parsed, where, engine };
}

/** Fit + gaps + CV tip + LinkedIn message. ONLY_ON_DEVICE or local rules — the CV never goes to the cloud. */
export async function scoreFit(job: Job, parsed: ParsedJob, ctx: AnalyzeContext): Promise<{ fit: FitResult; where: Where; engine: Engine }> {
  const cfg = ctx.cfg ?? RC_DEFAULTS;
  const cv = truncate(ctx.cvText, MAX_CV_CHARS);
  const localFit = scoreFitLocally(cv, parsed, job);
  if (ctx.runner) {
    try {
      const res = await ctx.runner.json(
        "ONLY_ON_DEVICE",
        fitPrompt(cv, job, parsed, truncate(job.description, cfg.fitExcerptChars), ctx.dismissReasons ?? [], prefsPromptBlock(ctx.prefs)),
        FIT_SCHEMA,
      );
      if (res.where !== "LOCAL") throw new Error("Fit scoring must run on-device.");
      return { fit: coerceFit(res.data, localFit), where: "LOCAL", engine: "nano" };
    } catch {
      /* fall through to local rules */
    }
  }
  return { fit: localFit, where: "LOCAL", engine: "rules" };
}

/**
 * Cheap local triage: feed jobs that already fail a dealbreaker or score far below the bar
 * are answered by local rules only, so Gemini Nano is spent on promising jobs.
 */
export function triage(job: Job, ctx: AnalyzeContext): boolean {
  if (ctx.skipTriage || !ctx.runner) return true;
  const cfg = ctx.cfg ?? RC_DEFAULTS;
  const parsed = parseJobLocally(job);
  if (checkDealbreakers(parsed, ctx.prefs, job.description).length) return false;
  if (ctx.cvText.trim().length <= 50) return true;
  return scoreFitLocally(truncate(ctx.cvText, MAX_CV_CHARS), parsed, job).score >= cfg.triageMinScore;
}

export async function analyzeJob(job: Job, ctx: AnalyzeContext): Promise<Analysis> {
  const cfg = ctx.cfg ?? RC_DEFAULTS;
  ctx = { ...ctx, prefs: normalizePreferences(ctx.prefs) };
  if (!triage(job, ctx)) ctx = { ...ctx, runner: null };
  const p = await parseJob(job, ctx);
  const dealbreakers = checkDealbreakers(p.parsed, ctx.prefs, job.description);
  const hasCv = ctx.cvText.trim().length > 50;
  const f = hasCv
    ? await scoreFit(job, p.parsed, ctx)
    : {
        fit: { score: 0, fitSummary: "Import your CV in Settings to get a match score.", missing: "", cvTip: "", linkedinMessage: "" },
        where: "LOCAL" as Where,
        engine: "rules" as Engine,
      };
  return {
    jobId: job.id,
    cvHash: cvHash(ctx.cvText, ctx.prefs),
    parsed: p.parsed,
    parsedBy: p.where,
    parseEngine: p.engine,
    fit: f.fit,
    hasFit: hasCv,
    fitBy: f.where,
    fitEngine: f.engine,
    messageBy: "LOCAL",
    dealbreakers,
    passes: hasCv ? dealbreakers.length === 0 && f.fit.score >= cfg.minMatchScore : dealbreakers.length === 0,
    analyzedAt: Date.now(),
  };
}

/** On-device CV → non-identifying facts; anything that looks personal is dropped. */
export async function extractFacts(cvText: string, runner: ModelRunner | null): Promise<{ facts: ProfileFacts; engine: Engine }> {
  const local = extractProfileFacts(cvText);
  let facts = local;
  let engine: Engine = "rules";
  if (runner) {
    try {
      const res = await runner.json("ONLY_ON_DEVICE", profileFactsPrompt(truncate(cvText, MAX_CV_CHARS)), PROFILE_FACTS_SCHEMA);
      if (res.where === "LOCAL") {
        facts = coerceProfileFacts(res.data, local);
        engine = "nano";
      }
    } catch {
      /* local rules */
    }
  }
  const clean = (v: string) => (findLeaks(v, { cvText }).length ? "" : v);
  return {
    facts: {
      years: Math.min(facts.years, 45),
      roleFamily: clean(facts.roleFamily).slice(0, 40),
      skills: facts.skills.map(clean).filter(Boolean).map((s) => s.slice(0, 30)),
      city: clean(facts.city).slice(0, 30),
    },
    engine,
  };
}
