import {
  applicationsToday,
  cleanJoke,
  dailyStats,
  dismissalsToday,
  isEvening,
  JOKES,
  jokePrompt,
  nudgeFor,
  pickDaily,
  type Application,
  type DayLine,
} from "@soarli/core";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useSoarli } from "../state/SoarliProvider.tsx";
import { WhereBadge } from "./Badge.tsx";

interface Joke {
  text: string;
  engine: "nano" | "rules";
}

/** Marker-pen highlight, quiet cousin of Unser Manifest. */
function Mark({ children, color = "var(--signal)", big }: { children: ReactNode; color?: string; big?: boolean }) {
  return (
    <mark className={`jw-mark${big ? " is-big" : ""}`} style={{ "--mark": color } as CSSProperties}>
      {children}
    </mark>
  );
}

function HighlightCount({ text, color }: { text: string; color?: string }) {
  const parts = text.split(/(\d+)/);
  return (
    <>
      {parts.map((part, i) =>
        /^\d+$/.test(part) ? (
          <Mark key={i} color={color} big>
            {part}
          </Mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function OverviewList({ title, count, items, tone }: { title: string; count?: number; items: DayLine[]; tone: "applied" | "dismissed" }) {
  if (!items.length) return null;
  return (
    <div className={`jw-overview-block is-${tone}`}>
      <h3 className="jw-overview-block-title">
        {title}
        {typeof count === "number" && (
          <>
            {" "}
            <Mark big color={tone === "dismissed" ? "rgba(217, 79, 138, 0.45)" : "var(--signal)"}>
              {count}
            </Mark>
          </>
        )}
      </h3>
      <ol className="jw-overview-list">
        {items.map((item, i) => (
          <li key={`${item.company}-${item.title}-${i}`} style={{ "--i": i } as CSSProperties}>
            <span className="jw-overview-num" aria-hidden="true">
              {String(i + 1).padStart(2, "0")}
            </span>
            <p>
              <strong>{item.company || "Unknown"}</strong>
              <span className="jw-overview-sep"> · </span>
              {item.title || "Untitled"}
              {item.reason ? <span className="jw-overview-reason"> — {item.reason}</span> : null}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function DayOverviewModal({
  sentToday,
  applied,
  dismissed,
  totalApplied,
  tiles,
  joke,
  busy,
  onJoke,
  onClose,
}: {
  sentToday: number;
  applied: DayLine[];
  dismissed: DayLine[];
  totalApplied: number;
  tiles: { label: string; value: number; tone: string }[];
  joke: Joke | null;
  busy: boolean;
  onJoke: () => void;
  onClose: () => void;
}) {
  const hasApplied = applied.length > 0;
  return (
    <div className="habit-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="panel habit-modal jw-overview-modal" role="dialog" aria-modal="true" aria-labelledby="jw-overview-title">
        <header className="jw-overview-hero">
          <p className="jw-eyebrow">
            <span>Today</span>
            <span>On this device</span>
          </p>
          <div className="jw-overview-hero-row">
            <h2 id="jw-overview-title" className="jw-overview-title">
              What a
              <br />
              day
            </h2>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
          <p className="jw-overview-lead">
            <HighlightCount text={`I sent you ${sentToday} job${sentToday === 1 ? "" : "s"} today, and you applied to ${applied.length} of them.`} />
          </p>
        </header>

        <div className="jw-overview-body">
          <dl className="jw-stats jw-overview-stats">
            {tiles.map((t) => (
              <div key={t.label} className={`jw-stat ${t.tone}`}>
                <dt>{t.label}</dt>
                <dd>{t.value}</dd>
              </div>
            ))}
          </dl>

          <div className="jw-overview-main">
            {hasApplied ? (
              <OverviewList title="You applied to" count={applied.length} items={applied} tone="applied" />
            ) : (
              <p className="jw-overview-empty">You haven&apos;t marked any applications yet today.</p>
            )}

            <OverviewList title="Not for me" count={dismissed.length} items={dismissed} tone="dismissed" />
          </div>

          <p className="jw-overview-total">
            All-time total: <Mark big color="rgba(26, 158, 212, 0.5)">{totalApplied}</Mark> application{totalApplied === 1 ? "" : "s"}.
            {hasApplied ? (
              <>
                {" "}
                <Mark big color="rgba(58, 158, 74, 0.45)">Beautiful work today</Mark> ❤️
              </>
            ) : null}
          </p>

          {hasApplied && (
            <div className="jw-pep is-joke jw-overview-joke">
              <span className="jw-pep-kicker">Glow-up line</span>
              <p className="jw-pep-text">{joke ? joke.text : "Thinking of something funny…"}</p>
              <div className="jw-pep-meta">
                {joke && <WhereBadge where="LOCAL" engine={joke.engine} />}
                <span className="field-hint">{joke?.engine === "nano" ? "Gemini Nano on this device" : "Soarli joke jar"}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={onJoke} disabled={busy}>
                  Another one
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/**
 * Evening gentle nudge (gender-aware) + Day overview modal (manifesto-style wrap-up).
 * Jokes stay on-device (Gemini Nano or the joke jar).
 */
export function MotivationPanel({
  applications,
  matches,
  sentToday,
  onOpenSettings,
  scoring,
}: {
  applications: Application[];
  matches: number;
  /** Main-board jobs today: visible matches + applied today + dismissed today (excludes dealbreaker rejects). */
  sentToday: number;
  onOpenSettings?: () => void;
  /** Shown only while scoring is active or paused with work left. */
  scoring?: {
    running: boolean;
    paused: boolean;
    pending: number;
    unscored: number;
    onStop: () => void;
    onRun: () => void;
  };
}) {
  const { runner, device, profile } = useSoarli();
  const stats = useMemo(() => dailyStats(applications), [applications]);
  const evening = isEvening();
  const nudge = nudgeFor(stats, profile.prefs.gender);
  const appliedLines = useMemo(() => applicationsToday(applications), [applications]);
  const dismissedLines = useMemo(() => dismissalsToday(profile.dismissals), [profile.dismissals]);
  const [joke, setJoke] = useState<Joke | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const seen = useRef<string[]>([]);
  const salt = useRef(0);

  async function tellJoke() {
    setBusy(true);
    const fallback = (): Joke => ({ text: pickDaily(JOKES, new Date(), stats.today + salt.current++), engine: "rules" });
    let next: Joke;
    if (device === "available") {
      try {
        const { text } = await runner.text("ONLY_ON_DEVICE", jokePrompt(stats, seen.current.slice(-3)));
        next = cleanJoke(text) ? { text: cleanJoke(text), engine: "nano" } : fallback();
      } catch {
        next = fallback();
      }
    } else {
      next = fallback();
    }
    seen.current.push(next.text);
    setJoke(next);
    setBusy(false);
  }

  const hasApplied = stats.today > 0;
  useEffect(() => {
    if (hasApplied && !joke) void tellJoke();
    if (!hasApplied) setJoke(null);
  }, [hasApplied]);

  const tiles = [
    { label: "Applied today", value: stats.today, tone: hasApplied ? "is-green" : "is-yellow" },
    { label: "This week", value: stats.week, tone: "" },
    { label: "Day streak", value: stats.streak, tone: "" },
    { label: "New matches", value: matches, tone: "is-blue" },
    { label: "Interviews", value: stats.interviewing, tone: "" },
    { label: "Offers", value: stats.offers, tone: stats.offers ? "is-pink" : "" },
  ];

  return (
    <section className="panel jw-motivation" aria-label="Today">
      {evening && nudge && (
        <div className="jw-pep is-nudge" aria-live="polite">
          <span className="jw-pep-kicker">Gentle nudge</span>
          <p className="jw-pep-text">{nudge}</p>
        </div>
      )}
      {evening && hasApplied && joke && (
        <div className="jw-pep is-joke" aria-live="polite">
          <span className="jw-pep-kicker">You applied · here's your joke</span>
          <p className="jw-pep-text">{joke.text}</p>
          <div className="jw-pep-meta">
            <WhereBadge where="LOCAL" engine={joke.engine} />
            <span className="field-hint">{joke.engine === "nano" ? "Written by Gemini Nano on this device" : "From the Soarli joke jar"}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={tellJoke} disabled={busy}>
              Another one
            </button>
          </div>
        </div>
      )}

      <div className="jw-motivation-bar">
        <div className="jw-motivation-bar-copy">
          <strong>{stats.today}</strong> applied today · <strong>{stats.week}</strong> this week
        </div>
        <div className="jw-motivation-bar-actions">
          {scoring && (scoring.running || (!scoring.paused && scoring.pending > 0)) && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={scoring.onStop}>
              Stop scoring
            </button>
          )}
          {scoring && (scoring.paused || (!scoring.running && scoring.unscored > 0)) && (
            <button type="button" className="btn btn-applied btn-sm" onClick={scoring.onRun}>
              {scoring.paused ? `Score ${scoring.unscored || "left"}` : `Score ${scoring.unscored} left`}
            </button>
          )}
          {onOpenSettings && (
            <button type="button" className="icon-btn" onClick={onOpenSettings} aria-label="Settings" title="Settings">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" stroke="currentColor" strokeWidth="1.7" />
                <path
                  d="M19.4 13.5a1.4 1.4 0 0 0 .3 1.5l.1.1a1.8 1.8 0 1 1-2.5 2.5l-.1-.1a1.4 1.4 0 0 0-1.5-.3 1.4 1.4 0 0 0-.8 1.3V18a1.8 1.8 0 1 1-3.6 0v-.1a1.4 1.4 0 0 0-.9-1.3 1.4 1.4 0 0 0-1.5.3l-.1.1a1.8 1.8 0 1 1-2.5-2.5l.1-.1a1.4 1.4 0 0 0 .3-1.5 1.4 1.4 0 0 0-1.3-.8H6a1.8 1.8 0 1 1 0-3.6h.1a1.4 1.4 0 0 0 1.3-.9 1.4 1.4 0 0 0-.3-1.5l-.1-.1a1.8 1.8 0 1 1 2.5-2.5l.1.1a1.4 1.4 0 0 0 1.5.3h.1a1.4 1.4 0 0 0 .8-1.3V6a1.8 1.8 0 1 1 3.6 0v.1a1.4 1.4 0 0 0 .8 1.3 1.4 1.4 0 0 0 1.5-.3l.1-.1a1.8 1.8 0 1 1 2.5 2.5l-.1.1a1.4 1.4 0 0 0-.3 1.5v.1a1.4 1.4 0 0 0 1.3.8H18a1.8 1.8 0 1 1 0 3.6h-.1a1.4 1.4 0 0 0-1.3.8Z"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
            Day overview
          </button>
        </div>
      </div>

      {open && (
        <DayOverviewModal
          sentToday={sentToday}
          applied={appliedLines}
          dismissed={dismissedLines}
          totalApplied={stats.total}
          tiles={tiles}
          joke={joke}
          busy={busy}
          onJoke={tellJoke}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}
