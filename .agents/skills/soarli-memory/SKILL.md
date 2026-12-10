---
name: soarli-memory
description: Rules for which memory Soarli reads and writes when answering, and for changing memory, notes, periods, follow-ups or learning suggestions in soarli-neo4j. Use when an answer shows the wrong period, wrong notes, or suggestions that don't match the evidence.
---

# Soarli memory rules

Soarli keeps all memory on the device (tracker store + Relate in OPFS). Never add a cloud memory service.
Answer shape and width: see `soarli-reply-style`.

## Five kinds of memory
1. **Facts**: applications, applied date, status history, stages, fit score, CV gaps. Source of truth is the tracker.
2. **User notes**: only text the user wrote about an application or interview. A chat message that creates or updates an application is an event, never a note. Never delete a note that might be the user's own text.
3. **Conversation scope** (`AnswerScope`): period, industry, role family, company, and the application/rejection ids behind the last answer. Follow-ups and chips inherit it unless the user names something new.
4. **Derived findings**: themes and gaps computed for one scope, with evidence level and count. Recompute per scope; never reuse all-history findings for a period. Evidence ids must be tracker application ids (map job ids to applications).
5. **Preferences**: tip feedback. Only re-ranks resources; never changes facts, notes, levels or counts.

## Rules for every answer
- Know the scope before answering; say it ("Last week · applications sent Dec 3–Dec 9", "All history · 22 rejections").
- Intro, findings, counts and suggestions come from the same scope (one evidence summary).
- Evidence rule inside the scope: 1 = Observation, 2 sharing a theme = Possible pattern, 3+ or 2 + agreeing user notes = Pattern. Always label and count.
- Too little data: say so once and offer to widen the scope with a chip. Never switch silently and never show another scope's gaps.
- Lead with the strongest non-stage finding in scope; stage-template tips never override a Pattern.
- Questions about the user's own history are answered locally; never fall back to the cloud for them.
- Never show demo (Mira) data as the user's data.

## Checklist before finishing a change
- Does each new answer save its scope, and do chips/follow-ups carry it (including "this week / this month / overall" and German)?
- Are chat commands kept out of notes, without deleting real notes?
- Do chat-level tests (real AGENT_REGISTRY, no network, approve() must not be called) cover: period kept after chip, intro matches items, empty/thin period, Top-matches gaps counted in a period, all-history pattern leads suggestions?
