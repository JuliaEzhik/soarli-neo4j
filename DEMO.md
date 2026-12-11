# Demo script

## Relate pitch (1–2 minutes)

**Setup:** `npm run seed:relate` once; `npm run dev:local`; sign in; **Settings → Use demo CV**; **Settings → Load demo data** (fills **My applications** + local graph). Tracker saves stay in lockstep with Relate (new apps → new nodes).

| Time | Say / show |
|---|---|
| 0:00 | “Soarli is a private job copilot. Relate is its **local shared memory** — Context, connected — so agents stop guessing why you were rejected.” |
| 0:15 | Open a **rejected** Mira app → **What Soarli sees**: Pattern / Possible pattern badges with “based on N applications”. |
| 0:35 | Soarli chat: **“What went wrong?”** → Agent trace **read from graph** · evidence levels, no invented reason. |
| 0:55 | **“Where should I focus?”** → stage counts by industry / role. |
| 1:10 | **Learn next** → courses under Patterns. Caption: notes & insights stay on-device (OPFS); Delete my graph never touches Firestore. |
| 1:30 | Optional: `relate query 'MATCH (i:Insight) RETURN i.level, i.evidenceCount' -d ./relate-store` — show `relate-store/` on GitHub, e.g. `Insight/ins_pew8z.md` with its `SUPPORTED_BY` links. |

---

## Full product demo (3 minutes)

**Setup before recording**
- Gemini Nano shows "ready" in Chrome.
- Signed in as the demo account, with **Settings → Use demo CV** already done.
- `npm run seed -- --fresh` run a minute before.
- Second window open on the **Employer** tab (same or another account).
- Extension pinned.
- A demo job post open in a tab (e.g. the employer's application page or any careers page).

---

### 0:00 — Hook

> "Job hunting means pasting your CV into a dozen AI tools. Soarli does the matching **on your laptop**. Your CV never leaves it, and the cloud only sees what you approve."

Show the **New positions** feed with cards already scored.

### 0:20 — Live feed, LOCAL scoring, Wi-Fi off

- Point at a card line by line:
  - 💼 title and **company** · location
  - "Posted ~5 min ago. Senior track fits…"
  - 🧩 Missing, ✍️ CV tip
  - 👤 HR contact (taken from the post)
  - 💬 LinkedIn message → **Copy**
  - 🎯 **Match 82% LOCAL** (hover: "Gemini Nano on this device")
- Open "filtered out on-device": a German-C1 job and a fixed-term job were dropped by the dealbreakers. Both are LOCAL.
- **Turn Wi-Fi off.** The header pill shows "Offline · local only".
- Paste a new job via **+ Add a job**. It's parsed and scored again with the **LOCAL** badge, which shows parsing, fit and dealbreakers still work offline.
- Turn Wi-Fi back on.

### 1:00 — Research company → privacy preview → CLOUD grounded briefing

- Click the **company name** on a card. The **"This is all the cloud sees"** modal opens and shows exactly the company and role, with no CV and no profile.
- Click **Send**. A **CLOUD** briefing arrives with Grounding with Google Search: sources plus the Google Search suggestions chip.
- Optional: **Compare top jobs ☁️**. The preview shows the anonymized profile ("7+ yrs Data & Product Analytics; SQL, BigQuery, Python…; Berlin"), with no name and no salary.

### 1:40 — Application form → Applied → tracker → interview stage

- On the top card, click **📝 Application form** (it opens the employer's form). Caption: "We never submit for you."
- Click **✅ Applied**. Toast: "Moved to My applications".
- Open **My applications**. It's the Memoway tracker: stats, filters, the same card and the applied date.
- Go to **Add → Add step**, name it "HR screen", set a date and time, paste a Meet link, add a follow-up task, then **Done**. The roadmap shows *Applied → HR screen*.
- Then **Add → Change status → Interviewing**.

With Mira's demo applications loaded, ask Soarli **“What should I improve based on my rejections?”** Choose **All history**, **Last 30 days**, or **Last week** (by application date). All history shows why three low matches averaging 20% are set aside, where Snowflake recurs in stronger matches, and which skills showed up in applications that reached interviews. This comparison uses the signed-in user's saved tracker cards; it still works without Relate or Gemini.

### 2:10 — Employer post appears live

- In the second window, open **Employer**: fill in the title, JD and application form URL, then click **JD quality hints ☁️**. Inclusive-language tips come back (CLOUD; no candidate data).
- Click **Publish**. In the candidate window the job pops in at the top with the **new** badge and a toast, then gets scored **LOCAL** a moment later.
- Extension: on a job page, click the Soarli icon, then **This page → Analyze this page**. The same card appears, with **Add to tracker**.

### 2:30 — Architecture slide

Use the mermaid diagram from the README. Points to make:

- **Firebase AI Logic hybrid:**
  - `PREFER_ON_DEVICE` for parsing
  - `ONLY_ON_DEVICE` for fit
  - cloud with Grounding for research
  - `inferenceSource` drives the LOCAL/CLOUD badges
- **Privacy router:** an anonymized profile built on-device, a leak check, and a preview the user must approve.
- **Relate:** local OPFS graph for evidence-based Insights; Manager **read from graph** / **wrote to graph**; notes never go to cloud Gemini.
- **Firebase services:**
  - Firestore `onSnapshot` for the live feed
  - Remote Config for thresholds and models
  - App Check in front of AI Logic
  - Auth
  - Hosting for the web app and the extension zip
  - an hourly ingest function (≥ 60 min, official feeds only, no LinkedIn/XING scraping)

### 2:50 — Tagline

> "**Soarli — your CV stays home. The AI comes to it.**"
