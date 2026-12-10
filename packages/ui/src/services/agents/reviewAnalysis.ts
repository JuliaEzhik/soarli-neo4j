import {
  appsInScope, buildAnswerScope, classifyRejectionStage, evidenceLabelPlain, evidenceLevelFromCount,
  inferIndustry, inferRoleFamily, normalizeSkill, rankIndustriesByOutcome, reviewFactors, runOrThrow,
  scopePeriodLabel, reachedInterviewOrOffer, savedApplicationFit, weightedOutcomeScore, REJECTION_STAGE_SHORT,
  type AnswerScope, type LastAnswerSnapshot,
} from "@soarli/core";
import type { AgentContext } from "./context.ts";

type Case = {
  industry?: string;
  role?: string;
  rejected: boolean;
  reached: boolean;
  gaps: string[];
  fit: number | null;
  title: string;
  company: string;
  id: string;
};
const rejected = (cases: Case[]) => cases.filter(c => c.rejected).length;
const rate = (cases: Case[]) =>
  `${rejected(cases)} of ${cases.length} (${Math.round(100 * rejected(cases) / cases.length)}%)`;
const evidence = (n: number, total: number) =>
  `${evidenceLabelPlain(evidenceLevelFromCount(n))} · ${n} of ${total} rejections`;
const labels = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && !!s.trim()) : [];
function category(v: unknown, fallback?: string) {
  const values = labels(v);
  return values.length > 1 ? undefined : values[0] ?? fallback;
}

async function reviewCohort(ctx: AgentContext, scope: AnswerScope) {
  const apps = appsInScope(ctx.applications, scope);
  const links = new Map<string, Record<string, unknown>>();
  if (ctx.graph && apps.length) {
    try {
      const result = await runOrThrow(ctx.graph, reviewFactors(ctx.uid, apps.map(a => a.id)));
      for (const row of result.rows) links.set(String(row.applicationId), row);
    } catch {
      // An unopened/partial local mirror must not discard tracker denominators.
    }
  }
  const cases: Case[] = apps.map(a => {
    const row = links.get(a.id);
    const role = inferRoleFamily(a.vacancy_title);
    return {
      id: a.id,
      company: a.company_name,
      industry: category(row?.industries, inferIndustry(`${a.company_name} ${a.job_description} ${a.vacancy_title}`)?.name),
      role: category(row?.roles, role.id === "rf_other" ? undefined : role.name),
      rejected: a.status === "rejected",
      reached: reachedInterviewOrOffer(a),
      fit: savedApplicationFit(a),
      title: a.vacancy_title.trim(),
      gaps: [...labels(row?.gaps), ...(a.card?.missingSkills ?? [])].map(normalizeSkill),
    };
  });
  return { apps, cases };
}

export type ReviewAnswer = {
  text: string;
  snapshot: LastAnswerSnapshot | null;
  chips?: Array<{ id: string; label: string; value: string }>;
};

/** Advice about the selected applications, not a diagnosis from an industry rate. */
export async function applicationAdvice(ctx: AgentContext, scope: AnswerScope): Promise<ReviewAnswer> {
  const { apps, cases } = await reviewCohort(ctx, scope);
  const losses = cases.filter(c => c.rejected);
  const cohort = `${scopePeriodLabel(scope)} · ${losses.length} rejections in ${cases.length} ${scope.industry ? `${scope.industry} ` : ""}applications`;
  const snapshot: LastAnswerSnapshot = {
    kind: "rejectionReview",
    period: scope.period,
    rows: [],
    totals: {
      applications: cases.length,
      rejections: losses.length,
      open: Math.max(0, cases.length - losses.length),
      rate: cases.length ? losses.length / cases.length : 0,
    },
    applicationIds: scope.applicationIds,
    rejectionIds: scope.rejectionIds,
    at: Date.now(),
  };
  if (!losses.length) {
    return {
      text: `There’s no rejection in this group to point to a specific improvement. For the next application, check that your CV shows one concrete example for the posting’s main requirement.\n\n${cohort}`,
      snapshot,
    };
  }
  const gaps = new Map<string, number>();
  for (const c of losses) for (const gap of new Set(c.gaps.filter(Boolean))) {
    gaps.set(gap, (gaps.get(gap) ?? 0) + 1);
  }
  const top = [...gaps].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (top) {
    const [skill, n] = top;
    return {
      text: `Start with **${skill}**. If you’ve used it, show what you built or improved with it in one CV bullet. If you haven’t, practise it before claiming it.\n\nYour saved comparisons flagged ${skill} as a gap. ${evidence(n, losses.length)}. That’s a reason to check the match, not proof it caused a rejection.\n\n${cohort}`,
      snapshot,
    };
  }
  const stages = new Map<ReturnType<typeof classifyRejectionStage>, number>();
  for (const a of apps.filter(a => a.status === "rejected")) {
    const stage = classifyRejectionStage(a);
    stages.set(stage, (stages.get(stage) ?? 0) + 1);
  }
  const ranked = [...stages].sort((a,b) => b[1] - a[1]);
  const [stage, n] = ranked[0]!;
  if (stage === "unknown" || n === ranked[1]?.[1]) {
    return {
      text: `Start by recording the last round and any feedback for each rejection. There’s no recorded skill gap or single clear stage to prioritize, so I wouldn’t change your target industry on these counts alone.\n\n${cohort}`,
      snapshot,
    };
  }
  const action = {
    cv_screen: "For the next application, take the posting’s main requirement and put a matching achievement near the top of your CV. Say what you did and what changed.",
    hr_screen: "Practise a short answer to “Why this role?” using one requirement from the posting and one example from your experience.",
    technical: "Rework one task from your technical round and practise explaining how you checked your answer.",
    behavioural: "Practise one interview story that names the situation, your own action and the result.",
  }[stage];
  return {
    text: `${action}\n\n${stage === "cv_screen" ? "No interview was recorded before the rejection" : `The last recorded stage was ${REJECTION_STAGE_SHORT[stage]}`} in ${n} of ${losses.length} cases. ${evidence(n, losses.length)}. That shows where to start, not why the employer said no.\n\n${cohort}`,
    snapshot,
  };
}

type TargetGroup = {
  label: string;
  industry?: string;
  role?: string;
  total: number;
  hits: number;
  applicationIds: string[];
  positions: Array<{ applicationId: string; title: string; company: string; status?: string; reached?: boolean }>;
};

function formatTargetGroupLine(g: TargetGroup): string {
  const reachedTitles = g.positions.filter((p) => p.reached).map((p) => p.title);
  const titles = [...new Set(reachedTitles)].slice(0, 2).join(", ");
  return `**${g.label}** — ${g.hits} of ${g.total} reached interview/offer${titles ? `; ${reachedTitles.length === 1 ? "position" : "positions"}: ${titles}` : ""}. ${evidenceLabelPlain(evidenceLevelFromCount(g.hits))} · ${g.hits} progressed.`;
}

/** Build industry+role groups and rank by weighted interview rate. */
export async function rankTargetGroups(
  ctx: AgentContext,
  scope: AnswerScope,
): Promise<{ cases: Case[]; reached: Case[]; ranked: TargetGroup[]; baseRate: number }> {
  const { cases } = await reviewCohort(ctx, scope);
  const reached = cases.filter((c) => c.reached);
  const groups = new Map<string, TargetGroup>();
  const scopedApps = appsInScope(ctx.applications, scope);
  for (const c of cases) {
    const role = c.role && c.role !== "Other" ? c.role : c.title || "Role not recorded";
    const industry = c.industry || "industry not known";
    const key = JSON.stringify([industry, role]);
    const g = groups.get(key) ?? {
      label: `${role} in ${industry}`,
      industry: c.industry,
      role: c.role,
      total: 0,
      hits: 0,
      applicationIds: [],
      positions: [],
    };
    g.total++;
    g.applicationIds.push(c.id);
    const app = scopedApps.find((a) => a.id === c.id);
    if (c.title) {
      g.positions.push({
        applicationId: c.id,
        title: c.title,
        company: c.company,
        status: app?.status,
        reached: c.reached,
      });
    }
    if (c.reached) g.hits++;
    groups.set(key, g);
  }
  const baseRate = cases.length ? reached.length / cases.length : 0;
  const ranked = [...groups.values()]
    .filter((g) => g.hits)
    .sort(
      (a, b) =>
        weightedOutcomeScore(b.hits, b.total, baseRate) -
          weightedOutcomeScore(a.hits, a.total, baseRate) ||
        b.hits - a.hits ||
        a.label.localeCompare(b.label),
    );
  return { cases, reached, ranked, baseRate };
}

export async function recommendSearchTargets(
  ctx: AgentContext,
  scope: AnswerScope,
  opts: { industryOnly?: boolean; positionAdvice?: boolean } = {},
): Promise<ReviewAnswer> {
  if (opts.industryOnly) {
    const ranked = rankIndustriesByOutcome(ctx.applications, scope, ctx.now.getTime());
    // Optional one-liner for saved fit — never the ranking key.
    const apps = appsInScope(ctx.applications, scope);
    const byIndustry = new Map<string, { sum: number; n: number }>();
    for (const a of apps) {
      const name = inferIndustry(`${a.company_name} ${a.job_description} ${a.vacancy_title}`)?.name;
      const fit = savedApplicationFit(a);
      if (!name || fit === null) continue;
      const g = byIndustry.get(name) ?? { sum: 0, n: 0 };
      g.sum += fit;
      g.n += 1;
      byIndustry.set(name, g);
    }
    const fitTop = [...byIndustry].sort((a, b) => b[1].sum / b[1].n - a[1].sum / a[1].n)[0];
    const fitLine = fitTop
      ? `Your saved CV-to-posting fit is highest for ${fitTop[0]} (${Math.round(fitTop[1].sum / fitTop[1].n)}%, ${fitTop[1].n} scored).`
      : null;
    const parts = ranked.text.split("\n\n");
    // Insert fit line before the last caveat/scope when present.
    if (fitLine && parts.length >= 2) {
      parts.splice(parts.length - 2, 0, fitLine);
    }
    return { text: parts.join("\n\n"), snapshot: ranked.snapshot, chips: ranked.chips };
  }

  const { cases, reached, ranked } = await rankTargetGroups(ctx, scope);
  const scopeLine = `${scopePeriodLabel(scope)} · ${reached.length} of ${cases.length} applications reached an interview or offer.`;
  if (!reached.length) {
    return {
      text: `${scopeLine}\n\nThere’s no interview or offer in this group to point to a particular industry or position. I wouldn’t narrow your search based on rejection counts alone.`,
      snapshot: {
        kind: "searchTargets",
        period: scope.period,
        rows: [],
        totals: {
          applications: cases.length,
          rejections: rejected(cases),
          open: Math.max(0, cases.length - rejected(cases)),
          rate: cases.length ? rejected(cases) / cases.length : 0,
        },
        applicationIds: scope.applicationIds,
        rejectionIds: scope.rejectionIds,
        at: Date.now(),
      },
    };
  }

  const top = ranked.slice(0, opts.positionAdvice ? 1 : 3);
  const best = top[0]!;
  const thinPeriod = scope.period !== "all history" && best.hits <= 1;
  let strongerLine: string | null = null;
  if (thinPeriod) {
    const allScope = buildAnswerScope({
      apps: ctx.applications,
      period: "all history",
      now: ctx.now.getTime(),
      source: "review",
    });
    const all = await rankTargetGroups(ctx, allScope);
    const allBest = all.ranked[0];
    // Stronger = more interviews reached (not merely a different 1-of-1 group).
    if (allBest && allBest.hits > best.hits) {
      strongerLine = `All history gives a stronger signal: ${formatTargetGroupLine(allBest)}`;
    }
  }

  const options = top.map(formatTargetGroupLine);
  const lead =
    opts.positionAdvice || thinPeriod
      ? null
      : reached.length === 1
        ? "For your next applications, test roles like the one that progressed:"
        : "For your next applications, prioritize the combinations where you’ve reached interviews or offers:";
  const caveat =
    reached.length === 1 || thinPeriod
      ? "One result is a lead to test, not enough to favor that whole industry or rule out the others."
      : "These are observed outcomes so far, not a prediction of your next offer.";
  const text = [lead, ...options, strongerLine, scopeLine, caveat].filter(Boolean).join("\n\n");

  const snapshot: LastAnswerSnapshot = {
    kind: "searchTargets",
    period: scope.period,
    rows: top.map((g) => ({
      key: g.label,
      applications: g.total,
      rejections: 0,
      open: Math.max(0, g.total - g.hits),
      reachedInterview: g.hits,
      rate: g.total ? g.hits / g.total : 0,
      industry: g.industry,
      roleFamily: g.role,
      applicationIds: g.applicationIds,
      positions: g.positions,
    })),
    totals: {
      applications: cases.length,
      rejections: rejected(cases),
      open: Math.max(0, cases.length - rejected(cases)),
      rate: cases.length ? rejected(cases) / cases.length : 0,
    },
    applicationIds: scope.applicationIds,
    rejectionIds: scope.rejectionIds,
    at: Date.now(),
  };

  const chips: Array<{ id: string; label: string; value: string }> = [];
  if (scope.period !== "all history") {
    chips.push({
      id: "target-all-history",
      label: "Compare all history",
      value: "Which industries and roles should I target across all history?",
    });
  }
  chips.push({
    id: "show-all-positions",
    label: "Show all positions",
    value: "Show all positions",
  });
  return { text, snapshot, chips };
}

export async function analyzeReview(ctx: AgentContext, scope: AnswerScope, args: Record<string, unknown>): Promise<ReviewAnswer> {
  const { apps, cases } = await reviewCohort(ctx, scope);
  const n = rejected(cases);
  const scopeLabel = scopePeriodLabel(scope);
  const snapshot: LastAnswerSnapshot = {
    kind: "rejectionReview",
    period: scope.period,
    rows: [],
    totals: {
      applications: cases.length,
      rejections: n,
      open: Math.max(0, cases.length - n),
      rate: cases.length ? n / cases.length : 0,
    },
    applicationIds: scope.applicationIds,
    rejectionIds: scope.rejectionIds,
    at: Date.now(),
  };
  if (!n) {
    return {
      text: `${scopeLabel}: there are no recorded rejections in these applications to test that explanation against.`,
      snapshot,
    };
  }
  const lines = [`${scopeLabel} · ${rate(cases)} applications rejected so far.`];
  if (args.factor === "skill") {
    const skill = String(args.skill);
    const gaps = cases.filter(c => c.gaps.includes(normalizeSkill(skill)));
    lines.push(gaps.length
      ? `${skill} was recorded as a gap in ${gaps.length} applications; ${rate(gaps)} were rejected. ${rejected(gaps) ? evidence(rejected(gaps), n) + ". " : ""}A recorded gap is not an employer’s reason for rejecting you.`
      : `None of these applications has a recorded ${skill} gap. That means I can’t verify it as a reason, not that the skill played no part.`);
  } else if (args.factor !== "screening") {
    const dim = args.factor === "role" ? "role" : "industry";
    const known = cases.filter(c => c[dim]);
    const groups = new Map<string, Case[]>();
    for (const c of known) {
      const key = c[dim]!;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(c);
    }
    const key = typeof args.industry === "string" && dim === "industry" ? args.industry
      : [...groups].sort(([,a], [,b]) => rejected(b) - rejected(a) || b.length - a.length)[0]?.[0];
    const group = key ? groups.get(key) : undefined;
    if (group) {
      const peers = known.filter(c => c[dim] !== key);
      lines.push(`In **${key}**, ${rate(group)} applications were rejected${peers.length ? `, versus ${rate(peers)} across the other known ${dim === "role" ? "role families" : "industries"}` : "; there is no other known group to compare"}.${rejected(group) ? ` ${evidence(rejected(group), n)}.` : ""}`);
      if (peers.length) {
        const higher = rejected(group) / group.length > rejected(peers) / peers.length;
        lines.push(higher
          ? `The observed rate is higher in ${key}. That’s a comparison worth tracking, not evidence that the ${dim} caused the rejections.`
          : `The observed rate is no higher in ${key}. The rejection count alone isn’t a reason to avoid that ${dim}.`);
        if (group.length < 3 || peers.length < 3) lines.push("At least one group has fewer than three applications, so a single outcome can change the comparison substantially.");
        if (dim === "industry") {
          const peerRoles = new Set(peers.map(c => c.role));
          const shared = new Map<string, number>();
          for (const c of group) {
            if (c.role && peerRoles.has(c.role)) shared.set(c.role, 1 + (shared.get(c.role) ?? 0));
          }
          const role = [...shared].sort((a, b) => b[1] - a[1])[0]?.[0];
          if (role) lines.push(`Comparing only ${role} roles: ${rate(group.filter(c => c.role === role))} rejected in ${key}, versus ${rate(peers.filter(c => c.role === role))} elsewhere.`);
          else lines.push("There’s no shared role family on record across those groups, so I can’t separate industry from the types of roles you chose.");
        }
      }
    } else lines.push(`There are no applications with ${key ? `the ${dim} ${key}` : `a known ${dim}`} in this scope to compare.`);
    if (known.length < cases.length) lines.push(`${cases.length - known.length} of ${cases.length} applications lack an unambiguous ${dim}; they count in the overall rate but not in the group comparison.`);
  }
  const screened = apps.filter(a => a.status === "rejected" && classifyRejectionStage(a) === "cv_screen").length;
  if (screened) lines.push(`**CV screening** · ${evidence(screened,n)} stopped before a recorded interview. That tells us where they stopped, not whether your CV was the reason.`);
  else if (args.factor === "screening") lines.push("None of these rejections is recorded at CV screening, so the tracker doesn’t support that explanation.");
  const open = apps.filter(a => a.status === "applied" || a.status === "interviewing").length;
  if (open) lines.push(`${open} ${open === 1 ? "application is" : "applications are"} still open; these are rates so far, not final outcomes.`);
  return { text: lines.join("\n\n"), snapshot };
}
