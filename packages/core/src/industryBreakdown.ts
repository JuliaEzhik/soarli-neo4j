/**
 * Local industry breakdown + answers about the last analytic reply.
 * Counts from tracker applications (sent date); never invents industries.
 */
import type { Application } from "./tracker.ts";
import { inferIndustry, inferRoleFamily } from "./graph/taxonomy.ts";
import type { InsightLevel } from "./graph/types.ts";
import type {
  ConversationFocus,
  LastAnswerPosition,
  LastAnswerRow,
  LastAnswerSnapshot,
} from "./nl/context.ts";
import { maskCompanyMentions } from "./nl/guards.ts";
import { isAnswerScopeFresh, scopePeriodLabel, type AnswerScope } from "./answerScope.ts";
import { filterApplicationsByPeriod, parsePeriod, periodWindow, type ReviewPeriod } from "./period.ts";
import { isLearningAsk } from "./nl/registry.ts";

const UNKNOWN = "(unknown industry)";

export function evidenceLevelFromCount(n: number): InsightLevel {
  if (n >= 3) return "pattern";
  if (n === 2) return "possible_pattern";
  return "observation";
}

export function evidenceLabelPlain(level: InsightLevel): string {
  if (level === "pattern") return "Pattern";
  if (level === "possible_pattern") return "Possible pattern";
  return "Observation";
}

function industryOf(app: Application): string {
  return inferIndustry(`${app.company_name} ${app.job_description} ${app.vacancy_title}`)?.name ?? UNKNOWN;
}

function reachedInterview(app: Application): boolean {
  if (app.status === "interviewing" || app.status === "offer") return true;
  if ((app.interview_steps ?? []).some((s) => Boolean(s.scheduled_at) || s.status === "complete" || s.status === "passed")) {
    return true;
  }
  return (app.status_history ?? []).some((e) => e.to_status === "interviewing" || e.to_status === "offer");
}

export function positionsForApps(apps: Application[]): LastAnswerPosition[] {
  return apps.map((a) => ({
    applicationId: a.id,
    title: a.vacancy_title.trim() || "Role not recorded",
    company: a.company_name,
    status: a.status,
    reached: reachedInterview(a),
  }));
}

/** Sent / rejected / open wording that always adds up; interview overlap called out. */
export function describeOutcomeCounts(row: LastAnswerRow): string {
  const positions = row.positions ?? [];
  const afterInterview = positions.filter((p) => p.status === "rejected" && p.reached).length;
  const reachedOpen = positions.filter(
    (p) => p.reached && p.status !== "rejected" && p.status !== "withdrawn",
  ).length;
  const rej =
    row.rejections > 0
      ? afterInterview > 0
        ? `${row.rejections} rejected (${afterInterview} after an interview)`
        : `${row.rejections} rejected`
      : null;
  const open = row.open > 0 ? `${row.open} open` : null;
  const status = [rej, open].filter(Boolean).join(", ");
  let line = status ? `${row.applications} sent: ${status}` : `${row.applications} sent`;
  if (reachedOpen > 0) {
    line += ` · ${reachedOpen} reached an interview (still open)`;
  }
  return line;
}

/**
 * Detects wording that could mean "list positions behind the last answer".
 * Does not decide the route — `meaningCandidates` / `pickMeaning` choose among competing meanings.
 */
export function isPositionsAsk(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  // Follow-up specialist owns "which applications should I follow up on?".
  if (/\bfollow[- ]?up\b/i.test(t)) return false;
  if (/\bwelche[nr]?\s+(stellen|positionen|rollen)\b/i.test(t)) return true;
  if (/\b(positions?|roles?|job titles?)\s+behind\b/i.test(t)) return true;
  if (
    /^(?:(?:and|so|und)\s+)?in\s+(?:which|what|welchen?)\s+(?:job\s+titles?|positions?|roles?|jobs?|stellen|positionen|rollen)\b/i.test(
      t,
    )
  ) {
    return true;
  }
  if (
    /^(?:(?:and|so)\s+)?(?:which|what|show(?:\s+me)?|list)(?:\s+the)?\s+(?:job\s+titles?|positions?|roles?|jobs?|applications?)\b/i.test(
      t,
    )
  ) {
    return true;
  }
  // Chip / explicit list: "Show all positions", "show me all the roles"
  if (
    /^(?:(?:and|so|und)\s+)?(?:please\s+)?(?:show(?:\s+me)?|list)(?:\s+all)?(?:\s+the)?\s+(?:job\s+titles?|positions?|roles?|jobs?|stellen|positionen|rollen)\b/i.test(
      t,
    )
  ) {
    return true;
  }
  return false;
}

function statusLabel(status: string | undefined, reached: boolean | undefined): string {
  if (status === "offer") return "offer";
  if (status === "interviewing") return "interviewing";
  if (status === "rejected") return reached ? "rejected · reached interview" : "rejected";
  if (status === "withdrawn") return "withdrawn";
  return reached ? "open · reached interview" : "open";
}

function sortPositions(positions: LastAnswerPosition[]): LastAnswerPosition[] {
  const rank = (p: LastAnswerPosition) => {
    if (p.reached && p.status !== "rejected") return 0;
    if (p.status === "applied" || p.status === "interviewing" || p.status === "offer") return 1;
    if (p.status === "rejected") return 2;
    return 3;
  };
  return [...positions].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}

function periodSpoken(period: string | null | undefined): string {
  if (period === "last week") return "last week";
  if (period === "last 30 days") return "last 30 days";
  return "all history";
}

export function buildIndustryBreakdown(
  apps: Application[],
  opts: { period?: ReviewPeriod | null; now?: number } = {},
): LastAnswerSnapshot {
  const now = opts.now ?? Date.now();
  const period = opts.period ?? "all history";
  const { inPeriod } = filterApplicationsByPeriod(
    apps.filter((a) => !a.archived),
    period,
    now,
  );
  const byKey = new Map<
    string,
    {
      key: string;
      applications: number;
      rejections: number;
      open: number;
      reachedInterview: number;
      companies: string[];
      applicationIds: string[];
      rejectionIds: string[];
      apps: Application[];
    }
  >();
  for (const a of inPeriod) {
    const key = industryOf(a);
    const row = byKey.get(key) ?? {
      key,
      applications: 0,
      rejections: 0,
      open: 0,
      reachedInterview: 0,
      companies: [],
      applicationIds: [],
      rejectionIds: [],
      apps: [],
    };
    row.applications += 1;
    row.applicationIds.push(a.id);
    row.apps.push(a);
    if (!row.companies.includes(a.company_name)) row.companies.push(a.company_name);
    if (a.status === "rejected") {
      row.rejections += 1;
      row.rejectionIds.push(a.id);
    } else if (a.status !== "withdrawn") {
      row.open += 1;
    }
    if (reachedInterview(a)) row.reachedInterview += 1;
    byKey.set(key, row);
  }

  const rows: LastAnswerRow[] = [...byKey.values()]
    .map((r) => ({
      key: r.key,
      applications: r.applications,
      rejections: r.rejections,
      open: r.open,
      reachedInterview: r.reachedInterview,
      rate: r.applications > 0 ? r.rejections / r.applications : 0,
      reachedRate: r.applications > 0 ? r.reachedInterview / r.applications : 0,
      companies: r.companies,
      applicationIds: r.applicationIds,
      rejectionIds: r.rejectionIds,
      industry: r.key === UNKNOWN ? undefined : r.key,
      positions: positionsForApps(r.apps),
    }))
    .sort((a, b) => b.rejections - a.rejections || b.applications - a.applications || a.key.localeCompare(b.key));

  const totals = rows.reduce(
    (acc, r) => {
      acc.applications += r.applications;
      acc.rejections += r.rejections;
      acc.open += r.open;
      return acc;
    },
    { applications: 0, rejections: 0, open: 0 },
  );

  // Dominant role family across rejected apps (for volume-vs-fit answers).
  const roleCounts = new Map<string, number>();
  for (const a of inPeriod.filter((x) => x.status === "rejected")) {
    const rf = inferRoleFamily(a.vacancy_title).name;
    roleCounts.set(rf, (roleCounts.get(rf) ?? 0) + 1);
  }
  let roleTheme: string | undefined;
  let roleThemeCount = 0;
  for (const [name, n] of roleCounts) {
    if (n > roleThemeCount) {
      roleTheme = name;
      roleThemeCount = n;
    }
  }

  return {
    kind: "rejectionsByIndustry",
    period,
    rows,
    totals: {
      applications: totals.applications,
      rejections: totals.rejections,
      open: totals.open,
      rate: totals.applications > 0 ? totals.rejections / totals.applications : 0,
    },
    ...(roleTheme && roleThemeCount >= 2
      ? { roleTheme, roleThemeCount, roleThemeTotal: inPeriod.filter((a) => a.status === "rejected").length }
      : {}),
    applicationIds: inPeriod.map((a) => a.id),
    rejectionIds: inPeriod.filter((a) => a.status === "rejected").map((a) => a.id),
    at: now,
  };
}

function pct(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function displayIndustry(key: string, row?: LastAnswerRow): string {
  if (key !== UNKNOWN) return key;
  const cos = (row?.companies ?? []).slice(0, 4);
  if (cos.length) return `Industry not known (${row?.applications ?? 0} — ${cos.join(", ")})`;
  return "Industry not known";
}

function lineForRow(row: LastAnswerRow): string {
  const name = displayIndustry(row.key, row);
  const base = `**${name}** — ${row.rejections} rejection${row.rejections === 1 ? "" : "s"} of ${row.applications} application${row.applications === 1 ? "" : "s"} (${pct(row.rate)})`;
  // No evidence pill on a zero count.
  if (row.rejections <= 0) return base;
  const label = evidenceLabelPlain(evidenceLevelFromCount(row.rejections));
  return `${base} · ${label}`;
}

/**
 * Bayesian-smoothed interview rate: (reached + k·p0) / (sent + k).
 * Show real counts in the UI — never this score.
 */
export function weightedOutcomeScore(reached: number, sent: number, baseRate: number, k = 3): number {
  return (reached + k * baseRate) / (sent + k);
}

function appsWord(n: number): string {
  return n === 1 ? "application" : "applications";
}

/** When a short period is thin, mention a clearer all-history industry if it ranks higher. */
function strongerAllHistoryIndustryLine(
  apps: Application[],
  periodTop: LastAnswerRow | undefined,
  _periodBaseRate: number,
  now: number,
): string | null {
  if (!periodTop || periodTop.reachedInterview <= 0) return null;
  const all = rankIndustriesByOutcome(apps, { period: "all history" }, now);
  const allTop = all.snapshot.rows.find((r) => r.key !== UNKNOWN);
  if (!allTop || allTop.reachedInterview <= 0) return null;
  if (allTop.key === periodTop.key) return null;
  if (allTop.reachedInterview <= periodTop.reachedInterview) return null;
  const label = evidenceLabelPlain(evidenceLevelFromCount(allTop.reachedInterview));
  return `All history gives a stronger signal: **${allTop.key}** — ${allTop.reachedInterview} of ${allTop.applications} ${appsWord(allTop.applications)} reached an interview · ${label}.`;
}

/** Rank industries in scope by weighted interview/offer rate (not saved fit score). */
export function rankIndustriesByOutcome(
  apps: Application[],
  scope: Pick<AnswerScope, "period"> & { applicationIds?: string[] },
  now = Date.now(),
): { text: string; snapshot: LastAnswerSnapshot; chips: Array<{ id: string; label: string; value: string }> } {
  const period = (scope.period as ReviewPeriod) || "all history";
  const snap = buildIndustryBreakdown(apps, { period, now });
  // Prefer the answer-scope id set when present so counts match the conversation.
  const idSet = scope.applicationIds?.length ? new Set(scope.applicationIds) : null;
  const rows: LastAnswerRow[] = [];
  for (const r of snap.rows) {
    if (!idSet) {
      rows.push({
        ...r,
        industry: r.key === UNKNOWN ? undefined : r.key,
        rate: r.applications > 0 ? r.rejections / r.applications : 0,
        reachedRate: r.applications > 0 ? r.reachedInterview / r.applications : 0,
        positions: r.positions?.length
          ? r.positions
          : positionsForApps(apps.filter((a) => (r.applicationIds ?? []).includes(a.id))),
      });
      continue;
    }
    const applicationIds = (r.applicationIds ?? []).filter((id) => idSet.has(id));
    if (!applicationIds.length) continue;
    const subset = apps.filter((a) => applicationIds.includes(a.id));
    const rejections = subset.filter((a) => a.status === "rejected").length;
    const open = subset.filter((a) => a.status !== "rejected" && a.status !== "withdrawn").length;
    const reached = subset.filter((a) => reachedInterview(a)).length;
    rows.push({
      key: r.key,
      applications: applicationIds.length,
      rejections,
      open,
      reachedInterview: reached,
      rate: applicationIds.length ? rejections / applicationIds.length : 0,
      reachedRate: applicationIds.length ? reached / applicationIds.length : 0,
      applicationIds,
      rejectionIds: subset.filter((a) => a.status === "rejected").map((a) => a.id),
      companies: [...new Set(subset.map((a) => a.company_name))],
      industry: r.key === UNKNOWN ? undefined : r.key,
      positions: positionsForApps(subset),
    });
  }

  const known = rows.filter((r) => r.key !== UNKNOWN);
  const unknown = rows.filter((r) => r.key === UNKNOWN);
  const reachedAll = rows.reduce((n, r) => n + r.reachedInterview, 0);
  const sentAll = rows.reduce((n, r) => n + r.applications, 0);
  const baseRate = sentAll > 0 ? reachedAll / sentAll : 0;
  known.sort(
    (a, b) =>
      weightedOutcomeScore(b.reachedInterview, b.applications, baseRate) -
        weightedOutcomeScore(a.reachedInterview, a.applications, baseRate) ||
      b.reachedInterview - a.reachedInterview ||
      a.key.localeCompare(b.key),
  );
  const ranked: LastAnswerRow[] = [...known, ...unknown];
  const totals = ranked.reduce(
    (acc, r) => {
      acc.applications += r.applications;
      acc.rejections += r.rejections;
      acc.open += r.open;
      return acc;
    },
    { applications: 0, rejections: 0, open: 0 },
  );

  const snapshot: LastAnswerSnapshot = {
    kind: "industryFocus",
    period,
    rows: ranked,
    totals: {
      ...totals,
      rate: totals.applications > 0 ? totals.rejections / totals.applications : 0,
    },
    applicationIds: ranked.flatMap((r) => r.applicationIds ?? []),
    rejectionIds: ranked.flatMap((r) => r.rejectionIds ?? []),
    at: now,
  };

  const top = known[0];
  const thinPeriod = period !== "all history" && !!top && top.reachedInterview > 0 && top.reachedInterview <= 1;
  const periodLabel = scopePeriodLabel({ period } as AnswerScope);
  let lead: string;
  if (!top || totals.applications === 0) {
    lead = "I can’t pick an industry from this period yet — there aren’t enough applications with a known industry.";
  } else if (top.reachedInterview === 0) {
    lead = `No industry in this period has reached an interview or offer yet (${totals.applications} ${appsWord(totals.applications)} sent).`;
  } else if (thinPeriod) {
    const label = evidenceLabelPlain(evidenceLevelFromCount(top.reachedInterview));
    lead = `Best lead from the ${periodLabel.toLowerCase()}: **${top.key}** — ${top.reachedInterview} of ${top.applications} ${appsWord(top.applications)} reached an interview · ${label}. That's a lead to test, not proof.`;
  } else {
    const label = evidenceLabelPlain(evidenceLevelFromCount(top.reachedInterview));
    lead = `**${top.key}** is where you reach interviews most: ${top.reachedInterview} of ${top.applications} ${appsWord(top.applications)} · ${label}.`;
  }

  const strongerLine =
    period !== "all history" ? strongerAllHistoryIndustryLine(apps, top, baseRate, now) : null;

  const list = ranked.map((r) => {
    const name = displayIndustry(r.key, r);
    const thin = r.applications < 3 ? " (too few to compare)" : "";
    const pill =
      r.reachedInterview > 0
        ? ` · ${evidenceLabelPlain(evidenceLevelFromCount(r.reachedInterview))}`
        : "";
    return `- **${name}** — ${describeOutcomeCounts(r)}${pill}${thin}`;
  });

  const caveat =
    top && top.reachedInterview === 0
      ? "Rejection counts alone don't rule an industry out."
      : thinPeriod
        ? "Rejection counts alone don't rule an industry out."
        : "These are outcomes so far, not a prediction.";

  const win = periodWindow(period, now);
  const scopeLine =
    period === "all history"
      ? `All history · ${totals.applications} applications`
      : `${periodLabel} · ${totals.applications} applications · ${win.sentLabel} · by the date you applied`;

  const text = [lead, strongerLine, list.length ? list.join("\n") : "", caveat, scopeLine]
    .filter(Boolean)
    .join("\n\n");

  const topKnown = known[0]?.key;
  const chips: Array<{ id: string; label: string; value: string }> = [];
  if (period !== "all history") {
    chips.push({
      id: "industry-all-history",
      label: "Compare all history",
      value: "Which industry should I focus on across all history?",
    });
  }
  if (topKnown && topKnown !== UNKNOWN) {
    chips.push({
      id: "show-industry",
      label: `Show ${topKnown} applications`,
      value: `Show ${topKnown} applications`,
    });
  }
  return { text, snapshot, chips };
}

/** List positions behind the last industry / ranking / combinations answer. */
export function formatPositionsAnswer(
  text: string,
  focus: ConversationFocus,
  apps: Application[],
  now = Date.now(),
): {
  text: string;
  chips: Array<{ id: string; label: string; value: string }>;
  snapshot: LastAnswerSnapshot;
} {
  const period = (focus.lastScope?.period as ReviewPeriod) || (parsePeriod(focus.lastAnswer?.period ?? "") ?? "all history");
  let rows = focus.lastAnswer?.rows?.length
    ? focus.lastAnswer.rows.map((r) => ({
        ...r,
        positions:
          r.positions?.length
            ? r.positions
            : positionsForApps(apps.filter((a) => (r.applicationIds ?? []).includes(a.id))),
        rate: r.applications > 0 ? r.rejections / r.applications : 0,
        reachedRate: r.applications > 0 ? r.reachedInterview / r.applications : r.reachedRate,
      }))
    : buildIndustryBreakdown(apps, { period, now }).rows;

  if (focus.lastScope?.applicationIds?.length && (!focus.lastAnswer?.rows?.length || focus.lastAnswer.kind === "rejectionReview")) {
    rows = rankIndustriesByOutcome(apps, focus.lastScope, now).snapshot.rows;
  }

  const named = findRowKey(text, rows);
  const selected = named ? rows.filter((r) => r.key === named) : rows.filter((r) => (r.positions?.length ?? 0) > 0 || r.applications > 0);
  const useRows = selected.length ? selected : rows;

  const lines: string[] = [];
  let anyReached = false;
  for (const row of useRows) {
    const industry = row.key === UNKNOWN ? "Industry not known" : row.key;
    const positions = sortPositions(row.positions ?? []);
    anyReached = anyReached || positions.some((p) => p.reached);
    const reachedN = positions.filter((p) => p.reached).length;
    const lead =
      reachedN > 0
        ? `**${industry}** (${periodSpoken(period)}, ${row.applications} application${row.applications === 1 ? "" : "s"}): ${reachedN} reached an interview.`
        : `**${industry}** (${periodSpoken(period)}, ${row.applications} application${row.applications === 1 ? "" : "s"}):`;
    lines.push(lead);
    if (!positions.length) {
      lines.push("No positions recorded in this group.");
      continue;
    }
    const shown = positions.slice(0, 8);
    for (const p of shown) {
      const mark = p.reached && p.status !== "rejected" ? " · reached interview" : "";
      lines.push(`- **${p.title}** — ${p.company} · ${statusLabel(p.status, p.reached).replace(/ · reached interview$/, "")}${mark}`);
    }
    if (positions.length > 8) lines.push(`- + ${positions.length - 8} more`);
    if (reachedN > 0) {
      lines.push(`${evidenceLabelPlain(evidenceLevelFromCount(reachedN))} · ${reachedN} of ${row.applications} reached interview/offer`);
    }
    lines.push("");
  }

  if (!anyReached) {
    lines.unshift("None of these reached an interview or offer yet.");
  }

  const win = periodWindow(period, now);
  const totalApps = useRows.reduce((s, r) => s + r.applications, 0);
  const scopeLine =
    period === "all history"
      ? `All history · ${totalApps} applications · by the date you applied`
      : `${scopePeriodLabel({ period } as AnswerScope)} · ${win.sentLabel} · by the date you applied`;

  const snapshot: LastAnswerSnapshot = {
    kind: focus.lastAnswer?.kind === "searchTargets" ? "searchTargets" : "industryFocus",
    period,
    rows: useRows,
    totals: {
      applications: totalApps,
      rejections: useRows.reduce((s, r) => s + r.rejections, 0),
      open: useRows.reduce((s, r) => s + r.open, 0),
      rate: totalApps ? useRows.reduce((s, r) => s + r.rejections, 0) / totalApps : 0,
    },
    applicationIds: useRows.flatMap((r) => r.applicationIds ?? []),
    rejectionIds: useRows.flatMap((r) => r.rejectionIds ?? []),
    at: now,
  };

  const topPos = sortPositions(useRows.flatMap((r) => r.positions ?? [])).find((p) => p.reached && p.status !== "rejected")
    ?? sortPositions(useRows.flatMap((r) => r.positions ?? []))[0];
  const chips: Array<{ id: string; label: string; value: string }> = [];
  if (period !== "all history") {
    chips.push({
      id: "positions-all-history",
      label: "Compare all history",
      value: named ? `Which positions in ${named === UNKNOWN ? "Industry not known" : named} across all history?` : "Which positions across all history?",
    });
  }
  if (topPos) {
    chips.push({
      id: "learn-top-pos",
      label: `What should I learn for ${topPos.title}?`.slice(0, 48),
      value: `What should I learn for ${topPos.title} at ${topPos.company}?`,
    });
  }
  const showKey = useRows.length === 1 ? useRows[0]!.key : named;
  if (showKey && showKey !== UNKNOWN) {
    chips.push({
      id: "show-industry-apps",
      label: `Show ${showKey} applications`,
      value: `Show ${showKey} applications`,
    });
  }

  return {
    text: [...lines, scopeLine].filter(Boolean).join("\n").replace(/\n{3,}/g, "\n\n"),
    chips,
    snapshot,
  };
}

export const INDUSTRY_BREAKDOWN_CHIPS = [
  { id: "field-or-volume", label: "Is it the field or just volume?", value: "Is it the field or just volume?" },
  { id: "show-software", label: "Show Software applications", value: "Show Software applications" },
  { id: "what-improve", label: "What should I improve?", value: "What should I improve based on my rejections?" },
] as const;

/** Chat text for the industry breakdown answer. */
export function formatIndustryBreakdown(snapshot: LastAnswerSnapshot): string {
  if (!snapshot.rows.length) {
    return "I don’t see applications with industry signals yet. Add applications (company + role), then ask again.";
  }
  const t = snapshot.totals;
  const lines = [
    `Here’s where your applications land by industry (by the date you applied):`,
    "",
    `Overall: ${t.rejections} of ${t.applications} applications rejected, ${pct(t.rate)}.`,
    "",
  ];
  for (const row of snapshot.rows) {
    if (row.rejections <= 0 && row.applications <= 0) continue;
    lines.push(lineForRow(row));
  }
  if (snapshot.rows.some((r) => r.key === UNKNOWN)) {
    lines.push(
      "",
      "I guess the industry from the company name and job description. Add the industry on the application to fix this.",
    );
  }
  return lines.join("\n");
}

function isGerman(text: string): boolean {
  return /\b(heißt|bedeutet|oder|habe ich|mich|beworben|passt|einfach|am meisten|bei)\b/i.test(text);
}

function findRowKey(text: string, rows: LastAnswerRow[]): string | null {
  const t = text.toLowerCase();
  if (/\bunknown industry\b|\bindustry not known\b|\bnot known\b|\bunbekannt\b/i.test(t)) {
    const u = rows.find((r) => r.key === UNKNOWN);
    return u ? UNKNOWN : null;
  }
  for (const row of rows) {
    if (row.key === UNKNOWN) continue;
    const key = row.key.toLowerCase();
    const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "iu");
    if (re.test(text)) return row.key;
  }
  return null;
}

export function isExplainLastQuestion(
  text: string,
  focus: ConversationFocus | null | undefined,
  hints: { companies?: string[] } = {},
): boolean {
  if (!focus?.lastAnswer || !isAnswerScopeFresh(focus.turnsSinceFocus)) return false;
  const raw = text.trim();
  if (!raw) return false;
  // Strict create commands are never explain-last.
  if (isStrictCreateApplicationCommand(raw)) return false;
  // Learning and industry-focus asks must never fire just because the text ends in "?".
  if (isLearningAsk(raw)) return false;
  if (isPositionsAsk(raw)) return false;

  const masked = maskCompanyMentions(raw, hints.companies);
  const normWs = (s: string) => s.replace(/\s+/g, " ").trim();
  const namesCompany = normWs(masked) !== normWs(raw);

  const t = raw.toLowerCase();
  const questiony =
    /\?$/.test(raw) ||
    /\b(so|do you think|does that mean|is it|is that|or (did|have) i|why|what about|and|or|heißt das|bedeutet das|also|oder|liegt es an)\b/i.test(
      t,
    ) ||
    /\b(field or just volume|just (applied|volume)|applied there the most|applied mostly|passt nicht)\b/i.test(t);

  const mentionsKey = Boolean(findRowKey(masked, focus.lastAnswer.rows));
  const pronounBack =
    /\b(that|there|it|those|das|da|dort|breakdown|you just showed|industry breakdown)\b/i.test(t);

  const kind = focus.lastAnswer.kind;
  const rowAnswer = kind === "rejectionsByIndustry" || kind === "industryFocus";

  // Elliptical filter only (not a question about fit): leave for the filter rule.
  // After a rejection review, "and FinTech?" / "only Software" re-filters the report.
  // After an industry breakdown or focus ranking, those phrases explain the named row instead.
  // Never treat "and which positions?" as an industry filter.
  const ellipticalFilterOnly =
    /^(?:and|only|what about|how about|und)(?:\s+(?:for|about|bei))?\s+[\w &.+-]{2,40}\??$/i.test(raw.trim()) &&
    !/\b(better|worse|good|bad|fit|volume|field|most|mostly|think|mean|why|compare|few|passt|positions?|roles?|stellen|job titles?)\b/i.test(t);

  if (ellipticalFilterOnly && !rowAnswer) return false;
  // Bare industry filter after a breakdown/ranking still explains that row (mentionsKey).
  if (ellipticalFilterOnly && rowAnswer && mentionsKey) {
    return true;
  }
  if (ellipticalFilterOnly) return false;
  // A company name alone must not explain an industry row ("status of Wattwagen Mobility?").
  if (namesCompany && !mentionsKey && !pronounBack) return false;
  // A bare "?" / and/or/so is not enough — need a row key, pronoun, or analytic cue.
  const ANALYTIC_CUE =
    /\b(field or just volume|just (?:applied|volume)|applied there the most|applied mostly|volume|the field|mostly|the most|applied there|am meisten|einfach|oder habe ich|better|worse|compare|vs|do you think|does that mean|mean that|the problem|liegt es an|heißt das|bedeutet das|passt nicht|too (?:few|early)|enough data|small sample|a pattern|just luck|coincidence|bad (?:field|industry)|good (?:field|industry)|worth it)\b/i;
  const LEAD_IN_QUESTION =
    /^(?:(?:and|so|but|also|und)\s+)?(?:why|is it|is that|was it|was that|does that|do you think|really|how come|what about|how about|and what about|so what|warum|wieso)\b/i;
  if (!mentionsKey && !pronounBack && !ANALYTIC_CUE.test(t) && !LEAD_IN_QUESTION.test(raw.trim())) return false;
  return questiony || mentionsKey || pronounBack;
}

/** Imperative / first-person create — shared with the UI parser. */
export function isStrictCreateApplicationCommand(text: string): boolean {
  const raw = text.trim();
  if (!raw) return false;
  const t = raw.toLowerCase();
  if (/\?/.test(raw)) return false;
  if (
    /\b(did|do|have) i\b/.test(t) ||
    /\bor i just applied\b/.test(t) ||
    /\bthe most\b|\bmostly\b|\beverything i applied\b|\bwhere i applied\b|\bapplied there\b|\bapplied the most\b|\bapplied mostly\b/.test(
      t,
    )
  ) {
    return false;
  }
  if (/\b(please )?(add|create|track|log|save)\b.{0,40}\b(application|job)\b/i.test(raw)) return true;
  // First-person with a target after to/at/for/with/here/in/bei/als (optional short preface).
  if (
    /\b(i|ich)( have|'ve)?( just)? (applied|beworben)\s+(to|at|for|with|here|in|bei|als)\s+\S+/i.test(raw)
  ) {
    return true;
  }
  return false;
}

export type ExplainLastArgs = {
  kind?: string;
  key?: string | null;
  compare?: boolean;
  lang?: "en" | "de";
};

export function explainLastAnswer(
  text: string,
  snapshot: LastAnswerSnapshot,
  args: ExplainLastArgs = {},
): { text: string; selectedIndustry?: string; choices?: Array<{ label: string; value: string }> } {
  const de = args.lang === "de" || isGerman(text);
  const key = args.key ?? findRowKey(text, snapshot.rows);
  const t = text.toLowerCase();
  const selected = snapshot.rows.find(r => r.key === key);
  if (key && !selected) return { text: de ? `Keine Bewerbungen in **${key}** in diesem Zeitraum.` : `No applications in **${key}** in this period.` };
  if (selected && /\bshow\b.{0,40}\bapplications?\b/i.test(t)) {
    const industry = selected.key === UNKNOWN ? "Industry not known" : selected.key;
    const positions = sortPositions(selected.positions ?? []);
    const lines = positions.length
      ? positions.slice(0, 12).map((p) => `- **${p.title}** — ${p.company}`)
      : (selected.companies ?? []).slice(0, 12).map((c) => `- ${c}`);
    return {
      text: `Applications in **${industry}** (${selected.applications}):\n\n${lines.join("\n") || "(no company names stored)"}`,
      selectedIndustry: selected.key,
      choices: [INDUSTRY_BREAKDOWN_CHIPS[2]],
    };
  }

  // "why is unknown industry there?"
  if (
    key === UNKNOWN ||
    /\bunknown industry\b|\bwhy is (the )?unknown\b|\bindustry not known\b|\bwarum .{0,20}unbekannt\b/i.test(t)
  ) {
    const row = snapshot.rows.find((r) => r.key === UNKNOWN);
    const cos = row?.companies ?? [];
    const list = cos.length ? cos.join(", ") : "those companies";
    const body = de
      ? `Bei **Industry not known** rate ich die Branche aus Firmenname und Stellenbeschreibung. Aktuell: ${list}. Trage die Branche auf der Bewerbung ein, dann verschwindet diese Gruppe.`
      : `**Industry not known** means I guessed from the company name and job description. Right now that covers ${list}. Add the industry on the application to fix this.`;
    const choices = cos.slice(0, 2).map((c) => ({ label: `Open ${c}`, value: `Show me ${c}` }));
    return { text: body, choices };
  }

  // Volume / applications ranking
  if (/\b(apply|applied) mostly\b|\bmostly to\b|\bthe most\b|\bam meisten\b/i.test(t) && !/\bbad|not good|passt nicht|field or\b/i.test(t)) {
    const byApps = [...snapshot.rows].sort((a, b) => b.applications - a.applications);
    const lines = byApps.slice(0, 6).map((r) => `- **${r.key === UNKNOWN ? "Industry not known" : r.key}**: ${r.applications} application${r.applications === 1 ? "" : "s"}`);
    const top = byApps[0];
    const head = de
      ? top
        ? `Du hast dich am häufigsten bei **${top.key === UNKNOWN ? "Industry not known" : top.key}** beworben (${top.applications} von ${snapshot.totals.applications}).`
        : "Ich habe noch keine Branchen-Zahlen."
      : top
        ? `You applied most to **${top.key === UNKNOWN ? "Industry not known" : top.key}** (${top.applications} of ${snapshot.totals.applications} applications).`
        : "I don’t have industry application counts yet.";
    return { text: [head, "", ...lines].join("\n") };
  }

  // Field vs volume
  if (
    /\bfield or just volume\b|\bjust (applied|volume)\b|\bnot good (field|for me)\b|\bbad (field|for me)\b|\bpasst nicht\b|\bvolume\b.*\bfield\b|\bfield\b.*\bvolume\b|\bdo you think .{0,40}software\b|\bsoftware is not\b/i.test(
      t,
    ) ||
    (/\bor i just applied\b|\boder habe ich\b/i.test(t) && key)
  ) {
    const focusKey = key ?? [...snapshot.rows].sort((a, b) => b.applications - a.applications)[0]?.key;
    const row = snapshot.rows.find((r) => r.key === focusKey);
    if (!row) {
      return { text: de ? "Dazu fehlen mir noch Branchen-Zahlen." : "I don’t have industry numbers for that yet." };
    }
    if (row.applications < 3) {
      const msg = de
        ? `**${row.key}** hat nur ${row.applications} Bewerbung(en) — zu wenig für einen Vergleich.`
        : `**${row.key}** has only ${row.applications} application${row.applications === 1 ? "" : "s"} — too few to compare.`;
      return { text: msg };
    }
    const overall = snapshot.totals.rate;
    const vs =
      row.rate <= overall + 0.02
        ? de
          ? `Die Absagequote (${pct(row.rate)}) liegt nicht über deiner Gesamtquote (${pct(overall)}). Die ${row.rejections} Absagen spiegeln vor allem das Volumen (${row.applications} von ${snapshot.totals.applications} Bewerbungen), nicht eine schlechtere Passung der Branche.`
          : `Its rejection rate, ${pct(row.rate)}, is ${row.rate < overall - 0.02 ? "below" : "about even with"} your overall ${pct(overall)}. So the ${row.rejections} rejections mostly reflect volume (${row.applications} of ${snapshot.totals.applications} applications), not a worse industry fit.`
        : de
          ? `Die Absagequote (${pct(row.rate)}) liegt über deiner Gesamtquote (${pct(overall)}). Das kann an der Branche liegen — oder an Rolle und Skills. Mit den Zahlen allein kann ich nicht sagen, dass die Branche „nicht zu dir passt“.`
          : `Its rejection rate, ${pct(row.rate)}, is above your overall ${pct(overall)}. That can mean a tougher industry — or the role and skill mix. I won’t claim the field “isn’t good for you” from counts alone.`;
    const roleBit =
      snapshot.roleTheme && snapshot.roleThemeCount && snapshot.roleThemeTotal
        ? de
          ? ` Die meisten Absagen waren **${snapshot.roleTheme}**-Rollen (${snapshot.roleThemeCount} von ${snapshot.roleThemeTotal}).`
          : ` Most of these were **${snapshot.roleTheme}** roles (${snapshot.roleThemeCount} of ${snapshot.roleThemeTotal} rejections).`
        : "";
    const head = de
      ? `Du hast dich bei **${row.key}** am meisten beworben (${row.applications} von ${snapshot.totals.applications}).`
      : `You applied to **${row.key}** most (${row.applications} of ${snapshot.totals.applications}).`;
    return {
      text: `${head} ${vs}${roleBit}`,
      choices: [{ label: `Show ${row.key} applications`, value: `Show ${row.key} applications` }],
    };
  }

  // Drill-down / comparison for one industry
  if (key) {
    const row = snapshot.rows.find((r) => r.key === key)!;
    const top = snapshot.rows[0];
    if (row.applications < 3 && /\bbetter|worse|compare|focus|few\b/i.test(t)) {
      return {
        text: de
          ? `**${row.key}** — ${lineForRow(row).replace(/\*\*/g, "")}. Zu wenig Bewerbungen für einen starken Vergleich.`
          : `${lineForRow(row)}\n\nToo few applications to compare confidently.`,
        choices: [{ label: `Show ${row.key} applications`, value: `Show ${row.key} applications` }],
      };
    }
    const compare =
      top && top.key !== row.key
        ? de
          ? `\n\nZum Vergleich: **${top.key}** hat ${top.rejections} von ${top.applications} (${pct(top.rate)}); Gesamtquote ${pct(snapshot.totals.rate)}.`
          : `\n\nFor comparison: **${top.key}** is ${top.rejections} of ${top.applications} (${pct(top.rate)}); overall ${pct(snapshot.totals.rate)}.`
        : de
          ? `\n\nGesamtquote: ${pct(snapshot.totals.rate)}.`
          : `\n\nOverall rejection rate: ${pct(snapshot.totals.rate)}.`;
    return {
      text: `${lineForRow(row)}${compare}`,
      choices: [{ label: `Show ${row.key} applications`, value: `Show ${row.key} applications` }],
    };
  }

  // Generic “explain the breakdown” / “I mean the industry breakdown…”
  if (/\bbreakdown\b|\byou just showed\b|\bexplain\b|\bnochmal\b|\bnoch einmal\b/i.test(t) || pronounBackRef(t)) {
    return {
      text: formatIndustryBreakdown(snapshot),
      choices: INDUSTRY_BREAKDOWN_CHIPS.map((c) => ({ label: c.label, value: c.value })),
    };
  }

  // Fallback: restate overall + top rows
  return {
    text: formatIndustryBreakdown(snapshot),
    choices: INDUSTRY_BREAKDOWN_CHIPS.map((c) => ({ label: c.label, value: c.value })),
  };
}

function pronounBackRef(t: string): boolean {
  return /\b(that|there|it|those|das|da|dort)\b/.test(t);
}

export function parsePeriodForBreakdown(text: string): ReviewPeriod | null {
  return parsePeriod(text);
}
