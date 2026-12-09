import {
  buildAnonymizedProfile,
  citiesForCountries,
  countryCodes,
  DEFAULT_PREFERENCES,
  extractFacts,
  hashString,
  SEARCH_COUNTRIES,
  SEED_FEEDS,
  buildMiraApplications,
  importApplicationsFromGraph,
  slug,
  type CompanySize,
  type FeedType,
  type Gender,
  type GermanLevel,
  type LanguageSkill,
  type Preferences,
  type RemotePreference,
} from "@soarli/core";
import { useState } from "react";
import demoCv from "../../../../demo/cv_demo.txt?raw";
import { approveCloudParse } from "../services/cloud.ts";
import { extractCvText } from "../services/cvImport.ts";
import { addFeed, saveApplication, setFeedSubscription, type FeedDoc } from "../services/data.ts";
import { EMPTY_PROFILE } from "../services/profile.ts";
import { useGraphOptional } from "../state/GraphProvider.tsx";
import { useSoarli } from "../state/SoarliProvider.tsx";
import { WhereBadge } from "./Badge.tsx";

/** Preferences of the fictional demo candidate (demo/cv_demo.txt). */
const DEMO_PREFS: Preferences = {
  ...DEFAULT_PREFERENCES,
  salaryFloor: 65000,
  permanentOnly: true,
  needsVisaSponsorship: false,
  germanLevel: "B1",
  languages: [{ code: "de", level: "B1" }, { code: "en", level: "C1" }],
  countries: ["DE"],
  cities: ["Berlin"],
  remotePreference: "ok",
  remoteOk: true,
  gender: "woman",
};

const CEFR: GermanLevel[] = ["A1", "A2", "B1", "B2", "C1", "C2", "native"];
const ALL_EUROPE_CODES = countryCodes();
const ALL_EUROPE_VALUE = "__all_europe__";

const LANGUAGE_OPTIONS: { code: string; label: string }[] = [
  { code: "en", label: "English" },
  { code: "de", label: "German" },
  { code: "fr", label: "French" },
  { code: "es", label: "Spanish" },
  { code: "it", label: "Italian" },
  { code: "nl", label: "Dutch" },
  { code: "pt", label: "Portuguese" },
  { code: "pl", label: "Polish" },
  { code: "sv", label: "Swedish" },
  { code: "da", label: "Danish" },
  { code: "no", label: "Norwegian" },
  { code: "fi", label: "Finnish" },
  { code: "cs", label: "Czech" },
  { code: "uk", label: "Ukrainian" },
  { code: "ru", label: "Russian" },
  { code: "tr", label: "Turkish" },
  { code: "ar", label: "Arabic" },
  { code: "zh", label: "Chinese" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
];

const GENDERS: { value: Gender; label: string }[] = [
  { value: "unspecified", label: "Prefer not to say" },
  { value: "woman", label: "Woman" },
  { value: "man", label: "Man" },
  { value: "nonbinary", label: "Non-binary" },
];
const COMPANY_SIZES: { value: CompanySize; label: string }[] = [
  { value: "startup", label: "Startup" },
  { value: "smb", label: "Small / SMB" },
  { value: "mid", label: "Mid-size" },
  { value: "large", label: "Large / enterprise" },
];
const REMOTE_OPTS: { value: RemotePreference; label: string }[] = [
  { value: "ok", label: "Remote is fine" },
  { value: "only", label: "Remote only" },
  { value: "no", label: "On-site / hybrid only" },
];

function splitList(value: string): string[] {
  return value
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isAllEurope(countries: string[]): boolean {
  return ALL_EUROPE_CODES.length > 0 && ALL_EUROPE_CODES.every((c) => countries.includes(c));
}

function countryLabel(code: string): string {
  return SEARCH_COUNTRIES.find((c) => c.code === code)?.label ?? code;
}

function languageLabel(code: string): string {
  return LANGUAGE_OPTIONS.find((l) => l.code === code)?.label ?? code.toUpperCase();
}

function cefrLabel(level: GermanLevel): string {
  return level === "native" ? "Native" : level === "none" ? "—" : level;
}

function syncGermanLevel(languages: LanguageSkill[]): GermanLevel {
  return languages.find((l) => l.code.toLowerCase() === "de")?.level ?? "none";
}

export function SettingsView({ feeds }: { feeds: FeedDoc[] }) {
  return (
    <div className="jw-settings">
      <CvSection />
      <PrefsSection />
      <AiSection />
      <LocalGraphSection />
      <FeedsSection feeds={feeds} />
      <PlatformsSection />
      <DismissalsSection />
      <DangerSection />
    </div>
  );
}

function CvSection() {
  const ctx = useSoarli();
  const { profile, updateProfile, runner, device, toast } = ctx;
  const [busy, setBusy] = useState(false);

  async function importText(text: string, fileName: string, prefs?: Preferences) {
    if (text.trim().length < 50) return toast("That CV looks empty. Try another file.", "error");
    setBusy(true);
    try {
      const { facts, engine } = await extractFacts(text, device === "available" ? runner : null);
      await updateProfile({ cvText: text, cvFileName: fileName, facts, factsEngine: engine === "nano" ? "nano" : "rules", ...(prefs ? { prefs } : {}) });
      toast("CV imported. It stays on this device.", "success");
    } finally {
      setBusy(false);
    }
  }

  async function removeCv() {
    if (!profile.cvText) return;
    const label = profile.cvFileName || "your CV";
    if (!window.confirm(`Remove ${label} from this device? Match scores and CV tips will stop until you import another.`)) return;
    setBusy(true);
    try {
      await updateProfile({
        cvText: "",
        cvFileName: "",
        facts: null,
        factsEngine: null,
      });
      toast("CV removed from this device.", "success");
    } finally {
      setBusy(false);
    }
  }

  const anon = profile.facts ? buildAnonymizedProfile(profile.facts) : "";
  return (
    <section className="panel jw-settings-section jw-prefs">
      <header className="jw-prefs-head">
        <p className="jw-prefs-kicker">Private</p>
        <h2 className="panel-title">Your CV</h2>
        <p className="panel-desc">Read and analysed on this device only. Never stored in Firestore, never sent to the cloud.</p>
      </header>

      <div className="jw-pref-card jw-pref-card-wide" data-tone="yellow">
        <div className="jw-pref-card-head">
          <h3 className="jw-pref-card-title">Import</h3>
          <p className="jw-pref-card-hint">PDF or plain text. Facts stay on this device.</p>
        </div>
        {profile.cvText ? (
          <div className="jw-cv-current">
            <p className="field-hint jw-cv-current-meta">
              📄 {profile.cvFileName || "Imported CV"} · {profile.cvText.length.toLocaleString()} characters · facts by{" "}
              <WhereBadge where="LOCAL" engine={profile.factsEngine ?? "rules"} />
            </p>
            <button
              type="button"
              className="jw-cv-remove"
              disabled={busy}
              onClick={() => void removeCv()}
              aria-label="Remove CV"
              title="Remove CV"
            >
              ×
            </button>
          </div>
        ) : (
          <p className="field-hint">No CV yet.</p>
        )}
        <div className="form-actions jw-pref-actions">
          <label className="btn btn-primary btn-sm jw-file-btn">
            {busy ? "Reading…" : "Import PDF or .txt"}
            <input
              type="file"
              accept=".pdf,.txt,.md,application/pdf,text/plain"
              hidden
              disabled={busy}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) importText(await extractCvText(f), f.name);
              }}
            />
          </label>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => importText(demoCv, "cv_demo.txt (fictional)", DEMO_PREFS)}>
            Use demo CV &amp; preferences
          </button>
        </div>
        {anon && (
          <div className="jw-anon-preview">
            <span className="field-label">This is all the cloud ever sees about you</span>
            <pre className="jw-preview-text">{anon}</pre>
          </div>
        )}
      </div>
    </section>
  );
}

function PrefsSection() {
  const { profile, updateProfile } = useSoarli();
  const p = profile.prefs;
  const allEurope = isAllEurope(p.countries);
  const languages = p.languages ?? [];

  const set = (patch: Partial<Preferences>) =>
    updateProfile((prev) => {
      const next = { ...prev.prefs, ...patch };
      if (patch.remotePreference) next.remoteOk = patch.remotePreference !== "no";
      if (patch.languages) next.germanLevel = syncGermanLevel(patch.languages);
      return { ...prev, prefs: next };
    });

  const addCountry = (value: string) => {
    if (!value) return;
    if (value === ALL_EUROPE_VALUE) {
      set({ countries: [...ALL_EUROPE_CODES] });
      return;
    }
    if (allEurope) {
      set({ countries: [value] });
      return;
    }
    if (p.countries.includes(value)) return;
    set({ countries: [...p.countries, value] });
  };

  const removeCountry = (code: string) => {
    if (allEurope) {
      set({ countries: ["DE"] });
      return;
    }
    const countries = p.countries.filter((c) => c !== code);
    set({ countries: countries.length ? countries : ["DE"] });
  };

  const addLanguage = (code: string) => {
    if (!code || languages.some((l) => l.code === code)) return;
    set({ languages: [...languages, { code, level: "B2" }] });
  };

  const setLanguageLevel = (code: string, level: GermanLevel) => {
    set({
      languages: languages.map((l) => (l.code === code ? { ...l, level } : l)),
    });
  };

  const removeLanguage = (code: string) => {
    set({ languages: languages.filter((l) => l.code !== code) });
  };

  const toggleSize = (size: CompanySize) => {
    const has = p.companySizes.includes(size);
    set({ companySizes: has ? p.companySizes.filter((s) => s !== size) : [...p.companySizes, size] });
  };

  const addCity = (name: string) => {
    if (!name || p.cities.includes(name)) return;
    set({ cities: [...p.cities, name] });
  };

  const removeCity = (name: string) => {
    set({ cities: p.cities.filter((c) => c !== name) });
  };

  const availableCountries = SEARCH_COUNTRIES.filter((c) => allEurope || !p.countries.includes(c.code));
  const availableLanguages = LANGUAGE_OPTIONS.filter((l) => !languages.some((x) => x.code === l.code));
  const cityOptions = citiesForCountries(p.countries).filter((c) => !p.cities.includes(c.name));

  return (
    <section className="panel jw-settings-section jw-prefs">
      <header className="jw-prefs-head">
        <p className="jw-prefs-kicker">On this device</p>
        <h2 className="panel-title">Search preferences</h2>
        <p className="panel-desc">Tune where and how jobs are matched. Changes stay local and shape on-device scoring.</p>
      </header>

      <div className="jw-prefs-grid">
        <div className="jw-pref-card" data-tone="yellow">
          <div className="jw-pref-card-head">
            <h3 className="jw-pref-card-title">Countries</h3>
            <p className="jw-pref-card-hint">Pick from the list — selected ones show as tabs below.</p>
          </div>
          <label className="field jw-pref-add">
            <span className="field-label">Add country</span>
            <select
              className="input"
              value=""
              onChange={(e) => {
                addCountry(e.target.value);
                e.target.value = "";
              }}
            >
              <option value="" disabled>
                Choose…
              </option>
              {!allEurope && <option value={ALL_EUROPE_VALUE}>All Europe</option>}
              {availableCountries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <div className="jw-pref-chips" role="list" aria-label="Selected countries">
            {allEurope ? (
              <button type="button" className="jw-pref-chip is-europe" role="listitem" onClick={() => removeCountry("EU")}>
                <span>All Europe</span>
                <span className="jw-pref-chip-x" aria-hidden="true">
                  ×
                </span>
              </button>
            ) : (
              p.countries.map((code) => (
                <button key={code} type="button" className="jw-pref-chip" role="listitem" onClick={() => removeCountry(code)}>
                  <span>{countryLabel(code)}</span>
                  <span className="jw-pref-chip-x" aria-hidden="true">
                    ×
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="jw-pref-card" data-tone="blue">
          <div className="jw-pref-card-head">
            <h3 className="jw-pref-card-title">Cities</h3>
            <p className="jw-pref-card-hint">Pick from the list — empty means anywhere in your countries.</p>
          </div>
          <label className="field jw-pref-add">
            <span className="field-label">Add city</span>
            <select
              className="input"
              value=""
              disabled={!cityOptions.length}
              onChange={(e) => {
                addCity(e.target.value);
                e.target.value = "";
              }}
            >
              <option value="" disabled>
                {cityOptions.length ? "Choose…" : "All added"}
              </option>
              {cityOptions.map((c) => (
                <option key={`${c.country}-${c.name}`} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="jw-pref-chips" role="list" aria-label="Selected cities">
            {p.cities.length === 0 ? (
              <p className="field-hint">No city filter yet.</p>
            ) : (
              p.cities.map((name) => (
                <button key={name} type="button" className="jw-pref-chip" role="listitem" onClick={() => removeCity(name)}>
                  <span>{name}</span>
                  <span className="jw-pref-chip-x" aria-hidden="true">
                    ×
                  </span>
                </button>
              ))
            )}
          </div>
          <label className="field">
            <span className="field-label">Remote</span>
            <select className="input" value={p.remotePreference ?? "ok"} onChange={(e) => set({ remotePreference: e.target.value as RemotePreference })}>
              {REMOTE_OPTS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="jw-pref-card" data-tone="green">
          <div className="jw-pref-card-head">
            <h3 className="jw-pref-card-title">Languages</h3>
            <p className="jw-pref-card-hint">Add the languages you speak and set your level.</p>
          </div>
          <label className="field jw-pref-add">
            <span className="field-label">Add language</span>
            <select
              className="input"
              value=""
              disabled={!availableLanguages.length}
              onChange={(e) => {
                addLanguage(e.target.value);
                e.target.value = "";
              }}
            >
              <option value="" disabled>
                {availableLanguages.length ? "Choose…" : "All added"}
              </option>
              {availableLanguages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <div className="jw-pref-lang-list">
            {languages.length === 0 && <p className="field-hint">No languages yet — English &amp; German are common starters.</p>}
            {languages.map((lang) => (
              <div key={lang.code} className="jw-pref-lang-row">
                <span className="jw-pref-chip is-static">
                  <span>{languageLabel(lang.code)}</span>
                </span>
                <select className="input jw-pref-lang-level" value={lang.level === "none" ? "B2" : lang.level} onChange={(e) => setLanguageLevel(lang.code, e.target.value as GermanLevel)} aria-label={`${languageLabel(lang.code)} level`}>
                  {CEFR.map((g) => (
                    <option key={g} value={g}>
                      {cefrLabel(g)}
                    </option>
                  ))}
                </select>
                <button type="button" className="jw-pref-chip-remove" onClick={() => removeLanguage(lang.code)} aria-label={`Remove ${languageLabel(lang.code)}`}>
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="jw-pref-card" data-tone="pink">
          <div className="jw-pref-card-head">
            <h3 className="jw-pref-card-title">Salary</h3>
            <p className="jw-pref-card-hint">Yearly gross in euros. 0 = no limit.</p>
          </div>
          <div className="form-row">
            <label className="field">
              <span className="field-label">Floor (€/year)</span>
              <input className="input" type="number" min={0} step={1000} value={p.salaryFloor || ""} placeholder="0" onChange={(e) => set({ salaryFloor: Number(e.target.value) || 0 })} />
            </label>
            <label className="field">
              <span className="field-label">Ceiling (€/year)</span>
              <input className="input" type="number" min={0} step={1000} value={p.salaryCeiling || ""} placeholder="0" onChange={(e) => set({ salaryCeiling: Number(e.target.value) || 0 })} />
            </label>
          </div>
        </div>
      </div>

      <div className="jw-pref-card jw-pref-card-wide" data-tone="yellow">
        <div className="jw-pref-card-head">
          <h3 className="jw-pref-card-title">Company size</h3>
          <p className="jw-pref-card-hint">Optional. Leave empty for any size.</p>
        </div>
        <div className="jw-pref-chips is-toggle">
          {COMPANY_SIZES.map((s) => {
            const on = p.companySizes.includes(s.value);
            return (
              <button key={s.value} type="button" className={`jw-pref-chip${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => toggleSize(s.value)}>
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="jw-prefs-grid jw-prefs-grid-2">
        <div className="jw-pref-card" data-tone="blue">
          <div className="jw-pref-card-head">
            <h3 className="jw-pref-card-title">Include companies</h3>
            <p className="jw-pref-card-hint">Optional allow-list. Empty = no filter.</p>
          </div>
          <textarea className="input textarea" rows={2} value={p.companiesInclude.join(", ")} onChange={(e) => set({ companiesInclude: splitList(e.target.value) })} placeholder="e.g. Zalando, Shopify" />
        </div>
        <div className="jw-pref-card" data-tone="pink">
          <div className="jw-pref-card-head">
            <h3 className="jw-pref-card-title">Exclude companies</h3>
            <p className="jw-pref-card-hint">Always hide these names.</p>
          </div>
          <textarea className="input textarea" rows={2} value={p.companiesExclude.join(", ")} onChange={(e) => set({ companiesExclude: splitList(e.target.value) })} placeholder="e.g. Amazon, Meta" />
        </div>
      </div>

      <div className="jw-pref-card jw-pref-card-wide" data-tone="green">
        <div className="jw-pref-card-head">
          <h3 className="jw-pref-card-title">More</h3>
        </div>
        <div className="jw-prefs-more">
          <label className="field">
            <span className="field-label">How should Soarli address you?</span>
            <select className="input" value={p.gender ?? "unspecified"} onChange={(e) => set({ gender: e.target.value as Gender })}>
              {GENDERS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
          <label className="checkbox-field jw-pref-check">
            <input type="checkbox" checked={p.permanentOnly} onChange={(e) => set({ permanentOnly: e.target.checked })} />
            <span>Permanent contracts only</span>
          </label>
          <label className="checkbox-field jw-pref-check">
            <input type="checkbox" checked={p.needsVisaSponsorship} onChange={(e) => set({ needsVisaSponsorship: e.target.checked })} />
            <span>I need visa sponsorship</span>
          </label>
        </div>
      </div>
    </section>
  );
}

function AiSection() {
  const ctx = useSoarli();
  const { device, downloadProgress, enableDevice, profile, updateProfile } = ctx;
  const label: Record<string, string> = {
    available: "Gemini Nano is ready on this device.",
    downloadable: "Gemini Nano can be downloaded. Click “Enable” to start.",
    downloading: "Gemini Nano is downloading…",
    unavailable: "Gemini Nano isn't available in this browser. Local rules are used instead.",
    "no-api": "This browser has no Prompt API. Use Chrome 139+ on desktop (see README). Local rules are used instead.",
  };
  const statusTone = device === "available" ? "green" : device === "downloading" || device === "downloadable" ? "yellow" : "pink";
  return (
    <section className="panel jw-settings-section jw-prefs">
      <header className="jw-prefs-head">
        <p className="jw-prefs-kicker">Local first</p>
        <h2 className="panel-title">On-device AI</h2>
        <p className="panel-desc">Gemini Nano runs in the browser when available. Fit scoring and dealbreakers always stay on this device.</p>
      </header>

      <div className="jw-prefs-grid">
        <div className="jw-pref-card" data-tone={statusTone}>
          <div className="jw-pref-card-head">
            <h3 className="jw-pref-card-title">Gemini Nano</h3>
            <p className="jw-pref-card-hint">
              {label[device]} {downloadProgress != null && downloadProgress < 1 ? `(${Math.round(downloadProgress * 100)}%)` : ""}
            </p>
          </div>
          <div className="jw-pref-chips">
            <span className={`jw-pref-chip is-static${device === "available" ? " is-on" : ""}`}>
              <span>{device === "available" ? "Ready" : device === "downloading" ? "Downloading" : device === "downloadable" ? "Available to install" : "Unavailable"}</span>
            </span>
          </div>
          {(device === "downloadable" || device === "downloading") && (
            <button type="button" className="btn btn-primary btn-sm" onClick={enableDevice}>
              Enable Gemini Nano
            </button>
          )}
        </div>

        <div className="jw-pref-card" data-tone="blue">
          <div className="jw-pref-card-head">
            <h3 className="jw-pref-card-title">Cloud fallback</h3>
            <p className="jw-pref-card-hint">Optional. Only public job text — never your CV.</p>
          </div>
          <label className="checkbox-field jw-pref-check">
            <input
              type="checkbox"
              checked={profile.allowCloudParse}
              onChange={async (e) => {
                if (!e.target.checked) return updateProfile({ allowCloudParse: false });
                if (await approveCloudParse(ctx)) updateProfile({ allowCloudParse: true });
              }}
            />
            <span>When Nano isn’t available, parse public job posts in the cloud</span>
          </label>
          {ctx.services.platform === "web" && (
            <p className="field-hint">
              Chrome extension: <a href="/soarli-extension.zip">download</a>, unzip, then load unpacked at chrome://extensions.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function LocalGraphSection() {
  const graph = useGraphOptional();
  const { toast, user, profile, services } = useSoarli();
  if (!graph) return null;

  const modeLabel =
    graph.mode === "opfs"
      ? "On this device (OPFS)"
      : graph.mode === "memory"
        ? "In-memory (lost on refresh)"
        : graph.mode === "loading"
          ? "Opening…"
          : "Unavailable in this browser";

  return (
    <section className="panel jw-settings-section jw-prefs">
      <header className="jw-prefs-head">
        <p className="jw-prefs-kicker">Private</p>
        <h2 className="panel-title">Local graph + demo tracker</h2>
        <p className="panel-desc">
          <strong>Load demo data</strong> fills My applications and rebuilds the local OPFS graph. <strong>Import from graph</strong> copies Application nodes already in OPFS into My applications (Mira demo ids get full steps/notes). Neo4j Browser on <code>relate-store</code> is a separate CLI store — use Load demo to put that story into the app.
        </p>
      </header>

      <div className="jw-pref-card jw-pref-card-wide" data-tone="blue">
        <div className="jw-pref-card-head">
          <h3 className="jw-pref-card-title">Storage</h3>
          <p className="jw-pref-card-hint">{modeLabel}</p>
        </div>
        <div className="form-actions jw-pref-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={graph.busy || graph.mode === "unavailable" || graph.mode === "loading" || !user}
            onClick={async () => {
              if (!user?.uid) return toast("Sign in first.", "error");
              if (
                !confirm(
                  "Load Mira’s demo into My applications (~30 apps) and the local graph?\n\nDemo rows are upserted by id; your other applications (e.g. Siemens) stay. Insights stay on this device only.",
                )
              ) {
                return;
              }
              try {
                const apps = buildMiraApplications();
                for (const app of apps) await saveApplication(services.db, user.uid, app);
                const r = await graph.loadDemo({
                  userId: user.uid,
                  userName: (profile as { displayName?: string } | null)?.displayName || user.email || "Mira Beispiel",
                });
                toast(
                  `Demo ready: ${apps.length} applications in My applications, ${r.insights} insights in the local graph. Open My applications to browse them.`,
                  "success",
                );
              } catch (e) {
                toast(e instanceof Error ? e.message : "Could not load demo.", "error");
              }
            }}
          >
            {graph.busy ? "Working…" : "Load demo data"}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={graph.busy || graph.mode === "unavailable" || graph.mode === "loading" || !user || !graph.graph}
            onClick={async () => {
              if (!user?.uid || !graph.graph) return toast("Sign in and wait for the local graph to open.", "error");
              try {
                const apps = await importApplicationsFromGraph(graph.graph);
                if (!apps.length) {
                  toast("No Application nodes in the browser graph yet. Use Load demo data first (Neo4j Browser on relate-store is a different store).", "error");
                  return;
                }
                for (const app of apps) await saveApplication(services.db, user.uid, app);
                toast(`Imported ${apps.length} applications from the local graph into My applications.`, "success");
              } catch (e) {
                toast(e instanceof Error ? e.message : "Could not import from graph.", "error");
              }
            }}
          >
            Import from graph
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={graph.busy || graph.mode === "unavailable" || graph.mode === "loading"}
            onClick={async () => {
              if (!confirm("Delete the local graph on this device? This does not remove My applications in Firestore.")) return;
              try {
                await graph.deleteGraph();
                toast("Local graph deleted.", "success");
              } catch (e) {
                toast(e instanceof Error ? e.message : "Could not delete graph.", "error");
              }
            }}
          >
            Delete my graph
          </button>
        </div>
      </div>
    </section>
  );
}

function FeedsSection({ feeds }: { feeds: FeedDoc[] }) {
  const { services, user, toast } = useSoarli();
  const [type, setType] = useState<FeedType>("greenhouse");
  const [company, setCompany] = useState("");
  const [value, setValue] = useState("");
  const uid = user?.uid ?? "";

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!uid || !value.trim()) return;
    const v = value.trim();
    const isRss = type === "rss";
    if (isRss && !/^https?:\/\//i.test(v)) return toast("RSS/Atom feeds need a full https:// URL.", "error");
    const token = isRss ? undefined : slug(v).replace(/-/g, "");
    const id = isRss ? `rss-${hashString(v)}` : `${type}-${token}`;
    await addFeed(services.db, uid, { id, type, company: company.trim() || token || v, token, url: isRss ? v : undefined, enabled: true });
    toast("Feed added. New jobs from it arrive with the next hourly check.", "success");
    setCompany("");
    setValue("");
  }

  async function seed() {
    for (const f of SEED_FEEDS) if (!feeds.some((x) => x.id === f.id)) await addFeed(services.db, uid, f);
  }

  const hint: Record<FeedType, string> = {
    greenhouse: "Board token, e.g. “n26” from boards.greenhouse.io/n26",
    lever: "Company slug, e.g. “researchgate” from jobs.lever.co/researchgate",
    personio: "Subdomain, e.g. “personio” from personio.jobs.personio.de",
    rss: "Full RSS or Atom URL",
  };

  const subscribed = feeds.filter((f) => f.subscribers?.includes(uid));
  const available = feeds.filter((f) => !f.subscribers?.includes(uid));

  return (
    <section className="panel jw-settings-section jw-prefs">
      <header className="jw-prefs-head">
        <p className="jw-prefs-kicker">Hourly ingest</p>
        <h2 className="panel-title">Company feeds</h2>
        <p className="panel-desc">Official public boards (Greenhouse, Lever, Personio, RSS). LinkedIn and XING are never polled.</p>
      </header>

      <div className="jw-pref-card jw-pref-card-wide" data-tone="yellow">
        <div className="jw-pref-card-head">
          <h3 className="jw-pref-card-title">Active feeds</h3>
          <p className="jw-pref-card-hint">Pick from the list — subscribed feeds show as tabs below. Tap a tab to unsubscribe.</p>
        </div>
        <label className="field jw-pref-add">
          <span className="field-label">Add feed</span>
          <select
            className="input"
            value=""
            disabled={!available.length && !!feeds.length}
            onChange={(e) => {
              const id = e.target.value;
              e.target.value = "";
              if (id === "__seed__") {
                void seed();
                return;
              }
              if (id) void setFeedSubscription(services.db, uid, id, true);
            }}
          >
            <option value="" disabled>
              {!feeds.length ? "No feeds yet — seed or add below" : available.length ? "Choose…" : "All subscribed"}
            </option>
            {!feeds.length && <option value="__seed__">Add German tech starter list</option>}
            {available.map((f) => (
              <option key={f.id} value={f.id}>
                {f.company}
                {f.city ? ` · ${f.city}` : ""} · {f.type}
              </option>
            ))}
          </select>
        </label>
        <div className="jw-pref-chips" role="list" aria-label="Subscribed feeds">
          {subscribed.length === 0 ? (
            <p className="field-hint">No active feeds yet.</p>
          ) : (
            subscribed.map((f) => (
              <button
                key={f.id}
                type="button"
                className="jw-pref-chip is-on"
                role="listitem"
                title={`${f.type}${f.city ? ` · ${f.city}` : ""} — tap to unsubscribe`}
                onClick={() => void setFeedSubscription(services.db, uid, f.id, false)}
              >
                <span>{f.company}</span>
                <span className="jw-pref-chip-x" aria-hidden="true">
                  ×
                </span>
              </button>
            ))
          )}
        </div>
        {!feeds.length && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void seed()}>
            Add the German tech starter list
          </button>
        )}
      </div>

      <div className="jw-pref-card jw-pref-card-wide" data-tone="blue">
        <div className="jw-pref-card-head">
          <h3 className="jw-pref-card-title">Add a custom feed</h3>
          <p className="jw-pref-card-hint">{hint[type]}</p>
        </div>
        <form className="jw-pref-form" onSubmit={add}>
          <label className="field">
            <span className="field-label">Type</span>
            <select className="input" value={type} onChange={(e) => setType(e.target.value as FeedType)}>
              <option value="greenhouse">Greenhouse</option>
              <option value="lever">Lever</option>
              <option value="personio">Personio</option>
              <option value="rss">RSS / Atom</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">Company</span>
            <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Display name" />
          </label>
          <label className="field">
            <span className="field-label">{type === "rss" ? "Feed URL" : "Token"}</span>
            <input className="input" required value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary btn-sm">
              Add feed
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

function PlatformsSection() {
  const { registry, profile, updateProfile } = useSoarli();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("🔗");
  const [domain, setDomain] = useState("");
  const platforms = registry.platforms();
  const customIds = new Set(profile.customSources.map((c) => c.id));

  return (
    <section className="panel jw-settings-section jw-prefs">
      <header className="jw-prefs-head">
        <p className="jw-prefs-kicker">Manual find</p>
        <h2 className="panel-title">Job platforms</h2>
        <p className="panel-desc">Where you find jobs yourself. Paste a link or use “Analyze this page” in the extension — we never scrape these sites.</p>
      </header>

      <div className="jw-pref-card jw-pref-card-wide" data-tone="green">
        <div className="jw-pref-card-head">
          <h3 className="jw-pref-card-title">Your platforms</h3>
          <p className="jw-pref-card-hint">Built-in boards plus any you add. Custom ones can be removed with ×.</p>
        </div>
        <div className="jw-pref-chips" role="list" aria-label="Job platforms">
          {platforms.map((s) => {
            const custom = customIds.has(s.id);
            return custom ? (
              <button
                key={s.id}
                type="button"
                className="jw-pref-chip is-on"
                role="listitem"
                title="Remove custom platform"
                onClick={() => updateProfile((p) => ({ ...p, customSources: p.customSources.filter((c) => c.id !== s.id) }))}
              >
                <span>
                  {s.icon} {s.name}
                </span>
                <span className="jw-pref-chip-x" aria-hidden="true">
                  ×
                </span>
              </button>
            ) : (
              <span key={s.id} className="jw-pref-chip is-static" role="listitem">
                <span>
                  {s.icon} {s.name}
                </span>
              </span>
            );
          })}
        </div>
      </div>

      <div className="jw-pref-card jw-pref-card-wide" data-tone="pink">
        <div className="jw-pref-card-head">
          <h3 className="jw-pref-card-title">Add a platform</h3>
          <p className="jw-pref-card-hint">Name + domain so Soarli recognizes links from that site.</p>
        </div>
        <form
          className="jw-pref-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !domain.trim()) return;
            const id = `custom-${slug(name)}`;
            updateProfile((p) => ({
              ...p,
              customSources: [...p.customSources.filter((c) => c.id !== id), { id, name: name.trim(), icon: icon || "🔗", domains: domain.split(",").map((d) => d.trim()).filter(Boolean) }],
            }));
            setName("");
            setDomain("");
          }}
        >
          <label className="field">
            <span className="field-label">Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Berlin Startup Jobs" />
          </label>
          <label className="field">
            <span className="field-label">Icon</span>
            <input className="input" value={icon} maxLength={4} onChange={(e) => setIcon(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Domain(s)</span>
            <input className="input" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="berlinstartupjobs.com" />
          </label>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary btn-sm">
              Add platform
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

function DismissalsSection() {
  const { profile, updateProfile } = useSoarli();
  if (!profile.dismissals.length) return null;
  return (
    <section className="panel jw-settings-section jw-prefs">
      <header className="jw-prefs-head">
        <p className="jw-prefs-kicker">Matching</p>
        <h2 className="panel-title">“Not for me”</h2>
        <p className="panel-desc">Your reasons stay on this device and sharpen on-device matching.</p>
      </header>
      <div className="jw-pref-card jw-pref-card-wide" data-tone="pink">
        <ul className="jw-dismissals">
          {[...profile.dismissals].reverse().map((d) => (
            <li key={d.jobId}>
              <span>
                {d.title}
                {d.reason && <span className="field-hint"> — “{d.reason}”</span>}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => updateProfile((p) => ({ ...p, dismissals: p.dismissals.filter((x) => x.jobId !== d.jobId) }))}>
                Show again
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function DangerSection() {
  const { services, updateProfile, toast } = useSoarli();
  return (
    <section className="panel jw-settings-section jw-prefs">
      <header className="jw-prefs-head">
        <p className="jw-prefs-kicker">Device</p>
        <h2 className="panel-title">Local data</h2>
        <p className="panel-desc">Clear CV, preferences, and cached analyses stored only on this device.</p>
      </header>
      <div className="jw-pref-card jw-pref-card-wide" data-tone="pink">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={async () => {
            if (!confirm("Delete your CV, preferences and cached analyses from this device?")) return;
            await services.local.clear();
            await updateProfile(EMPTY_PROFILE);
            toast("Local data deleted.", "success");
          }}
        >
          Delete CV, preferences &amp; local analyses
        </button>
      </div>
    </section>
  );
}
