---
name: soarli-natural-language
description: Use when changing how Soarli's chat understands what the user says (routing to Manager, Job Scout, Tracker, Follow-up, Interview Coach, Writer, Learning Coach, Optimizer and the Relate graph reads), adding or changing an intent, fixing a message that was misrouted, handling follow-ups like "and the second one?" or "yes do it", or touching the scope guard, router prompt or clarifying questions. Not for the content of specialist answers.
---
# Soarli natural-language understanding

Goal: the user can talk to Soarli the way she talks to a person — casual, indirect, short, with typos, in English (German best-effort), referring to what was just said — and Soarli does the right thing or asks ONE short question. Everything runs on the device.
Answer shape and width: see `soarli-reply-style`.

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
