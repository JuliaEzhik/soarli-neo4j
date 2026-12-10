import {
  appsInScope, classifyRejectionStage, evidenceLabelPlain, evidenceLevelFromCount,
  inferIndustry, inferRoleFamily, normalizeSkill, reviewFactors, runOrThrow,
  scopePeriodLabel, reachedInterviewOrOffer, savedApplicationFit, REJECTION_STAGE_SHORT, type AnswerScope,
} from "@soarli/core";
import type { AgentContext } from "./context.ts";

type Case = { industry?: string; role?: string; rejected: boolean; gaps: string[] };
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
  const cases = apps.map(a => {
    const row = links.get(a.id);
    const role = inferRoleFamily(a.vacancy_title);
    return {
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

/** Advice about the selected applications, not a diagnosis from an industry rate. */
export async function applicationAdvice(ctx: AgentContext, scope: AnswerScope) {
  const { apps, cases } = await reviewCohort(ctx, scope);
  const losses = cases.filter(c => c.rejected);
  const cohort = `${scopePeriodLabel(scope)} · ${losses.length} rejections in ${cases.length} ${scope.industry ? `${scope.industry} ` : ""}applications`;
  if (!losses.length) return `There’s no rejection in this group to point to a specific improvement. For the next application, check that your CV shows one concrete example for the posting’s main requirement.\n\n${cohort}`;
  const gaps = new Map<string, number>();
  for (const c of losses) for (const gap of new Set(c.gaps.filter(Boolean))) {
    gaps.set(gap, (gaps.get(gap) ?? 0) + 1);
  }
  const top = [...gaps].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (top) {
    const [skill, n] = top;
    return `Start with **${skill}**. If you’ve used it, show what you built or improved with it in one CV bullet. If you haven’t, practise it before claiming it.\n\nYour saved comparisons flagged ${skill} as a gap. ${evidence(n, losses.length)}. That’s a reason to check the match, not proof it caused a rejection.\n\n${cohort}`;
  }
  const stages = new Map<ReturnType<typeof classifyRejectionStage>, number>();
  for (const a of apps.filter(a => a.status === "rejected")) {
    const stage = classifyRejectionStage(a);
    stages.set(stage, (stages.get(stage) ?? 0) + 1);
  }
  const ranked = [...stages].sort((a,b) => b[1] - a[1]);
  const [stage, n] = ranked[0]!;
  if (stage === "unknown" || n === ranked[1]?.[1]) {
    return `Start by recording the last round and any feedback for each rejection. There’s no recorded skill gap or single clear stage to prioritize, so I wouldn’t change your target industry on these counts alone.\n\n${cohort}`;
  }
  const action = {
    cv_screen: "For the next application, take the posting’s main requirement and put a matching achievement near the top of your CV. Say what you did and what changed.",
    hr_screen: "Practise a short answer to “Why this role?” using one requirement from the posting and one example from your experience.",
    technical: "Rework one task from your technical round and practise explaining how you checked your answer.",
    behavioural: "Practise one interview story that names the situation, your own action and the result.",
  }[stage];
  return `${action}\n\n${stage === "cv_screen" ? "No interview was recorded before the rejection" : `The last recorded stage was ${REJECTION_STAGE_SHORT[stage]}`} in ${n} of ${losses.length} cases. ${evidence(n, losses.length)}. That shows where to start, not why the employer said no.\n\n${cohort}`;
}

function compareIndustries(cases: Awaited<ReturnType<typeof reviewCohort>>["cases"], scope: AnswerScope) {
  const groups = new Map<string, { total: number; scored: number; sum: number; reached: number }>();
  for (const c of cases) {
    if (!c.industry) continue;
    const g = groups.get(c.industry) ?? { total: 0, scored: 0, sum: 0, reached: 0 };
    g.total++;
    if (c.fit !== null) { g.scored++; g.sum += c.fit; }
    if (c.reached) g.reached++;
    groups.set(c.industry, g);
  }
  const rows = [...groups].map(([name,g]) => ({ name, ...g }));
  const scored = rows.filter(r => r.scored);
  const byFit = scored.length > 0;
  const metric = (r: typeof rows[number]) => byFit ? r.sum / r.scored : r.reached / r.total;
  const ranked = (byFit ? scored : rows).sort((a,b) => metric(b) - metric(a) || a.name.localeCompare(b.name));
  const first = ranked[0];
  const ties = first ? ranked.filter(r => metric(r) === metric(first)) : [];
  const known = rows.reduce((sum, r) => sum + r.total, 0);
  const scopeLine = `${scopePeriodLabel(scope)} · ${cases.length} applications · ${known} with a known industry`;
  if (!first || (!byFit && !first.reached)) {
    return `I can’t identify a strongest industry match in this period. None of the applications with a known industry has a saved fit score or reached an interview or offer.\n\n${scopeLine}`;
  }
  const names = ties.map(r => `**${r.name}**`).join(" and ");
  const lead = byFit
    ? `${names} ${ties.length > 1 ? "tie for the highest" : scored.length === 1 ? "is the only industry with a" : "has the highest average"} saved CV-to-posting fit score (${Number(metric(first).toFixed(1))}%).`
    : `${names} ${ties.length > 1 ? "share" : "shows"} the strongest interview signal so far. There are no saved fit scores for known industries, so this is traction, not a CV match.`;
  const details = ranked.map(r => `**${r.name}** — ${byFit ? `${Number(metric(r).toFixed(1))}% average fit (${r.scored} of ${r.total} scored); ` : ""}${r.reached} of ${r.total} reached interview or offer.`);
  const coverage = byFit && scored.length < rows.length ? ` ${rows.length - scored.length} other ${rows.length - scored.length === 1 ? "industry has" : "industries have"} no saved score.` : "";
  const caveat = (byFit ? first.scored : first.reached) === 1
    ? "One result is a lead to test, not enough to narrow your search."
    : "These results describe the roles you applied to, not every job in those industries.";
  return [lead, details.length > 1 ? details.map(s => `- ${s}`).join("\n") : details[0], caveat + coverage, scopeLine].join("\n\n");
}

export async function recommendSearchTargets(ctx: AgentContext, scope: AnswerScope, industryFit = false) {
  const { cases } = await reviewCohort(ctx, scope);
  if (industryFit) return compareIndustries(cases, scope);
  const reached = cases.filter(c => c.reached);
  const scopeLine = `${scopePeriodLabel(scope)} · ${reached.length} of ${cases.length} applications reached an interview or offer.`;
  if (!reached.length) return `${scopeLine}\n\nThere’s no interview or offer in this group to point to a particular industry or position. I wouldn’t narrow your search based on rejection counts alone.`;

  // Keep actual pairs together: independently picking the best industry and
  // the best role can suggest a combination the user has never applied for.
  const groups = new Map<string, { label: string; total: number; hits: number; titles: Set<string> }>();
  for (const c of cases) {
    const role = c.role && c.role !== "Other" ? c.role : c.title || "Role not recorded";
    const industry = c.industry || "industry not known";
    const key = JSON.stringify([industry, role]);
    const g = groups.get(key) ?? { label: `${role} in ${industry}`, total: 0, hits: 0, titles: new Set<string>() };
    g.total++;
    if (c.reached) {
      g.hits++;
      if (c.title) g.titles.add(c.title);
    }
    groups.set(key, g);
  }
  const ranked = [...groups.values()].filter(g => g.hits)
    .sort((a,b) => b.hits - a.hits || b.hits/b.total - a.hits/a.total || a.label.localeCompare(b.label));
  const options = ranked.slice(0, 3).map(g => {
    const titles = [...g.titles].slice(0, 2).join(", ");
    return `**${g.label}** — ${g.hits} of ${g.total} reached interview/offer${titles ? `; ${g.titles.size === 1 ? "position" : "positions"}: ${titles}` : ""}. ${evidenceLabelPlain(evidenceLevelFromCount(g.hits))} · ${g.hits} progressed.`;
  });
  return [reached.length === 1 ? "For your next applications, test roles like the one that progressed:" : "For your next applications, prioritize the combinations where you’ve reached interviews or offers:",
    ...options, scopeLine,
    reached.length === 1 ? "One result is a lead to test, not enough to favor that whole industry or rule out the others." : "These are observed outcomes so far, not a prediction of your next offer.",
  ].join("\n\n");
}

export async function analyzeReview(ctx: AgentContext, scope: AnswerScope, args: Record<string, unknown>) {
  const { apps, cases } = await reviewCohort(ctx, scope);
  const n = rejected(cases);
  const scopeLabel = scopePeriodLabel(scope);
  if (!n) return `${scopeLabel}: there are no recorded rejections in these applications to test that explanation against.`;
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
  return lines.join("\n\n");
}
