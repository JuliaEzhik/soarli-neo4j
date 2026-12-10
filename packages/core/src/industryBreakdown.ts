/**
 * Local industry breakdown + answers about the last analytic reply.
 * Counts from tracker applications (sent date); never invents industries.
 */
import type { Application } from "./tracker.ts";
import { inferIndustry, inferRoleFamily } from "./graph/taxonomy.ts";
import type { InsightLevel } from "./graph/types.ts";
import type { ConversationFocus, LastAnswerRow, LastAnswerSnapshot } from "./nl/context.ts";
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
    };
    row.applications += 1;
    row.applicationIds.push(a.id);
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
      companies: r.companies,
      applicationIds: r.applicationIds,
      rejectionIds: r.rejectionIds,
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

/** Rank industries in scope by interview/offer rate (not saved fit score). */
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
      rows.push(r);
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
      applicationIds,
      rejectionIds: subset.filter((a) => a.status === "rejected").map((a) => a.id),
      companies: [...new Set(subset.map((a) => a.company_name))],
    });
  }

  const known = rows.filter((r) => r.key !== UNKNOWN);
  const unknown = rows.filter((r) => r.key === UNKNOWN);
  known.sort(
    (a, b) =>
      b.reachedInterview / Math.max(1, b.applications) - a.reachedInterview / Math.max(1, a.applications) ||
      b.reachedInterview - a.reachedInterview ||
      a.key.localeCompare(b.key),
  );
  const ranked: LastAnswerRow[] = [...known, ...unknown].map((r) => ({
    ...r,
    industry: r.key === UNKNOWN ? undefined : r.key,
    rate: r.applications > 0 ? r.reachedInterview / r.applications : 0,
  }));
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
  const thinPeriod = period !== "all history" && (!top || top.reachedInterview <= 1);
  let lead: string;
  if (!top || totals.applications === 0) {
    lead = "I can’t pick an industry from this period yet — there aren’t enough applications with a known industry.";
  } else if (thinPeriod) {
    lead = `Too early to pick an industry from the ${scopePeriodLabel({ period } as AnswerScope).toLowerCase()}: only **${top.key}** reached an interview (${top.reachedInterview} of ${top.applications} sent).`;
  } else if (top.reachedInterview === 0) {
    lead = `No industry in this period has reached an interview or offer yet (${totals.applications} applications sent).`;
  } else {
    const label = evidenceLabelPlain(evidenceLevelFromCount(top.reachedInterview));
    lead = `**${top.key}** is where you reach interviews most: ${top.reachedInterview} of ${top.applications} applications · ${label}.`;
  }

  const list = ranked.map((r) => {
    const name = displayIndustry(r.key, r);
    const reached = `${r.reachedInterview} of ${r.applications} reached interview/offer`;
    const rej = r.rejections ? `${r.rejections} rejected` : null;
    const open = r.open ? `${r.open === r.applications && !r.rejections && !r.reachedInterview ? "still open" : `${r.open} open`}` : null;
    const thin = r.applications < 3 ? " (too few to compare)" : "";
    const bits = [reached, rej, open].filter(Boolean).join(", ");
    const pill =
      r.reachedInterview > 0
        ? ` · ${evidenceLabelPlain(evidenceLevelFromCount(r.reachedInterview))}`
        : "";
    return `- **${name}** — ${bits}${pill}${thin}`;
  });

  const caveat = thinPeriod
    ? "Rejection counts alone don't rule an industry out."
    : "These are outcomes so far, not a prediction.";

  const win = periodWindow(period, now);
  const scopeLine =
    period === "all history"
      ? `All history · ${totals.applications} applications`
      : `${scopePeriodLabel({ period } as AnswerScope)} · ${totals.applications} applications · ${win.sentLabel} · by the date you applied`;

  const text = [lead, list.length ? list.join("\n") : "", caveat, scopeLine].filter(Boolean).join("\n\n");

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
    if (t.includes(row.key.toLowerCase())) return row.key;
  }
  return null;
}

export function isExplainLastQuestion(text: string, focus: ConversationFocus | null | undefined): boolean {
  if (!focus?.lastAnswer || !isAnswerScopeFresh(focus.turnsSinceFocus)) return false;
  const raw = text.trim();
  if (!raw) return false;
  // Strict create commands are never explain-last.
  if (isStrictCreateApplicationCommand(raw)) return false;
  // Learning and industry-focus asks must never fire just because the text ends in "?".
  if (isLearningAsk(raw)) return false;

  const t = raw.toLowerCase();
  const questiony =
    /\?$/.test(raw) ||
    /\b(so|do you think|does that mean|is it|is that|or (did|have) i|why|what about|and|or|heißt das|bedeutet das|also|oder|liegt es an)\b/i.test(
      t,
    ) ||
    /\b(field or just volume|just (applied|volume)|applied there the most|applied mostly|passt nicht)\b/i.test(t);

  const mentionsKey = Boolean(findRowKey(raw, focus.lastAnswer.rows));
  const pronounBack =
    /\b(that|there|it|those|das|da|dort|breakdown|you just showed|industry breakdown)\b/i.test(t);

  // Elliptical filter only (not a question about fit): leave for the filter rule.
  // After a rejection review, "and FinTech?" / "only Software" re-filters the report.
  // After an industry breakdown, those phrases explain the named row instead.
  const ellipticalFilterOnly =
    /^(?:and|only|what about|how about|und)(?:\s+(?:for|about|bei))?\s+[\w &.+-]{2,40}\??$/i.test(raw.trim()) &&
    !/\b(better|worse|good|bad|fit|volume|field|most|mostly|think|mean|why|compare|few|passt)\b/i.test(t);

  if (ellipticalFilterOnly && focus.lastAnswer.kind !== "rejectionsByIndustry") return false;
  // Bare industry filter after a breakdown still explains that row (mentionsKey).
  if (ellipticalFilterOnly && focus.lastAnswer.kind === "rejectionsByIndustry" && mentionsKey) {
    return true;
  }
  if (ellipticalFilterOnly) return false;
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
    const names = (selected.companies ?? []).slice(0, 12);
    const industry = selected.key === UNKNOWN ? "Industry not known" : selected.key;
    return {
      text: `Applications in **${industry}** (${selected.applications}):\n\n${names.map(c => `- ${c}`).join("\n") || "(no company names stored)"}`,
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
