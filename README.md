# Soarli — a private-by-default AI job copilot

<p align="center">
  <img src="docs/screenshots/soarli_header.jpg" alt="Soarli — Private AI Job Copilot powered by Relate by Neo4j" width="720" />
</p>

Soarli is a private job copilot; **Relate** is its on-device shared memory so agents ground answers in your applications and rejections — not guesses. [Demo video](https://www.youtube.com/watch?v=B517EgWMdzM).

<p align="center">
  <a href="https://www.youtube.com/watch?v=B517EgWMdzM"><img src="https://img.youtube.com/vi/B517EgWMdzM/hqdefault.jpg" alt="Soarli demo video" width="420" /></a>
</p>

## Screenshots

<p align="center">
  <img src="docs/screenshots/soarli-chat.png" alt="Soarli chat — industry advice from the local graph" width="32%" />
  <img src="docs/screenshots/my-applications.png" alt="My applications tracker" width="32%" />
  <img src="docs/screenshots/learn-next.png" alt="Learn next from Patterns" width="32%" />
</p>

<p align="center">
  <em>Chat · My applications · Learn next</em>
</p>

Soarli finds new jobs from official company feeds and scores each one against your CV **on your device** with Gemini Nano. It only uses the cloud for work that needs it (company research with Google Search, comparing many jobs, interview prep), and **you see exactly what the cloud gets before anything is sent**.

It's one Firebase project with two clients that share the same UI package:

- **Web app** (Firebase Hosting): live "New positions" feed, "My applications" tracker, Settings, and a minimal Employer page.
- **Chrome extension** (Manifest V3 side panel): everything above, plus **Analyze this page** for a job post you're viewing (LinkedIn, XING, StepStone, any careers page). The page is read only when you click.

Built for the Firebase **#BuildHybridAI** hackathon (2026) with the [Firebase AI Logic Web SDK hybrid inference](https://firebase.google.com/docs/ai-logic/hybrid/get-started).

## Use case

Job seekers accumulate applications and rejections but rarely see patterns across them. Soarli tracks every application on-device and uses a Relate property graph so the Manager can answer “what went wrong?”, “where should I focus?”, and “what should I learn next?” from linked evidence — not from a single rejection or a cloud classifier.

Relationships that matter: **User → Application → Rejection**, **Insight → SUPPORTED_BY → Rejection** (and ABOUT stage / skill / topic), industries and role families on applications, and **Course → TEACHES → Skill/Weakness** for learning next.

## What it does

**Live "New positions" feed.** Firestore `onSnapshot` on `jobs/`, newest first, with a "new" badge and a toast when a job arrives. Jobs come from:

- An hourly scheduled Cloud Function (`functions/src/ingest/`) that polls official public feeds. The interval is read from Remote Config, defaults to 60 minutes, and is clamped so it never runs more often. Supported feeds:
  - Greenhouse (`boards-api.greenhouse.io/v1/boards/{company}/jobs?content=true`)
  - Lever (`api.lever.co/v0/postings/{company}?mode=json`)
  - Personio (`{company}.jobs.personio.de/xml`)
  - any RSS or Atom feed you add
- A starter list of German tech companies (N26, GetYourGuide, Contentful, Celonis, Trade Republic, ResearchGate, FINN, Personio and more), plus fictional demo jobs in `demo/jobs_seed.json`.
- Your own actions: paste a link or a job description, or use "Analyze this page" in the extension.
- Employers posting through the Employer page.

**LinkedIn and XING are never polled or scraped.** Jobs from them enter only when you act.

**Job card.**

```text
💼 Senior Product Analyst – Logistics            ← links to the post
**Kranich Delivery** · Berlin
Posted ~5 min ago. Senior track fits: SQL, BigQuery, Python. English role.
🧩 Missing: A/B testing at marketplace scale
✍️ CV tip: Lead with the delivery-reliability KPI work …
👤 HR contact: Jana Vogel – Senior Talent Acquisition Partner – linkedin.com/in/…   (only if it's on the post)
💬 LinkedIn message: “Hi Jana, …”  [Copy]        (written on-device, in the posting's language)
🎯 Match: 82% LOCAL
📝 Application form
Apply yourself on the platform. We never submit applications for you.
[✅ Applied]  [❌ Not for me]
```

- **✅ Applied** moves the job into **My applications** with status Applied and today's date.
- **❌ Not for me** hides the job and asks for an optional one-line reason. The reason stays on your device and feeds into future on-device matching.
- The 👤 HR contact line only appears if the name is literally in the posting text. A first name alone is accepted only together with a LinkedIn profile URL. The model's output is checked against the source text, so no person is ever invented.

**Your CV and preferences never leave the device.** That covers the CV, salary floor, visa status and dealbreakers, which live in IndexedDB (web) or `chrome.storage.local` (extension), never in Firestore. The Firestore rules also reject `cvText`/`prefs` fields.

**Employer side (minimal).** One form: company, title, job description, salary band, location, contract type and application form URL.

- Publishing writes to `jobs/`, and the job appears live in candidate feeds.
- **JD quality hints** run in the cloud and check clarity and inclusive language.
- **No AI ranking of candidates** (that's an EU AI Act high-risk use).
- Optional **Direct apply**: candidates send only what they choose (a note, a contact line, optionally their CV), and the employer sees the applications in arrival order.



## Architecture

Soarli is a **Manager + specialists** multi-agent system. You only talk to the Manager (“Soarli”). It routes to **one** specialist, optionally runs Manager-planned follow-ups, and composes the answer. Specialists never call each other; they share context through Firestore (emulator) **and** a local **Relate** graph (browser OPFS / Node markdown store).

**Natural-language understanding is on-device:** scored rules from an intent registry → Gemini Nano (`ONLY_ON_DEVICE`) → one clarifying question with chips when still unclear.
Follow-ups like “and the second one?” or “yes do it” resolve against conversation focus before routing.
No cloud classifier; notes, CV, and rejection text never leave the device for routing.
See [`.agents/skills/soarli-natural-language/SKILL.md`](.agents/skills/soarli-natural-language/SKILL.md).

```mermaid
flowchart TB
  User([You]) --> Manager["Soarli (Manager)<br/>route · read/write graph · compose"]
  Manager --> Scout["Job Scout"]
  Manager --> Tracker["Tracker"]
  Manager --> Follow["Follow-up"]
  Manager --> Interview["Interview Coach"]
  Manager --> Writer["Writer"]
  Manager --> Learn["Learning Coach"]
  Manager --> Opt["Optimizer"]
  Scout & Tracker & Follow & Interview & Writer & Learn & Opt --> Store[("Firestore emulator<br/>agent docs · applications")]
  Manager <--> Graph[("Relate local graph<br/>OPFS / relate-store<br/>Insights · evidence · courses")]
  Store -. mirror apps .-> Graph
```




| Specialist          | What it does                                                                                                                                                                                   |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Job Scout**       | Ranks jobs for your CV; CV tips that only reword what’s already there (never invents experience).                                                                                              |
| **Tracker**         | My applications: statuses, dates, CV version, documents; **archive** instead of delete; duplicate/repost warnings.                                                                             |
| **Follow-up**       | Finds stale applications and proposes when/how to follow up; drafting goes back via the Manager to the Writer.                                                                                 |
| **Interview Coach** | On **rejected** applications: reads roadmap stage + step notes (CV screen / HR / technical / behavioural) and coaches from that — no separate Coach tab. Notes stay on-device (Nano or rules). |
| **Writer**          | Cover letters, recruiter replies, follow-up emails, form answers in your style.                                                                                                                |
| **Learning Coach**  | Real, URL-verified courses/docs/videos for stored weaknesses and graph Patterns (prefer free providers).                                                                                       |
| **Optimizer**       | Scores pasted replies, suggests improvements + an improved version; tracks recurring gaps.                                                                                                     |




## How it uses Relate

- **Mode:** directory. The demo graph is committed as the markdown directory `relate-store/`. In the browser, the app keeps each user's graph in persistent browser storage (OPFS, `opfs://soarli`) and falls back to memory only if OPFS can't be opened.
- **Why this mode:** a directory keeps the demo graph inspectable in the repo and with the `relate` CLI, and OPFS keeps personal data on the user's device between visits.
- **What the graph models:** applications, jobs, companies, industries, roles, skills, stages, rejections, interview notes, insights and courses, linked so insights point to the rejections that support them.

Built on Soarli (**#BuildHybridAI**). Relate hackathon work starts after commit `e1b7f32` (graph module from `3ef27e1` onward).

**Context, connected:** applications, rejections, stages, skills, courses, and **Insights** live in a property graph. The Manager traces **read from graph** / **wrote to graph** with the Cypher statement name.

**Evidence rule (never invent a reason from one rejection):**


| Evidence                                        | Insight level        |
| ----------------------------------------------- | -------------------- |
| 1 rejection                                     | **Observation**      |
| 2 sharing stage / role / industry / gap / topic | **Possible pattern** |
| 3+, or 2 + corroborating interview notes        | **Pattern**          |


**Privacy:** notes, rejection texts, and insights never leave the device and are never shared. Real user graphs only in browser **OPFS** (`opfs://soarli`) or a gitignored local path; only the fictional `relate-store/` Mira demo is committed. Interview notes / rejection analysis: **Gemini Nano only** (else local rules + tell the user) — never silent cloud. No telemetry from the graph layer. **Settings → Local graph → Delete my graph** wipes Relate only (Firestore untouched).

**Tracker ↔ graph lockstep:** every My applications save (UI or Tracker chat) upserts Firestore and mirrors into Relate when OPFS is open, so new applications become graph nodes without waiting for a later chat turn.

```mermaid
flowchart LR
  Apps[Applications] --> Rej[Rejections]
  Rej --> Ins[Insights]
  Ins -->|ABOUT| StageOrGap[Stage / Topic / Weakness]
  Ins -->|SUPPORTED_BY| Rej
  Course[Courses] -->|TEACHES| SkillOrGap[Skill / Weakness]
  User[User] -->|APPLIED_TO| Apps
```



**Example questions (after Load demo data — tracker and graph stay in sync):**

- “What went wrong?” → Insights with level + evidence counts  
- “Where should I focus?” → stage reach by industry / role family  
- “What should I learn next?” → courses under Patterns  
- Application detail → **What Soarli sees** (Observation / Possible pattern / Pattern badges)

```mermaid
flowchart LR
  subgraph Device["Your device (Chrome 139+)"]
    direction TB
    UI["packages/ui<br/>React UI (web + side panel)"]
    Core["packages/core<br/>privacyRouter · agents · parsing · scoring"]
    Nano["Gemini Nano<br/>(Prompt API)"]
    Local[("IndexedDB / chrome.storage.local<br/>CV · preferences · analyses · dismissals")]
    UI --> Core
    Core -- "ONLY_ON_DEVICE / PREFER_ON_DEVICE" --> Nano
    UI --- Local
  end

  subgraph Firebase["Firebase (local: Emulator Suite)"]
    direction TB
    AIL["Firebase AI Logic<br/>(Gemini Developer API)"]
    FS[("Cloud Firestore<br/>jobs/ · feeds/ · users/{uid}/…")]
    RC["Remote Config<br/>routing thresholds · models · ingest interval"]
    AC["App Check"]
    Auth["Auth"]
    Fn["Cloud Function ingestJobs<br/>(hourly, ≥ 60 min)"]
  end

  Feeds["Greenhouse · Lever · Personio · RSS"]
  Search["Grounding with Google Search"]

  Core -- "anonymized profile, after the privacy preview" --> AIL
  AIL --> Search
  UI <-- "onSnapshot" --> FS
  UI --> RC
  UI --> Auth
  AC -. protects .-> AIL
  Fn --> Feeds
  Fn --> FS
  Fn --> RC
```





## Where the data lives

- **Demo (in the repo):** `relate-store/` — fictional Mira Beispiel (~30 applications), plus `relate-store/.relate/manifest.json` and `schema/schema.cypher` so a fresh clone opens with Relate without re-seeding.
- **Real users (browser):** OPFS at `opfs://soarli`. Survives closing the app; **Settings → Local graph + demo tracker → Storage** shows “On this device (OPFS)”. Never committed.

Inspect the committed demo:

```bash
relate query 'MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n ORDER BY n DESC' -d ./relate-store
relate query 'MATCH (i:Insight) RETURN i.level, i.evidenceCount, i.text ORDER BY i.evidenceCount DESC' -d ./relate-store
relate query 'MATCH (i:Insight)-[:SUPPORTED_BY]->(r:Rejection) RETURN count(r) AS links' -d ./relate-store
```



## Setup and run

**Prerequisites:** Node 20+, Chrome 139+ for Gemini Nano (optional; local rules work without it), Java 21 for the Firestore emulator (`brew install openjdk@21`).

```bash
npm install --legacy-peer-deps          # npm 10 workspace peer bug; plain install may fail
cp .env.example .env.local              # placeholder values are enough for the emulators
npm run seed:relate                     # optional: refresh Mira markdown vault (already committed)
relate query 'MATCH (i:Insight) RETURN i.level, i.text, i.evidenceCount LIMIT 10' -d ./relate-store
npm run relate:copy-wasm                # optional public/ copy; Vite also loads @relate/relate-wasm
npm run dev:local                       # Emulator Suite + web app on http://localhost:5173
```

`dev:local` runs the Auth, Firestore and Functions emulators (project `soarli-neo4j-local`, Emulator UI on [http://127.0.0.1:4000](http://127.0.0.1:4000)) and connects the app to them when `VITE_USE_EMULATORS=true`.

Then in the app: sign in → **Settings → Use demo CV** → **Settings → Load demo data** (My applications + OPFS graph).

```bash
npm test
npm run typecheck
```

**Your own Firebase project** (optional, instead of the emulators):

```bash
npx -y firebase-tools@latest login
npx -y firebase-tools@latest use --add                    # pick your project
npx -y firebase-tools@latest init ailogic                 # provisions Firebase AI Logic (Gemini Developer API)
npx -y firebase-tools@latest apps:sdkconfig WEB           # copy the values into .env.local, set VITE_USE_EMULATORS=false
npx -y firebase-tools@latest deploy --only firestore,remoteconfig
```

In the Firebase console:

- **Authentication:** enable Email/Password and Anonymous.
- **App Check:**
  - Hosted web app: create a reCAPTCHA Enterprise score key for your Hosting domains (`gcloud recaptcha keys create --web --integration-type=score --domains=…`), register it for the web app under *App Check → Apps*, and set it as `VITE_RECAPTCHA_ENTERPRISE_KEY`.
  - Local dev and the extension: add a debug token under *App Check → Apps → Manage debug tokens* and set it as `VITE_APPCHECK_DEBUG_TOKEN` in `.env.local`. It is gitignored; never commit it. Production web builds and the public extension zip don't include it.
  - Enforce App Check for **Firebase AI Logic**.

**Seed the demo** (creates the demo user, company feeds and fictional jobs):

```bash
npm run seed                # add what's missing
npm run seed -- --fresh     # re-date demo jobs to "just now" before recording
```

**Ingest:**

- **Locally:** run `npm run ingest:local` while the emulators are up. It's the same code as the scheduled `ingestJobs` function, writing as the demo user, and it also respects the 60-minute minimum.
- **Your own project on the Blaze plan:** deploying `ingestJobs` with `firebase deploy --only functions` runs it every 60 minutes in `europe-west3`.

**Chrome extension:**

```bash
npm run build                # builds web + extension, zips the extension into apps/web/dist
```

Then load it in Chrome:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** → `apps/extension/dist`.
3. Pin Soarli, open a job post, click the Soarli icon (or press `Alt+Shift+J`), then **This page → Analyze this page**.

The extension asks for these permissions:

- `activeTab`: read the current tab only after you click the icon or press the shortcut.
- `scripting`: required by Chrome to run the one-off text capture under `activeTab`.
- `sidePanel`: the UI.
- `storage`: your CV and preferences, kept on the device.

There are no host permissions and no content scripts, so it reads nothing in the background.

The extension uses `firebase/auth/web-extension` and the App Check debug provider, because MV3 doesn't allow loading the reCAPTCHA script. Your local build (`apps/extension/dist`) uses `VITE_APPCHECK_DEBUG_TOKEN` from `.env.local`. The downloadable zip has no token; on first run it logs a generated debug token in the side panel console, which the project owner registers in App Check.

## Hybrid routing

All routing lives in `packages/core/src/privacyRouter.ts` (the `ROUTES` table). Every AI result carries a **LOCAL** or **CLOUD** badge based on which model *actually* answered (`response.inferenceSource`), not on which one was requested.


| Task                                     | Where                           | Notes                                                                                                                                                                                       |
| ---------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parse JD → JSON                          | `PREFER_ON_DEVICE`, JSON schema | On-device `responseConstraint` / cloud `responseSchema`. Cloud fallback only after a one-time opt-in, and only the public posting text. Without opt-in: `ONLY_ON_DEVICE`, then local rules. |
| Fit + gaps                               | on-device only                  | `ONLY_ON_DEVICE`. A result that comes back from the cloud is discarded. Without Nano: deterministic local scoring.                                                                          |
| Dealbreakers                             | on-device only                  | Pure rules in `dealbreakers.ts`: salary floor, contract, visa, German level, city/remote.                                                                                                   |
| CV import                                | local                           | pdf.js text extraction in the browser, then Gemini Nano extracts the profile facts.                                                                                                         |
| Draft LinkedIn message                   | on-device first                 | Written alongside fit. "Redraft in cloud" uses only the anonymized profile.                                                                                                                 |
| Company research                         | cloud                           | Grounding with Google Search. Sends the company and role only. Sources and Search suggestions are shown.                                                                                    |
| Compare 10+ jobs / interview prep chat   | cloud                           | Anonymized profile only.                                                                                                                                                                    |
| Employer JD quality / inclusive language | cloud                           | No candidate data involved.                                                                                                                                                                 |


Before **any** cloud call, `buildCloudPreview()` builds the exact prompt and the UI shows **"This is all the cloud sees"**. Nothing is sent unless you approve. `findLeaks()`/`assertCloudSafe()` block a request that would include an email, phone number, URL, your name, a verbatim CV line, your salary floor or your visa status.

**Offline:** parsing, fit and dealbreakers keep working (Gemini Nano, or local rules), and cloud buttons explain that they need a connection.

**Remote Config** (`remoteconfig.template.json`) holds the thresholds:

- `maxOnDeviceJdChars`
- `fitExcerptChars`, which accounts for the 9,216-token on-device limit
- `minMatchScore`
- `ingestIntervalMinutes`, which is clamped to at least 60
- `cloudModel` (default `gemini-3.5-flash-lite`)
- `researchModel` (default `gemini-3.8-flash`, used for grounding)



## Chrome setup for Gemini Nano

1. Use **Chrome 139+** on desktop (Windows 10/11, macOS 13+, Linux or ChromeOS on a Chromebook Plus). You need at least 22 GB of free disk space and either a GPU with more than 4 GB of VRAM or 16 GB of RAM with 4+ CPU cores.
2. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, and relaunch.
3. Open the app and click anywhere. The SDK may only start the model download after a user gesture (`initializeDeviceModel`). The header pill changes from "Enable Gemini Nano" to "Downloading Nano …%" and then "Gemini Nano ready".
4. To check: `chrome://on-device-internals` → Model Status. In DevTools, `await LanguageModel.availability()` should return `"available"`.

Without Nano, every on-device task falls back to deterministic local rules, which are still labelled **LOCAL**.

## Demo credentials

The sign-in screen has **Use the demo account** when `VITE_DEMO_EMAIL`/`VITE_DEMO_PASSWORD` are set in `.env.local`. `npm run seed` creates that user in the Auth emulator.

**Continue as guest** (anonymous auth) also works. The demo CV is fictional: `demo/cv_demo.txt` ("Mira Beispiel"). Use **Settings → Use demo CV**.

## Repository layout

```text
apps/web          Vite + React web app (Firebase Hosting)
apps/extension    MV3 side panel extension (same UI)
packages/core     Pure TypeScript: privacyRouter, parsing, scoring, dealbreakers, schemas, prompts, tracker model, JobSource plugins
packages/ui       Shared React UI, Firebase services, FirebaseRunner (AI Logic hybrid), applications tracker
functions         Scheduled ingest (Cloud Functions v2)
scripts           seed, local ingest, icon generator
demo              Fictional CV and demo jobs
```

**Adding a job source** doesn't touch the feed, card or tracker. You either register a `JobSource` (`id`, `name`, `icon`, `fetchNewJobs()`, `parseJob()`) in `packages/core/src/sources/registry.ts`, or add a platform in **Settings → Job platforms** (name, icon, domains).

## Built during the contest

Everything in this repository was written during the #BuildHybridAI contest period (November 2026):

- the monorepo and Firebase setup
- `packages/core` (privacy router, schemas, local parsing/scoring fallbacks, source plugins, tracker model) and its tests
- the shared UI
- the AI Logic hybrid runner
- the extension
- the ingest function
- the seed scripts



## License

[Apache-2.0](LICENSE)