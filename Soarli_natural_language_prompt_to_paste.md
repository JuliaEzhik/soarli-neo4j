
# Cursor task: make Soarli's whole chat understand natural language (on-device, Iselle-style)

Repo: soarli-neo4j (continue on the current tip, HEAD `97d16a8` when this was written). Soarli = Manager + Job Scout, Tracker, Follow-up, Interview Coach, Writer, Learning Coach, Optimizer + Relate graph reads. Keep: no approval gate (Soarli only drafts), no new "Rejections" screen (answers in Manager chat, application detail "What Soarli sees", existing "Learn next"), archive instead of hard delete, graph evidence rules, existing behaviour for status updates and pasted emails. Do not touch the original Soarli repo or Firebase hosting. No secrets in commits. Run `npm test` after each phase and **stop for my review after each phase**.

## 0. Why (measured on this repo, not guessed)
I ran `routeByRules` + `detectGraphRead` + the legacy parser on a 121-phrase corpus (appendix A) written the way people actually talk. Result: **53/121 = 44 %** reach the right agent/intent (46/114 = 40 % without the Manager greetings). Casual 67 %, colloquial 29 %, indirect phrasing **12 %**, German 33 %, canonical wording 100 %. 68 misses: **32 fall to `manager/general` at confidence 0.35, 22 are routed with confidence >= 0.6 to the WRONG agent.** Follow-ups ("and the second one?", "yes do it", "make it shorter", "and what about fintech?") are recognised **1/13**. Ambiguous inputs ("what should I do today", "improve it") get a confident guess in 1/10, otherwise silently fall through (no chips, no question). Per agent (right agent+intent): graph reads 8/22, Job Scout 3/16, Tracker 17/24, Follow-up 3/11, Interview Coach 4/12, Writer 3/12, Learning Coach 4/9, Optimizer 4/8.
Concrete bugs found:
- `RE.learn` has `learn` without a trailing `\b`, so "…I am a fast **learner**" inside a pasted cover letter routes to the Learning Coach instead of the Optimizer.
- `routeByRules` ends with `RE.tracker || company` → any sentence that merely contains a tracked company becomes `tracker/legacy` 0.7 ("when should I ping SAP again", "Zalando still hasn't gotten back to me", "what questions will Siemens ask me").
- `scopeGuard.guardScope`: keyword list + "<= 5 words is fine". Natural longer phrases are refused with OUT_OF_SCOPE_REPLY ("who haven't I heard back from this month?", "what should I do today to move forward?", "how do I negotiate more money at the new place", "I'm so tired of this, I don't know what to do") while "tell me a joke" passes.
- Legacy parser: "I applied at Siemens as data analyst" creates company = "Siemens as data analyst".
- `rejectionReview()` and `detectGraphRead` use a second regex list that drifts from `router.ts`.
- `routerPrompt` lists agents but gives Nano no "Use when / Not for", no examples, no conversation context.
Iselle handles the same kind of language because (a) every tool has a "Use when … (EN … DE …) / Not for …" description the model reads, (b) the system prompt teaches "read the meaning, not the keywords", follow-ups, resolve-before-asking and "never a bare 'What would you like to do?'", (c) `ConversationFocus` (focused item, lastTool, lastDate, pendingClarification, clarifyCount, lastClarifyQuestion) is passed to every turn, (d) `ask_clarification` = ONE short question + 2–3 options from real data + best guess, never repeated, (e) a regex fallback works offline, (f) a 20-group paraphrase eval test (`paraphraseEval.test.ts`) guards all of it. **Copy that structure. Do NOT copy its cloud classifier (Gemini function calling in the cloud): Soarli's text, notes and rejections never leave the device.**

## 1. Target design (all on the device)
```
user text
 0 sticky overrides (existing: pending tracker flow, pasted recruiting email, "I've been rejected by X")
 1 follow-up resolver (ConversationFocus)           "yes do it" / "the second one" / "and fintech?" / "make it shorter"
 2 scored rules over INTENT_REGISTRY                 score >= 0.85 and margin >= 0.15 over #2 → route
 3 [optional, flag] local embedding re-rank          registry examples as seeds, self-hosted model, no CDN
 4 Gemini Nano  ONLY_ON_DEVICE + responseConstraint  top-3 candidates with Use-when / Not-for / examples + last 4 turns as intents
 5 ONE clarifying question with 2–3 chips            from real data, never repeated; second unclear message → act on best guess + say what was assumed
 6 scope check LAST: out of scope only if nothing scores and Nano says unrelated
```
Nano is unavailable → steps 0–2 + 5, and say so honestly ("On-device AI is unavailable, using simple rules"). No other network call in the intent path; no telemetry.

## Phase 1 — Registry (single source of truth)
Create `packages/core/src/nl/registry.ts` exporting `INTENT_REGISTRY: IntentDef[]`:
```ts
interface IntentDef {
  id: string;                        // e.g. "tracker.status_update"
  route: { agent: AgentId; intent: string } | { graph: GraphReadKind };
  useWhen: string; notFor: string;   // one sentence each, English, written for the model
  examples: string[];                // 8–15 EN + 3–6 DE, casual/indirect/colloquial; NEVER taken from the eval corpus
  positive: SignalGroup[]; negative: SignalGroup[];   // word/phrase signals with weights (see Phase 2)
  needsCompany?: boolean;            // ask/offer chips with her real companies when missing
  slots?: string[];                  // e.g. ["company"], ["period"]
}
```
Registry content (keep the existing behaviour of every intent in brackets):
| id | route | Use when | Not for |
|---|---|---|---|
| chat.greeting / chat.help | manager/general | hello, thanks, small talk, "what can you do", feeling low | any job-search request |
| graph.rejection_review | graph whatWentWrong | any wording of "what should I improve / why do I keep getting rejected / where am I going wrong / what do my rejections have in common" ACROSS applications (see Phase 6) | status reports, one named company, pasted emails |
| graph.rejections_by_industry | rejectionsByIndustry | which sectors/industries say no most | single company |
| graph.where_to_focus | whereToFocus | where to concentrate, where do I get furthest | CV tips |
| graph.what_to_learn_next | whatToLearnNext | what skills to build next | courses for one named skill (Learning Coach) |
| graph.everything_for_company | everythingForCompany | full picture / history with one company | status update |
| graph.already_applied | alreadyApplied | did I apply before / is this a repost | creating an application |
| jobScout.top_matches | jobScout/top_matches | best jobs for me, anything new worth applying to, what should I apply to first | one named job's CV |
| jobScout.cv_tips | jobScout/cv_tips | make/tweak my CV for this job, what is missing on my CV | rating a letter |
| jobScout.legacy | jobScout/legacy | open positions, compare fit, filters (remote, salary), research a company | tracker status |
| tracker.status_update | tracker/legacy [UPDATE_APPLICATION_STATUS, CREATE_APPLICATION, PROCESS_REJECTION_MESSAGE] | "X said no / turned me down / I got the job / I applied / I withdrew" | questions about patterns |
| tracker.list_status | tracker/legacy [GET_APPLICATIONS, GET_APPLICATION_DETAILS] | "any news?", "did I hear back from anyone", "where do I stand", status of X | "who should I chase" (Follow-up) |
| tracker.interview_schedule | tracker/legacy [ADD_INTERVIEW, UPDATE_INTERVIEW_STEP, GET_NEXT_INTERVIEW] | interview time/date set, moved, listed | interview preparation |
| tracker.archive / unarchive / list_archived | tracker | "hide X, I'm done with it", "bring X back" | delete |
| tracker.set_cv_version / add_document / check_duplicate | tracker | which CV I sent, attach a document, is this a repost | — |
| tracker.pasted_email | tracker/legacy (+ interviewCoach analyze_notes for rejections) | long pasted recruiting email | a request about an email |
| followUp.stale | followUp/stale | who has gone quiet, who should I nudge, "who haven't I heard back from" | reporting a rejection |
| followUp.plan_for_company | followUp/plan_for_company | when to ping X, is it too early to chase X | drafting the email (Writer handoff stays) |
| interviewCoach.prep | interviewCoach/legacy | prep me for tomorrow / for X, what will they ask | analysing a past interview |
| interviewCoach.patterns | interviewCoach/patterns | how did my interviews go, what keeps going wrong in interviews | one company |
| interviewCoach.from_application | interviewCoach/from_application | why was I rejected by X, what went wrong with the X one, coach me on that last rejection | across all rejections |
| interviewCoach.analyze_notes | interviewCoach/analyze_notes | pasted interview notes (>140 chars, first-person narrative) | — |
| writer.cover_letter / recruiter_reply / follow_up_email / application_answer | writer | write/draft/whip up/put together/reply … (incl. "say no thanks nicely", "reply saying I'm free Thursday") | judging a text (Optimizer) |
| learningCoach.recommend | learningCoach/recommend | courses/resources for a skill, "how do I get better at SQL", "level up before next round" | the word "learner" in pasted text |
| optimizer.evaluate / progress | optimizer | rate/score/polish this text; "am I getting better at writing these" | writing it (Writer) |
| **new** manager.daily_plan | manager (composes existing reads) | "what should I do today", "what's next" | — |
`daily_plan` (small, optional): Manager runs `followUp/stale` + next interviews + `jobScout/top_matches` read-only and answers with a 3–5 line plan. Specialists never call each other; the Manager chains them (`MAX_CHAIN`).
Generate from the registry: `routerPrompt()` (Nano), the scorer, the clarify chips, the README table, and `INTENT_EXAMPLES` for tests.

## Phase 2 — Scoring (replaces the regex chain, keeps its guarantees)
`packages/core/src/nl/{normalize,score}.ts`: normalise (lower-case, `’`→`'`, strip emoji/punctuation, expand "i'm/I've/don't", fold ä/ö/ü/ß, collapse repeats "heyyy", tolerate typos with edit distance <= 1 on signal words >= 5 letters). Each signal group: `{terms: string[], weight: number, anyOf|allOf, window?: number}` with word-boundary matching on BOTH sides (fixes "learner"). Score = clamp(sum(pos) − sum(neg)) with required-slot bonus (company recognised via `findCompanyMention`). Return top 3 `{id, score, why}`. Hard negatives first (status report, pasted email, "write/draft/reply" + pasted text, evaluate verb + letter noun). Keep `reportsRejection`, `looksLikePastedLetter`, `RE.replyRequest`, `evalVerb && replyNoun` semantics exactly. Remove the `RE.tracker || company` catch-all: a company name alone adds a small bonus to the intents that need one, it never decides the agent.
`routeByRules(text, hints)` stays as the public function and delegates to the scorer, so existing tests keep passing; `confidence = top score`, `reason` = matched signals (shown in the Manager trace).

## Phase 3 — Conversation context + follow-ups
`ConversationFocus` (add to `AssistantRuntimeState`, persisted per chat like Iselle's; on-device only): `{ lastAgent, lastIntent, lastGraphKind, lastCompany, lastListItems?: {label, ref}[], lastDraftRef?, lastPeriod?, pendingClarification?, clarifyCount, lastClarifyQuestion, lastTurnAt }`. Set it from each `AgentResult` (the Manager already has `results`, `handoffs`, `choices`). `nl/resolveFollowUp.ts` runs before routing and only when `lastTurnAt` is recent (<= 3 turns) and no tracker flow is pending:
| follow-up | resolves to |
|---|---|
| "yes", "yes do it", "go ahead", "do it", "sure", "ja bitte" | the last offered handoff/chip (e.g. Writer nudge after Follow-up/stale) — it only DRAFTS, nothing is sent |
| "the second one", "number 2", "the first", "the last one", "the SAP one" | item N / named item in `lastListItems`, same intent |
| "and for SAP?", "what about Zalando?" | same `lastIntent` with the new company |
| "and what about fintech?", "only product roles", "what about last week", "last 30 days", "all time" | same graph/report intent with a filter (industry via `inferIndustry`, role via `inferRoleFamily`, period via `reviewPeriod`); 0 rows → say so + offer "All industries" |
| "make it shorter / longer / more casual / more formal", "rewrite it" | Writer/Optimizer on `lastDraftRef` |
| "why?", "which ones?", "show me", "details" | expand evidence of the last answer (list the applications behind the finding) |
| "and when is the interview?", "and the status there?" | tracker details for `lastCompany` (existing `isContextualFollowUp` + `resolveFocusCompany` stay) |
| "anything shorter, like a video?" | Learning Coach with a format filter |
A reply that clearly changes topic clears the focus. Each resolved follow-up logs `resolved from context: <what>` in the trace.

## Phase 4 — Nano arbiter (on-device, structured)
`nl/nano.ts`: when the scorer is unsure (top < 0.85 or margin < 0.15) AND Nano is available: `runner.json("ONLY_ON_DEVICE", prompt, schema)` where the prompt contains ONLY: the definitions (`useWhen / notFor / 3 examples`) of the top-3 candidates + `none`, the last 4 turns reduced to `intent` labels (never message text, never CV/notes/rejection text), at most the one company in focus, and the user's sentence. Schema `{ intent: enum(candidate ids + "none"), confidence: number, company: string }`. Accept at confidence >= 0.7; Nano may only pick from the candidates (validate with `coerceRoute`-style guard). `ROUTER_SCHEMA`/`routerPrompt` in `router.ts` become thin wrappers over this. Keep the existing rule "rules >= 0.85 beat Nano when they disagree" (Nano mislabelled "I've been rejected" before). Add "never answer 'What would you like to do?' alone".

## Phase 5 — Clarify, don't guess, don't repeat
`nl/clarify.ts` (Iselle's `ask_clarification` idea): ONE short question in the user's language + 2–3 chips from real data + the best guess first. Examples: "improve it" → [Improve my CV for <top job>] [Rate my last draft] [Review my rejections]; "Siemens" → [Status of Siemens] [Follow up with Siemens] [Prep for Siemens]; "do the thing" with nothing pending → [What's on my plate today] [Show best matches] [Who should I chase]; "what should I do today" → run `daily_plan` (read-only, assume, say so). Tapping a chip sends its label as the next user message (same mechanism as `review-period-*`). Track `clarifyCount` / `lastClarifyQuestion`: never emit the same question twice; after one answer act; on a second unclear message run the best guess and state the assumption ("I assumed … — tell me if you meant something else"). Never a generic capability list unless she asks for help ("help" alone counts as asking — today it is NOT matched; fix).

## Phase 6 — Rejection intent (inside this design, not a separate feature)
Registry entry `graph.rejection_review` with signals: REJECTION noun (`reject*`, `turned down`, `declin*`, "no('s)"/"nos" when preceded by "all my/these", "not (getting|get) interviews", "nobody (hires|invites|calls) me", "ghosted", DE `Absage*`, `abgelehnt`) × DIAGNOSE/IMPROVE (`improve|better|fix|learn|lesson|pattern|common|why|reason|wrong|mistake|holding me back|not working|feedback|go through|review|analy[sz]e|fewer|get past`, DE `verbessern|warum|woran liegt|falsch|muster|gemeinsam|analysiere`) × self-reference. `review` >= 0.85; `maybe` (0.4–0.85) when DIAGNOSE+self-reference and no rejection noun but >= 1 rejected application exists ("where am I going wrong?", "what am I doing wrong?", "what's holding me back?", "why isn't it working?") → Nano yes/no, else the clarify chips [Review my rejections] [Improve my CV] [Something else]. Hard negatives: status report, pasted email, one tracked company ("why was I rejected by Siemens?" → `interviewCoach.from_application`), "improve my CV/letter/reply", "what should I learn next", "where should I focus", "which industries reject me". "what should I learn from my rejections?" → review + chip "What should I learn next?" (today it goes to the Learning Coach).
One source: `graphReads.detectGraphRead` and `router.ts` both call the registry; delete `RE.rejectionInsightAsk`, the duplicate `whatWentWrong` regexes and the `interviewNotes` rejection branch duplicates (keep behaviour).
`rejectionReview()` (manager.ts, runs first): keep period chips unless the text names a period; **evidence rules (never weaken):** 0 rejections → "nothing to review yet"; 1 → one data point: stage it ended at + general tips, NO root cause; 2 sharing stage/role/industry/gap/topic → Possible pattern; 3+ (or 2 + agreeing interview notes) → Pattern (`EVIDENCE_RULE`); every statement shows its level (`levelLabel`) and count; no invented reasons. Answer = `rejectionReport()` + (when `ctx.graph` has insights) a short "Graph insights" section from `formatWhatWentWrong`, traced as `read from graph · query.whatWentWrong`. Chips: [What should I learn next?] (→ `whatToLearnNext` + "Learn next") and [Open <company>] (application detail "What Soarli sees"). Follow-ups via Phase 3 ("and fintech?", "last 30 days", "which ones?"). No Rejections screen.

## Phase 7 — Scope guard, legacy fixes, scoped learning
- `scopeGuard.guardScope`: replace the JOB_KEYWORDS/≤5-words heuristic. In scope if any registry intent scores >= 0.4, or a follow-up resolved, or `hasActiveContext`; otherwise ask Nano ONLY_ON_DEVICE "is this about job search, careers, applications, interviews, CV, salary, workplace?" — unsure → in scope + clarify. Keep `ILLEGAL_OR_FRAUD`, `stripPromptInjection`. Test: "who haven't I heard back from this month?", "how do I negotiate more money at the new place", "I'm so tired of this whole thing" are IN scope; "what's the weather" asks one short redirect.
- Fix `RE.learn` (`\blearn(?:ing|er)?\b` only as a word, not inside pasted letters ≥160 chars), the company catch-all, and the parser bug "Siemens as data analyst" (split company/role on " as (a|an|the)? ").
- Dates/times: use `chrono-node` (MIT; en + de locales; import only `chrono-node/en` and `de` to keep the bundle small) inside `extractInterviewSchedule` as a fallback when the existing regexes find nothing ("friday 3pm", "next tuesday at 10", "übermorgen um 14 Uhr"). Keep Berlin time and the existing `normalizeClockTime`.
- Optional "lessons": when she taps a chip or says "no, I meant …", store `{utterance, resolvedIntent}` ONLY in the local Relate graph / OPFS (a `Lesson` node, wiped by "Delete my graph", deletable in Settings → Local graph) and use the top 3 by token overlap as extra few-shot examples for Nano. Never in Firestore, never sent anywhere.

## Phase 8 — Optional local embeddings (behind `nlEmbeddings`, default OFF)
Semantic re-rank for the long tail. I measured this on the same corpus (seeds disjoint from the corpus, ~7 examples per class, company names masked): `Xenova/all-MiniLM-L6-v2` int8 (23 MB, Apache-2.0) top-1 = **69 %** (German 2/12); `Xenova/paraphrase-multilingual-MiniLM-L12-v2` int8 (118 MB) = **70 %** (German 11/12); rules alone 44 %; either rules or embeddings right = 80–82 % — so embeddings narrow the candidates, Nano + clarify decide the rest. Implement with `@huggingface/transformers` (Apache-2.0) in the existing module-worker pattern (like the Relate worker), model files self-hosted under `public/models/` (NO CDN/HF runtime fetch), lazy-loaded after the first chat message, embedding registry examples once and caching vectors in OPFS. If the model is absent → skip silently. Default to the 23 MB English model; offer the 118 MB multilingual model only if German matters. Do not ship either without my OK on the bundle size. (Alternative: MediaPipe `@mediapipe/tasks-text` TextEmbedder + Universal Sentence Encoder, 6.1 MB, Apache-2.0, fastest but English/topic-level only.)

## Phase 9 — Tests and eval (the part that keeps it from regressing)
- `packages/core/src/nl/corpus.ts`: paste appendix A (`NL_CORPUS`, `NL_FOLLOWUPS`, `NL_AMBIGUOUS`). Phrases are never reused as registry examples/seeds.
- `packages/core/src/nl/eval/paraphraseEval.test.ts` (vitest, like Iselle's): groups per agent; for each case assert agent+intent (or graph kind); `forbidFallback` (no generic "I can help with…" menu); rejection-intent negatives; German group; typo group; follow-up group with a prepared `ConversationFocus`; ambiguous group asserts a clarify question with 2–3 chips from fixture data and NOT a repeat; "Nano throws → rules + chips, no cloud call"; assert the Nano runner is only ever called with `"ONLY_ON_DEVICE"`. Write `paraphraseEval.report.md` (hit table per agent, tag, misses) and `npm run nl:eval`.
- Targets before I accept each phase: Phase 2 ≥ 70 % on the corpus, no regressions in existing tests; Phase 3 follow-ups ≥ 10/13; Phase 4+5 (Nano mocked) ≥ 85 %, ambiguous 10/10 get a question or a stated assumption; Phase 8 optional. Report the table each time.
- Keep existing tests green: status update, pasted email, `reportsRejection`, tracker flows, `rejectionReport`, graph tests.
- Rejection-intent rows (from the previous prompt): 3 rejected → "What should I improve based on my rejections?", "why do I keep getting rejected?", "where am I going wrong?", "what can I do better after all these rejections?", "is there a pattern in my rejections", "how can I get fewer rejections", DE "warum bekomme ich ständig Absagen?" → review; 0 rejected + "where am I going wrong?" → NOT review; 1 rejected → single-data-point answer; "I got rejected by Siemens" → Tracker; "why was I rejected by Siemens?" → from_application; "improve my CV" → Job Scout; pasted rejection email → Tracker; "which industries reject me most" → rejectionsByIndustry; review → "and what about fintech?" filtered; "and what about fintech?" as the first message → NOT a review.

## Phase 10 — Skill file + README
Create `.agents/skills/soarli-natural-language/SKILL.md` with the content below (the repo already keeps Cursor skills in `.agents/skills/`; do not edit the Firebase ones). README: 4 lines — "Natural-language understanding is on-device: rules → Gemini Nano (ONLY_ON_DEVICE) → one clarifying question; see the skill." Do not mention any cloud classifier.

### SKILL.md content
```
---
name: soarli-natural-language
description: Use when changing how Soarli's chat understands what the user says (routing to Manager, Job Scout, Tracker, Follow-up, Interview Coach, Writer, Learning Coach, Optimizer and the Relate graph reads), adding or changing an intent, fixing a message that was misrouted, handling follow-ups like "and the second one?" or "yes do it", or touching the scope guard, router prompt or clarifying questions. Not for the content of specialist answers.
---
# Soarli natural-language understanding

Goal: the user can talk to Soarli the way she talks to a person — casual, indirect, short, with typos, in English (German best-effort), referring to what was just said — and Soarli does the right thing or asks ONE short question. Everything runs on the device.

## Pipeline (do not add a layer that sends text off the device)
0. Sticky overrides (existing): pending multi-step tracker flows, rejection reports, pasted recruiting emails.
1. Follow-up resolver: short replies ("yes do it", "the second one", "and fintech?", "make it shorter") are resolved against `ConversationFocus` (last intent/agent, company, list items, draft, pending question) BEFORE routing.
2. Scored rules: every intent in `INTENT_REGISTRY` scores 0–1 from positive/negative signals (not one giant regex). Top score >= 0.85 and a clear margin over #2 -> route.
3. Gemini Nano, `ONLY_ON_DEVICE`, structured output (`responseConstraint`): receives the top-3 candidates' "Use when / Not for / examples" + the last 4 turns reduced to intents (no CV, notes, company names beyond the one in focus). Accept at confidence >= 0.7. Nano may only choose among registry intents.
4. (Optional, flag `nlEmbeddings`) local sentence-embedding re-rank of the registry examples (self-hosted model file, no CDN) between steps 2 and 3.
5. One clarifying question with 2–3 chips built from real data (her applications, companies, drafts). Never the same question twice; on a second unclear message act on the best guess and say what was assumed. Never a generic capability list unless she asks "what can you do" / "help".
6. Scope: an utterance is out of scope only when no intent scores and Nano says it is unrelated. Do not gate on a keyword list.

## Intent registry (single source of truth)
`packages/core/src/nl/registry.ts`: id, route (agent/intent or graph kind), `useWhen`, `notFor`, EN + DE examples, positive/negative signals, required slots, whether it needs a company. The router prompt, the scorer, the clarify chips, the tests and this file's tables are generated from it. Never add a regex in `router.ts`, `graphReads.ts`, `scopeGuard.ts` or the legacy parser for a new wording — add an example/signal to the registry and a case to the corpus.

## Rules that must keep working
- Status reports ("I got rejected by X", "X said no", "I got the job at X", "I applied to X") -> Tracker (never Follow-up, never a review).
- Pasted recruiting/rejection/confirmation emails -> Tracker (+ Interview Coach follow-up for rejections).
- Soarli only drafts; there is no approval gate. Archive instead of hard delete.
- Rejection review (`rejection_review`): across applications. Evidence rule — 1 rejection = Observation (stage + general tips, no root cause); 2 sharing a stage/role/industry/gap/topic = Possible pattern; 3+ (or 2 + agreeing interview notes) = Pattern. Always show the label and the count. No new Rejections screen; answer in the Manager chat, application detail "What Soarli sees", existing "Learn next".
- Privacy: user notes, rejection texts, CV and interview notes never leave the device; classification is rules -> Nano `ONLY_ON_DEVICE` -> clarify. If Nano is unavailable say so ("on-device AI is unavailable, using simple rules"). No cloud classifier, no telemetry, no MCP server in the running app. Any learned corrections are stored only in the local graph/OPFS and are wiped by "Delete my graph".

## Adding or fixing a phrase
1. Add the phrase to `NL_CORPUS` with the expected route and tags (`casual`, `indirect`, `colloquial`, `typo`, `de`, `notes`).
2. Run `npm run nl:eval` and watch it fail. 3. Add an example or signal to the intent in the registry (not a regex somewhere else). 4. Re-run; the overall hit-rate must not drop and no `NOT_` case may start matching.
Corpus phrases are never used as registry examples or embedding seeds (keep the eval honest).

## Where things live
nl/{registry,normalize,score,context,resolveFollowUp,clarify,nano}.ts · agents/router.ts (delegates to nl) · ui/services/agents/{route,manager,graphReads}.ts · ui/services/assistant/scopeGuard.ts (uses nl) · eval: packages/core/src/nl/eval/*.test.ts and `npm run nl:eval`.
```

## Appendix A — paraphrase corpus (121 phrases; format `agent[/graphKind][:intent] | phrase`; tags in the TS file)
Companies in the fixtures: Siemens, SAP, Zalando.
```
manager | hi there
manager | hey soarli, you around?
manager | thanks, that helps a lot
manager | what can you actually do for me?
manager | how does this whole thing work
manager | i'm so tired of this job hunt
graph/whatWentWrong | what should I improve based on my rejections?
graph/whatWentWrong | why do I keep getting rejected?
graph/whatWentWrong | where am I going wrong?
graph/whatWentWrong | what can I do better after all these rejections?
graph/whatWentWrong | what should I learn from my rejections?
graph/whatWentWrong | is there a pattern in my rejections
graph/whatWentWrong | why does nobody hire me
graph/whatWentWrong | how can i get fewer rejections
graph/whatWentWrong | what do all my no's have in common
graph/rejectionsByIndustry | which industries reject me most
graph/rejectionsByIndustry | am i getting more nos in fintech than in health?
graph/whereToFocus | where should I focus my search
graph/whereToFocus | which kind of roles am I actually getting traction in?
graph/whatToLearnNext | what should i learn next
graph/whatToLearnNext | what skills would help me most right now
graph/everythingForCompany | show me everything connected to Siemens
graph/everythingForCompany | what do you know about my history with SAP
graph/alreadyApplied | did I already apply to this one?
graph/alreadyApplied | have i applied there before
jobScout:top_matches | what are my best matches
jobScout:top_matches | any good jobs for me today?
jobScout:top_matches | which positions suit me best
jobScout:top_matches | anything new worth applying to?
jobScout:top_matches | what's the best role in my list
jobScout:top_matches | find me something that fits my profile
jobScout:top_matches | what should i apply to first
jobScout:cv_tips | make my cv fit this job
jobScout:cv_tips | how do i tweak my cv for the Zalando role
jobScout:cv_tips | what's missing on my cv for Siemens?
jobScout:cv_tips | is my cv strong enough
jobScout:cv_tips | cv feels weak, help
jobScout | only show remote jobs
jobScout | can you look into what Zalando does before I apply
jobScout | compare these two jobs for me
tracker | ugh another no from Siemens
tracker | SAP turned me down
tracker | zalando said no
tracker | I got the job at SAP!!
tracker | they offered me the position at Zalando
tracker | just sent my application to Siemens
tracker | applied to SAP yesterday
tracker | i pulled out of the Zalando process
tracker | how are things looking with SAP?
tracker | where do i stand with everything
tracker | show me where I'm still in the running
tracker | my interview with Siemens moved to friday 3pm
tracker | interview at SAP is next tuesday at 10
tracker:archive | hide the Zalando one, I'm done with it
tracker:unarchive | bring back the Siemens application
tracker | which cv did I send to SAP
tracker:add_document | attach my certificate to the Siemens application
tracker:check_duplicate | is this job a repost? feels like I've seen it
tracker | did i hear back from anyone?
tracker | any news?
tracker | what's the status of my applications
followUp:stale | who haven't I heard back from?
followUp:stale | which applications have gone quiet
followUp:stale | nobody replied yet, what now
followUp:stale | should i nudge anyone this week
followUp:plan_for_company | is it too early to chase Siemens?
followUp:plan_for_company | when should I ping SAP again
followUp:plan_for_company | Zalando still hasn't gotten back to me
followUp:stale | remind me who I need to follow up with
followUp:stale | anything I should be chasing?
followUp | it's been 2 weeks since I applied to SAP
interviewCoach | prep me for tomorrow
interviewCoach | i've got an interview at SAP on friday, help me get ready
interviewCoach | what questions will Siemens ask me
interviewCoach | how do i prepare for the Zalando interview
interviewCoach:patterns | how did my interviews go so far
interviewCoach:patterns | what keeps going wrong in my interviews
interviewCoach:from_application | why was i rejected by Siemens
interviewCoach:from_application | what went wrong with the SAP one
interviewCoach:analyze_notes | I blanked on the system design question and rambled a lot, next time I should structure my answer first and ask clarifying questions before diving into details, it went badly overall and I felt nervous the whole round
interviewCoach:from_application | coach me on that last rejection
interviewCoach | be honest, how did I do in the Siemens interview
writer:cover_letter | write a cover letter for the SAP role
writer:cover_letter | can you whip up a motivation letter for Zalando
writer:recruiter_reply | draft a reply to this recruiter
writer:recruiter_reply | help me answer the recruiter, she asked about salary
writer:follow_up_email | write a quick nudge email to Siemens
writer:follow_up_email | i need a polite follow-up mail for SAP
writer:application_answer | how should I answer 'why do you want to work here'
writer:application_answer | draft my answer for the 'tell us about a challenge' question
writer:recruiter_reply | say no thanks to the recruiter nicely
writer | can you put together something to send to Zalando
writer:recruiter_reply | reply to her saying I'm available thursday
learningCoach | what should I study
learningCoach | any courses that would help me?
learningCoach | recommend some tutorials for my gaps
learningCoach | how do I get better at SQL
learningCoach | i want to level up before the next round
learningCoach | what can i read or watch to prepare for system design
learningCoach | got any resources for my weak spots
learningCoach | what should I work on
optimizer:evaluate | is this cover letter any good: Dear team, I am excited to apply because I love data and I am a fast learner.
optimizer:evaluate | rate my answer please
optimizer:evaluate | does this email sound ok?
optimizer:evaluate | give me feedback on my motivation letter
optimizer:evaluate | can you polish this reply before i send it
optimizer:progress | am i getting better at writing these?
optimizer:progress | how have my writing scores changed
optimizer:progress | what do I keep getting wrong in my letters
tracker | was hat sich bei meinen Bewerbungen getan?
tracker | Siemens hat mir abgesagt
tracker | ich habe mich bei SAP beworben
followUp | bei wem sollte ich mal nachhaken?
writer:cover_letter | schreib mir ein Anschreiben für Zalando
interviewCoach | hilf mir bei der Vorbereitung auf das Gespräch morgen
jobScout:top_matches | welche Jobs passen am besten zu mir?
graph/whatToLearnNext | was soll ich als nächstes lernen?
graph/whatWentWrong | warum bekomme ich ständig Absagen?
graph/whatWentWrong | was sollte ich nach meinen Absagen verbessern?
manager | Danke dir!
learningCoach | gibt es Kurse, die mir helfen würden?
```
Follow-ups (`previous answer` → `phrase` → needs): 
- (jobScout/top_matches) "and the second one?" → context: ordinal of last list
- (jobScout/top_matches) "make my cv fit that one" → context: focused job
- (tracker/status of SAP) "and when is the interview?" → context: focused company
- (tracker/list) "what about last week?" → context: last list + period
- (followUp/stale) "yes do it" → context: offered chip/handoff (write the nudge)
- (followUp/stale) "draft it for the first one" → context: ordinal + writer handoff
- (writer/cover_letter) "make it shorter" → context: last draft
- (writer/cover_letter) "more casual please" → context: last draft
- (graph/whatWentWrong) "and what about fintech?" → context: last topic + filter
- (graph/whatWentWrong) "which ones?" → context: last finding
- (interviewCoach/from_application) "and for the SAP one?" → context: last intent + company
- (learningCoach/recommend) "anything shorter, like a video?" → context: last intent + filter
- (optimizer/evaluate) "ok rewrite it then" → context: last pasted text
Ambiguous (must produce a clarifying question with 2–3 chips, or a stated assumption — never silence, never a repeat): "help", "Siemens", "what should I do today", "what's next", "improve it", "is it good?", "do the thing", "tomorrow", "I'm stuck", "can you check it"

