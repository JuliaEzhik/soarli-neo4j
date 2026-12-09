/**
 * Chrome-only paraphrase miss harness. Uses Prompt API Gemini Nano with ONLY_ON_DEVICE
 * semantics (LanguageModel + responseConstraint). No cloud classifier. Phase 8 embeddings off.
 */
import { routeByRules } from "../../../packages/core/src/agents/router.ts";
import { NL_COMPANIES } from "../../../packages/core/src/nl/corpus.ts";
import { corpusMatches } from "../../../packages/core/src/nl/eval/routeEval.ts";
import {
  coerceNanoRoute,
  nanoCandidateIds,
  nanoRouterPrompt,
  nanoRouterSchema,
  shouldSkipNano,
} from "../../../packages/core/src/nl/nano.ts";
import type { RouteDecision } from "../../../packages/core/src/agents/types.ts";
import type { CorpusCase } from "../../../packages/core/src/nl/corpus.ts";

type Outcome = "correct" | "clarify" | "wrong_agent" | "nano_unavailable";

const MISSES: Array<{
  wantAgent: CorpusCase["agent"];
  wantIntent?: string;
  wantGraph?: string;
  phrase: string;
}> = [
  { wantAgent: "tracker", phrase: "how are things looking with SAP?" },
  { wantAgent: "followUp", wantIntent: "stale", phrase: "who haven't I heard back from?" },
  { wantAgent: "followUp", wantIntent: "stale", phrase: "nobody replied yet, what now" },
  { wantAgent: "followUp", wantIntent: "stale", phrase: "anything I should be chasing?" },
  { wantAgent: "followUp", phrase: "it's been 2 weeks since I applied to SAP" },
  { wantAgent: "interviewCoach", phrase: "i've got an interview at SAP on friday, help me get ready" },
  { wantAgent: "interviewCoach", phrase: "what questions will Siemens ask me" },
  { wantAgent: "interviewCoach", wantIntent: "patterns", phrase: "what keeps going wrong in my interviews" },
  { wantAgent: "interviewCoach", phrase: "be honest, how did I do in the Siemens interview" },
  { wantAgent: "writer", wantIntent: "follow_up_email", phrase: "write a quick nudge email to Siemens" },
  { wantAgent: "writer", wantIntent: "recruiter_reply", phrase: "say no thanks to the recruiter nicely" },
  { wantAgent: "writer", phrase: "can you put together something to send to Zalando" },
  { wantAgent: "learningCoach", phrase: "what can i read or watch to prepare for system design" },
  { wantAgent: "learningCoach", phrase: "what should I work on" },
  { wantAgent: "optimizer", wantIntent: "evaluate", phrase: "does this email sound ok?" },
  { wantAgent: "optimizer", wantIntent: "progress", phrase: "what do I keep getting wrong in my letters" },
  { wantAgent: "graph", wantGraph: "whatToLearnNext", phrase: "was soll ich als nächstes lernen?" },
];

const statusEl = document.getElementById("status")!;
const outEl = document.getElementById("out")!;
const runBtn = document.getElementById("run") as HTMLButtonElement;

type LM = {
  availability: (opts: object) => Promise<string>;
  create: (opts: object) => Promise<{
    prompt: (input: string, opts?: { responseConstraint?: object }) => Promise<string>;
    destroy?: () => void;
  }>;
};

function languageModel(): LM | undefined {
  return (globalThis as { LanguageModel?: LM }).LanguageModel;
}

const TEXT_ONLY = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};

async function nanoAvailability(): Promise<string> {
  const lm = languageModel();
  if (!lm) return "no-api";
  try {
    return await lm.availability(TEXT_ONLY);
  } catch {
    return "unavailable";
  }
}

function toCase(m: (typeof MISSES)[number]): CorpusCase {
  return {
    agent: m.wantAgent,
    intent: m.wantIntent,
    graphKind: m.wantGraph,
    phrase: m.phrase,
    tags: [],
  };
}

function classifyOutcome(want: (typeof MISSES)[number], decision: RouteDecision): Outcome {
  if (corpusMatches(toCase(want), decision)) return "correct";
  if (/maybe rejection review|clarify/i.test(decision.reason) || decision.confidence < 0.5) return "clarify";
  return "wrong_agent";
}

async function evalMisses(session: Awaited<ReturnType<LM["create"]>> | null, avail: string): Promise<string> {
  const companies = [...NL_COMPANIES];
  const lines: string[] = [
    `# Soarli paraphrase miss report (Chrome Gemini Nano)`,
    `Generated: ${new Date().toISOString()}`,
    `Nano availability: ${avail}`,
    `Mode: ONLY_ON_DEVICE (LanguageModel Prompt API)`,
    `Embeddings: off`,
    "",
  ];
  if (!session) {
    lines.push(`Session: none (rules-only final routes).`, "");
  }

  const summary = { correct: 0, clarify: 0, wrong_agent: 0, nano_unavailable: 0 };

  for (const m of MISSES) {
    const rules = routeByRules(m.phrase, { companies });
    const skip = shouldSkipNano(m.phrase, { companies });
    const cands = nanoCandidateIds(m.phrase, { companies });
    let final: RouteDecision = rules;
    let nanoNote = "skipped (rules sure)";
    let modeUsed = "rules";

    if (!skip && session) {
      modeUsed = "ONLY_ON_DEVICE";
      const prompt = nanoRouterPrompt(m.phrase, cands, { companies });
      const schema = nanoRouterSchema(cands);
      try {
        const raw = await session.prompt(prompt, { responseConstraint: schema });
        let data: unknown = raw;
        try {
          data = JSON.parse(typeof raw === "string" ? raw : String(raw));
        } catch {
          /* keep raw */
        }
        const llm = coerceNanoRoute(data, cands, { companies, text: m.phrase });
        if (!llm) {
          nanoNote = "Nano returned none/low confidence → rules";
        } else if (rules.confidence >= 0.85 && llm.agent !== rules.agent) {
          nanoNote = `Nano beaten by sure rules (Nano would: ${llm.agent}/${llm.intent})`;
          final = rules;
        } else {
          final = llm;
          nanoNote = llm.reason;
        }
      } catch (e) {
        nanoNote = `Nano error: ${e instanceof Error ? e.message : String(e)} → rules`;
      }
    } else if (!skip && !session) {
      nanoNote = `Nano ${avail} → rules only`;
      modeUsed = "rules_fallback";
    }

    // Rules-sure hits are correct even when Nano never ran; only mark nano_unavailable when
    // Nano was needed (unsure) and missing AND the rules outcome is not already a corpus hit.
    let outcome: Outcome = classifyOutcome(m, final);
    if (!session && !skip && outcome === "wrong_agent") outcome = "nano_unavailable";
    if (!session && !skip && outcome !== "correct" && outcome !== "clarify") outcome = "nano_unavailable";
    summary[outcome]++;
    const want =
      m.wantAgent + (m.wantIntent ? `:${m.wantIntent}` : "") + (m.wantGraph ? `/${m.wantGraph}` : "");
    const got = `${final.agent}/${final.intent}${final.args.graphKind ? `@${final.args.graphKind}` : ""}`;
    lines.push(
      `### ${outcome.toUpperCase()} · ${want}`,
      `phrase: ${m.phrase}`,
      `rules: ${rules.agent}/${rules.intent}${rules.args.graphKind ? `@${rules.args.graphKind}` : ""} (${rules.confidence.toFixed(2)}) · ${rules.reason.slice(0, 90)}`,
      `final: ${got} · mode=${modeUsed} · ${nanoNote}`,
      `cands: ${cands.join(", ") || "(none)"}`,
      "",
    );
  }

  lines.splice(
    5,
    0,
    `Summary: correct=${summary.correct} clarify=${summary.clarify} wrong_agent=${summary.wrong_agent} nano_unavailable=${summary.nano_unavailable}`,
    `Session: ${session ? "Gemini Nano ONLY_ON_DEVICE" : "none"}`,
    "",
  );
  return lines.join("\n");
}

async function boot() {
  const avail = await nanoAvailability();
  statusEl.textContent = `Prompt API: ${avail}. Click run (user gesture required to create Nano session).`;
  runBtn.disabled = false;
  runBtn.onclick = async () => {
    runBtn.disabled = true;
    outEl.textContent = "";
    const lm = languageModel();
    // Start create() inside the click gesture so downloadable → available works.
    let sessionPromise: Promise<Awaited<ReturnType<LM["create"]>>> | null = null;
    let session: Awaited<ReturnType<LM["create"]>> | null = null;
    if (lm && (avail === "available" || avail === "downloadable" || avail === "downloading")) {
      statusEl.textContent = `Creating on-device session (${avail})…`;
      try {
        sessionPromise = lm.create({
          ...TEXT_ONLY,
          monitor(m: { addEventListener: (type: string, cb: (e: { loaded?: number }) => void) => void }) {
            m.addEventListener("downloadprogress", (e) => {
              const pct = Math.round((e.loaded ?? 0) * 100);
              statusEl.textContent = `Downloading Gemini Nano… ${pct}%`;
            });
          },
        } as object);
      } catch (e) {
        outEl.textContent = `Session create sync failed: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    try {
      if (sessionPromise) {
        session = await sessionPromise;
        statusEl.textContent = "Nano ready — running miss eval…";
      } else {
        statusEl.textContent = "Running miss eval (rules only)…";
      }
      const report = await evalMisses(session, avail);
      outEl.textContent = report;
      statusEl.textContent = "Done.";
      (window as unknown as { __NL_EVAL_REPORT__?: string }).__NL_EVAL_REPORT__ = report;
    } catch (e) {
      outEl.textContent = String(e);
      statusEl.textContent = "Failed.";
    } finally {
      session?.destroy?.();
      runBtn.disabled = false;
    }
  };
}

boot();
