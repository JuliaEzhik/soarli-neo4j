# Soarli paraphrase miss report (Chrome Gemini Nano)

Generated: 2026-12-09T19:17:24.748Z

Nano availability in automation: `unavailable` (Playwright Chrome) / `downloadable` (Cursor browser; CDP click is not a Prompt API user gesture, so session create is blocked until a real click + download).

Mode: ONLY_ON_DEVICE when Nano is ready. Embeddings: **off**.

After INTENT_REGISTRY + hard-route fixes, **all 17 former rules-only misses** end at the **correct** agent/intent (rules-sure; Nano not required). Zero clarify, zero wrong_agent.

| # | Phrase | Want | Final | Outcome |
|---|---|---|---|---|
| 1 | how are things looking with SAP? | tracker | tracker/legacy (list_status) | **correct** |
| 2 | who haven't I heard back from? | followUp:stale | followUp/stale | **correct** |
| 3 | nobody replied yet, what now | followUp:stale | followUp/stale | **correct** |
| 4 | anything I should be chasing? | followUp:stale | followUp/stale | **correct** |
| 5 | it's been 2 weeks since I applied to SAP | followUp | followUp/plan_for_company | **correct** |
| 6 | i've got an interview at SAP on friday, help me get ready | interviewCoach | interviewCoach/legacy (prep) | **correct** |
| 7 | what questions will Siemens ask me | interviewCoach | interviewCoach/legacy (prep) | **correct** |
| 8 | what keeps going wrong in my interviews | interviewCoach:patterns | interviewCoach/patterns | **correct** |
| 9 | be honest, how did I do in the Siemens interview | interviewCoach | interviewCoach/patterns | **correct** |
| 10 | write a quick nudge email to Siemens | writer:follow_up_email | writer/follow_up_email | **correct** |
| 11 | say no thanks to the recruiter nicely | writer:recruiter_reply | writer/recruiter_reply | **correct** |
| 12 | can you put together something to send to Zalando | writer | writer (draft) | **correct** |
| 13 | what can i read or watch to prepare for system design | learningCoach | learningCoach/recommend | **correct** |
| 14 | what should I work on | learningCoach | learningCoach/recommend | **correct** |
| 15 | does this email sound ok? | optimizer:evaluate | optimizer/evaluate | **correct** |
| 16 | what do I keep getting wrong in my letters | optimizer:progress | optimizer/progress | **correct** |
| 17 | was soll ich als nächstes lernen? | graph/whatToLearnNext | manager@whatToLearnNext | **correct** |

## Notable fixes (registry / hard route)

- **optimizer:progress** — `wrong in my letters` / `in my letters`; rejection-intent hard-negative so this is never rejection review.
- **writer:follow_up_email** — draft + `nudge email` → Writer (not Follow-up timing).
- **Interview Coach / Follow-up** — company + prep / chase / weeks-since-applied signals; schedule no longer steals prep.
- Greeting no longer eats `no thanks` / `sound ok`.

Harness: `http://localhost:5173/nl-eval.html` (click **Run** with a real gesture once Nano is downloadable/available to re-check the Nano arbiter path).

Corpus after fix: **121/121 (100%)** rules. Suite: 315 passed.
