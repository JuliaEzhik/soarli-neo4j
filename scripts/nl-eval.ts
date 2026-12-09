/**
 * npm run nl:eval — run paraphrase corpus + write packages/core/src/nl/eval/paraphraseEval.report.md
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { routeByRules } from "../packages/core/src/agents/router.ts";
import {
  inferCorpusTags,
  NL_AMBIGUOUS,
  NL_COMPANIES,
  NL_CORPUS,
  NL_FOLLOWUPS,
} from "../packages/core/src/nl/corpus.ts";
import { corpusMatches, routeWithNano } from "../packages/core/src/nl/eval/routeEval.ts";
import { emptyFocus, type ConversationFocus } from "../packages/core/src/nl/context.ts";
import { buildClarification, focusAfterClarifyAsk } from "../packages/core/src/nl/clarify.ts";
import { resolveFollowUp } from "../packages/core/src/nl/resolveFollowUp.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(root, "packages/core/src/nl/eval/paraphraseEval.report.md");
const companies = NL_COMPANIES;

function groupKey(c: (typeof NL_CORPUS)[0]): string {
  return c.agent === "graph" ? `graph/${c.graphKind}` : c.agent;
}

const byGroup: Record<string, { hits: number; n: number }> = {};
const byTag: Record<string, { hits: number; n: number }> = {};
const misses: string[] = [];
let hits = 0;

for (const c of NL_CORPUS) {
  const g = groupKey(c);
  byGroup[g] ??= { hits: 0, n: 0 };
  byGroup[g].n++;
  const tags = inferCorpusTags(c.phrase);
  for (const t of tags) {
    byTag[t] ??= { hits: 0, n: 0 };
    byTag[t].n++;
  }
  const d = routeByRules(c.phrase, { companies });
  if (corpusMatches(c, d)) {
    hits++;
    byGroup[g].hits++;
    for (const t of tags) byTag[t].hits++;
  } else {
    const want = c.agent === "graph" ? `graph/${c.graphKind}` : `${c.agent}${c.intent ? `:${c.intent}` : ""}`;
    misses.push(`- ${want} ← ${d.agent}/${d.intent}${d.args.graphKind ? `@${d.args.graphKind}` : ""} · ${c.phrase}`);
  }
}

let nanoHits = 0;
for (const c of NL_CORPUS) {
  const { decision } = await routeWithNano(c.phrase, {
    companies,
    oracle: c,
    nano: async () => ({ data: { intent: "none", confidence: 0.9, company: "" }, where: "LOCAL" }),
  });
  if (corpusMatches(c, decision)) nanoHits++;
}

function seedFocus(partial: Partial<ConversationFocus>): ConversationFocus {
  return { ...emptyFocus(), lastTurnAt: Date.now(), turnsSinceFocus: 1, ...partial };
}

let fuHits = 0;
for (const c of NL_FOLLOWUPS) {
  const focus = seedFocus({
    lastAgent: c.prevAgent as ConversationFocus["lastAgent"],
    lastIntent: c.prevIntent,
    lastCompany:
      c.name === "their interview process"
        ? "N26"
        : c.name === "miro stages"
          ? "Miro"
          : "Siemens",
    lastGraphKind:
      c.name === "their interview process" || c.name === "miro stages"
        ? "everythingForCompany"
        : c.prevAgent === "manager"
          ? "whatWentWrong"
          : null,
    lastPeriod: c.prevAgent === "manager" ? "all history" : null,
    lastDraftRef: c.prevAgent === "writer" || c.prevAgent === "optimizer" ? "draft1" : null,
    lastLearningPlanId: c.prevAgent === "learningCoach" ? "plan1" : null,
    lastListItems: [
      { label: "A at SAP", ref: "a1", company: "SAP" },
      { label: "B at Zalando", ref: "a2", company: "Zalando" },
    ],
    lastOffer:
      c.name === "yes do it"
        ? { label: "Draft a nudge", value: "Draft a nudge", to: "writer", intent: "follow_up_email", args: { company: "Siemens" } }
        : c.name === "yep send version"
          ? { label: "Use this version", value: "Use this version", to: "writer", intent: "cover_letter", args: { company: "Siemens" } }
          : null,
  });
  const r = resolveFollowUp(c.phrase, focus, { companies });
  if (
    r &&
    (!c.expectAgent || r.decision.agent === c.expectAgent) &&
    (!c.expectIntent || r.decision.intent === c.expectIntent) &&
    (!c.expectNote || r.note.includes(c.expectNote) || JSON.stringify(r.decision.args).includes(c.expectNote))
  ) {
    fuHits++;
  }
}

let ambHits = 0;
const data = {
  companies,
  applications: [
    { company_name: "Siemens", vacancy_title: "Data Analyst", status: "applied" },
    { company_name: "SAP", vacancy_title: "PM", status: "rejected" },
  ],
  topJob: { company: "Zalando", title: "Analytics Engineer" },
  hasDraft: true,
  rejectedCount: 2,
};
for (const phrase of NL_AMBIGUOUS) {
  const decision = routeByRules(phrase, { companies });
  if (phrase === "help" && decision.reason === "help") {
    ambHits++;
    continue;
  }
  if (decision.intent === "daily_plan" && decision.confidence >= 0.7) {
    ambHits++;
    continue;
  }
  const clar = buildClarification(phrase, emptyFocus(), data, decision);
  if (clar?.kind === "ask" && clar.chips.length >= 2 && clar.chips.length <= 3) {
    const again = buildClarification(phrase, focusAfterClarifyAsk(emptyFocus(), clar), data, decision);
    if (again?.kind === "assume") ambHits++;
  }
}

const rate = (hits / NL_CORPUS.length) * 100;
const nanoRate = (nanoHits / NL_CORPUS.length) * 100;
const lines = [
  `# Soarli paraphrase eval report`,
  ``,
  `Generated: ${new Date().toISOString()}`,
  ``,
  `## Summary`,
  ``,
  `| Metric | Result | Target |`,
  `|---|---|---|`,
  `| Corpus (rules) | **${hits}/${NL_CORPUS.length} (${rate.toFixed(1)}%)** | ≥85% (Phase 4+5) |`,
  `| Corpus (oracle Nano) | **${nanoHits}/${NL_CORPUS.length} (${nanoRate.toFixed(1)}%)** | ≥85% |`,
  `| Follow-ups | **${fuHits}/${NL_FOLLOWUPS.length}** | ≥10/13 |`,
  `| Ambiguous | **${ambHits}/${NL_AMBIGUOUS.length}** | 10/10 |`,
  ``,
  `## Per agent / graph`,
  ``,
  `| Group | Hits | N | Rate |`,
  `|---|---:|---:|---:|`,
  ...Object.entries(byGroup)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([g, s]) => `| ${g} | ${s.hits} | ${s.n} | ${((s.hits / s.n) * 100).toFixed(0)}% |`),
  ``,
  `## Per tag`,
  ``,
  `| Tag | Hits | N | Rate |`,
  `|---|---:|---:|---:|`,
  ...Object.entries(byTag)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([t, s]) => `| ${t} | ${s.hits} | ${s.n} | ${((s.hits / s.n) * 100).toFixed(0)}% |`),
  ``,
  `## Misses (rules)`,
  ``,
  ...(misses.length ? misses : ["- (none)"]),
  ``,
  `Privacy: eval is on-device rules (+ mocked ONLY_ON_DEVICE Nano). No cloud classifier.`,
  ``,
];

writeFileSync(outPath, lines.join("\n"), "utf8");
console.log(lines.join("\n"));
console.log(`\nWrote ${outPath}`);

if (rate < 85 || fuHits < 10 || ambHits < 10) {
  process.exitCode = 1;
}
