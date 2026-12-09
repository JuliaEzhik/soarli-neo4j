import { signOut } from "firebase/auth";
import { useEffect, useState, type ReactNode } from "react";
import { AgentsProvider } from "../state/AgentsProvider.tsx";
import { GraphProvider, useGraph } from "../state/GraphProvider.tsx";
import { useSoarli } from "../state/SoarliProvider.tsx";
import { useSoarliData } from "../state/useSoarliData.ts";
import { queueSoarliAsk, SoarliAssistantView } from "./assistant/SoarliAssistantView.tsx";
import { LearnNextView } from "./agents/LearnNextView.tsx";
import { TopMatchesView } from "./agents/TopMatchesView.tsx";
import { AIStatus } from "./AIStatus.tsx";
import { AuthPanel, type DemoCredentials } from "./AuthPanel.tsx";
import { BrandMark } from "./BrandMark.tsx";
import { FeedView } from "./FeedView.tsx";
import { SettingsView } from "./SettingsView.tsx";
import { TrackerView } from "./tracker/TrackerView.tsx";

export interface ExtraTab {
  id: string;
  label: string;
  render: () => ReactNode;
}

/** Shared app for the web app and the extension side panel. */
export function AppShell({ demo, extraTabs = [], compact = false }: { demo?: DemoCredentials; extraTabs?: ExtraTab[]; compact?: boolean }) {
  const { user, authReady, profileReady, services } = useSoarli();
  if (!authReady || !profileReady) return <div className="jw-loading">Loading…</div>;
  if (!user) return <AuthPanel demo={demo} />;
  return <SignedIn extraTabs={extraTabs} compact={compact} onSignOut={() => signOut(services.auth)} />;
}

const TAB_TONES = ["yellow", "blue", "green", "pink"] as const;

function SignedIn({ extraTabs, compact, onSignOut }: { extraTabs: ExtraTab[]; compact: boolean; onSignOut: () => void }) {
  const { user } = useSoarli();
  const data = useSoarliData();
  const activeApps = data.applications.filter((a) => !a.archived).length;
  const tabs = [
    ...extraTabs.map((t) => ({ id: t.id, label: t.label, short: t.label })),
    { id: "feed", label: "New positions", short: "New" },
    { id: "matches", label: "Top matches", short: "Top" },
    {
      id: "tracker",
      label: `My applications${activeApps ? ` (${activeApps})` : ""}`,
      short: activeApps ? `Apps (${activeApps})` : "Apps",
    },
    { id: "learn", label: "Learn next", short: "Learn" },
    { id: "soarli", label: "Soarli", short: "Soarli" },
  ];
  const [tab, setTab] = useState(tabs[0].id);
  const [keepSoarli, setKeepSoarli] = useState(false);
  const [soarliAsk, setSoarliAsk] = useState<{ id: string; text: string } | null>(null);
  const extra = extraTabs.find((t) => t.id === tab);
  const openSettings = () => setTab("settings");

  useEffect(() => {
    if (tab === "soarli") setKeepSoarli(true);
  }, [tab]);

  function askSoarli(text: string) {
    // Queue first so Soarli mounts with the prompt already in the chat.
    const ask = queueSoarliAsk(text);
    setKeepSoarli(true);
    setSoarliAsk(ask);
    setTab("soarli");
  }

  return (
    <GraphProvider>
      <SignedInBody
        data={data}
        compact={compact}
        onSignOut={onSignOut}
        tab={tab}
        setTab={setTab}
        keepSoarli={keepSoarli}
        soarliAsk={soarliAsk}
        setSoarliAsk={setSoarliAsk}
        askSoarli={askSoarli}
        openSettings={openSettings}
        tabs={tabs}
        extra={extra}
      />
    </GraphProvider>
  );
}

function SignedInBody({
  data,
  compact,
  onSignOut,
  tab,
  setTab,
  keepSoarli,
  soarliAsk,
  setSoarliAsk,
  askSoarli,
  openSettings,
  tabs,
  extra,
}: {
  data: ReturnType<typeof useSoarliData>;
  compact: boolean;
  onSignOut: () => void;
  tab: string;
  setTab: (id: string) => void;
  keepSoarli: boolean;
  soarliAsk: { id: string; text: string } | null;
  setSoarliAsk: (v: { id: string; text: string } | null) => void;
  askSoarli: (text: string) => void;
  openSettings: () => void;
  tabs: { id: string; label: string; short: string }[];
  extra: ExtraTab | undefined;
}) {
  const { user } = useSoarli();
  const { graph } = useGraph();

  return (
    <AgentsProvider jobs={data.jobs} applications={data.applications} feeds={data.feeds} graph={graph}>
    <div className={`jw-app${compact ? " is-compact" : ""}`}>
      <header className="jw-header">
        <div className="jw-brand">
          <span className="jw-brand-mark">
            <strong>
              <BrandMark />
            </strong>
            <span className="jw-brand-tag">hybrid AI</span>
          </span>
          {!compact && <span className="jw-brand-sub">private-by-default job copilot</span>}
        </div>
        <AIStatus />
        <div className="jw-user">
          <span className="field-hint jw-user-email">{user?.isAnonymous ? "Guest" : user?.email}</span>
          <button type="button" className="icon-btn" onClick={openSettings} aria-label="Settings" title="Settings" aria-current={tab === "settings" ? "page" : undefined}>
            <SettingsGearIcon />
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </header>
      <nav className="jw-tabs" role="tablist" aria-label="Main">
        {tabs.map((t, i) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-label={t.label}
            data-tone={TAB_TONES[i % TAB_TONES.length]}
            className={`jw-tab${tab === t.id ? " is-active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            <span className="jw-tab-full">{t.label}</span>
            <span className="jw-tab-short" aria-hidden="true">
              {t.short}
            </span>
          </button>
        ))}
      </nav>
      <main className="jw-main">
        {extra?.render()}
        {tab === "feed" && (
          <FeedView jobs={data.jobs} applications={data.applications} newIds={data.newIds} onSeed={data.seed} onOpenSettings={openSettings} />
        )}
        {tab === "matches" && (
          <TopMatchesView jobsCount={data.jobs.length} onAskSoarli={askSoarli} onOpenSettings={openSettings} />
        )}
        {tab === "tracker" && (
          <TrackerView applications={data.applications} jobsById={data.jobsById} onAskSoarli={askSoarli} />
        )}
        {tab === "learn" && <LearnNextView onAskSoarli={askSoarli} />}
        {/* Keep Soarli mounted after first visit so composer draft + chat survive tab switches. */}
        {keepSoarli ? (
          <div hidden={tab !== "soarli"}>
            <SoarliAssistantView
              applications={data.applications}
              feeds={data.feeds}
              jobs={data.jobs}
              pendingAsk={soarliAsk}
              onPendingAskConsumed={() => setSoarliAsk(null)}
            />
          </div>
        ) : null}
        {tab === "settings" && <SettingsView feeds={data.feeds} />}
      </main>
      {!compact && (
        <footer className="jw-footer">
          <p className="jw-footer-claim">Your CV stays home. The AI comes to it.</p>
          <div className="jw-footer-dots" aria-hidden="true">
            <span data-tone="yellow" />
            <span data-tone="blue" />
            <span data-tone="green" />
            <span data-tone="pink" />
          </div>
          <p className="jw-footer-copy">
            © {new Date().getFullYear()} <BrandMark className="jw-footer-brand" /> · private-by-default
          </p>
        </footer>
      )}
    </div>
    </AgentsProvider>
  );
}

/** Same gear mark as on New positions (MotivationPanel). */
function SettingsGearIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M19.4 13.5a1.4 1.4 0 0 0 .3 1.5l.1.1a1.8 1.8 0 1 1-2.5 2.5l-.1-.1a1.4 1.4 0 0 0-1.5-.3 1.4 1.4 0 0 0-.8 1.3V18a1.8 1.8 0 1 1-3.6 0v-.1a1.4 1.4 0 0 0-.9-1.3 1.4 1.4 0 0 0-1.5.3l-.1.1a1.8 1.8 0 1 1-2.5-2.5l.1-.1a1.4 1.4 0 0 0 .3-1.5 1.4 1.4 0 0 0-1.3-.8H6a1.8 1.8 0 1 1 0-3.6h.1a1.4 1.4 0 0 0 1.3-.9 1.4 1.4 0 0 0-.3-1.5l-.1-.1a1.8 1.8 0 1 1 2.5-2.5l.1.1a1.4 1.4 0 0 0 1.5.3h.1a1.4 1.4 0 0 0 .8-1.3V6a1.8 1.8 0 1 1 3.6 0v.1a1.4 1.4 0 0 0 .8 1.3 1.4 1.4 0 0 0 1.5-.3l.1-.1a1.8 1.8 0 1 1 2.5 2.5l-.1.1a1.4 1.4 0 0 0-.3 1.5v.1a1.4 1.4 0 0 0 1.3.8H18a1.8 1.8 0 1 1 0 3.6h-.1a1.4 1.4 0 0 0-1.3.8Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  );
}
