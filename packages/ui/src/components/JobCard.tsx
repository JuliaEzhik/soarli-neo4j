import type { Analysis, DealbreakerHit, Engine, JobCardSnapshot, JobSource, Where } from "@soarli/core";
import { useState, type ReactNode } from "react";
import { WhereBadge } from "./Badge.tsx";

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm jw-copy"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

/** Memoway-style goal ring: progress arc + percent so “fit” is obvious at a glance. */
function FitRing({ score, where, engine }: { score: number; where?: Where; engine?: Engine }) {
  const ready = score > 0;
  const pct = Math.max(0, Math.min(100, Math.round(score)));
  const r = 18;
  const c = 2 * Math.PI * r;
  const dash = ready ? (pct / 100) * c : 0;
  const tone = !ready ? "is-empty" : pct >= 80 ? "is-high" : pct >= 55 ? "is-mid" : "is-low";
  const label = ready
    ? `Fit ${pct}%${engine === "nano" ? " · Gemini Nano" : engine === "rules" ? " · on-device rules" : where === "CLOUD" ? " · cloud" : ""}`
    : "No fit score yet";
  return (
    <span className={`jw-fit-ring ${tone}`} title={label} aria-label={label}>
      <svg className="jw-fit-ring-svg" viewBox="0 0 44 44" aria-hidden="true">
        <circle className="jw-fit-ring-track" cx="22" cy="22" r={r} />
        <circle
          className="jw-fit-ring-arc"
          cx="22"
          cy="22"
          r={r}
          strokeDasharray={`${dash} ${c}`}
          transform="rotate(-90 22 22)"
        />
      </svg>
      <span className="jw-fit-ring-copy">
        <strong>{ready ? `${pct}%` : "—"}</strong>
        <em>fit</em>
      </span>
    </span>
  );
}

/** Full Telegram-style detail block (summary, gaps, tip, HR, message). Used in tracker. */
export function JobCardBody({
  card,
  source,
  fitEngine,
  messageBy = "LOCAL",
  onCompany,
}: {
  card: JobCardSnapshot;
  source: JobSource;
  fitEngine?: Engine;
  messageBy?: Where;
  onCompany?: () => void;
}) {
  const hr = card.hrContact;
  return (
    <div className="jw-card-body">
      <h3 className="jw-card-title">
        <span className="jw-source-icon" title={source.name} aria-label={source.name}>
          {source.icon}
        </span>{" "}
        <a href={card.url} target="_blank" rel="noopener noreferrer">
          {card.title}
        </a>
      </h3>
      <p className="jw-card-company">
        {onCompany ? (
          <button type="button" className="jw-company-link" onClick={onCompany} title="Research this company (cloud, with preview)">
            <strong>{card.company}</strong>
          </button>
        ) : (
          <strong>{card.company}</strong>
        )}
        {card.location ? ` · ${card.location}` : ""}
      </p>
      {card.summary && <p className="jw-card-summary">{card.summary}</p>}
      {card.missing && <p>🧩 Missing: {card.missing}</p>}
      {card.cvTip && <p>✍️ CV tip: {card.cvTip}</p>}
      {hr && (
        <p>
          👤 HR contact: {[hr.name, hr.role].filter(Boolean).join(" – ")}
          {hr.url && (
            <>
              {" – "}
              <a href={hr.url} target="_blank" rel="noopener noreferrer">
                {hr.url.replace(/^https?:\/\/(www\.)?/, "")}
              </a>
            </>
          )}
        </p>
      )}
      {card.linkedinMessage && (
        <div className="jw-card-message">
          <p>
            💬 LinkedIn message: <span className="jw-message-text">“{card.linkedinMessage}”</span> {messageBy === "CLOUD" && <WhereBadge where="CLOUD" engine="cloud" />}
          </p>
          <CopyButton text={card.linkedinMessage} />
        </div>
      )}
      {card.matchScore > 0 && (
        <p className="jw-card-match">
          🎯 Match: {card.matchScore}% <WhereBadge where={card.matchBy} engine={fitEngine} />
        </p>
      )}
    </div>
  );
}

export function DealbreakerLine({ hits }: { hits: DealbreakerHit[] }) {
  if (!hits.length) return null;
  return (
    <p className="jw-dealbreaker">
      ⛔ Dealbreaker: {hits.map((h) => h.reason).join("; ")} <WhereBadge where="LOCAL" engine="rules" />
    </p>
  );
}

/** Small iMessage-style prompt for “Not for me” — optional reason, easy to close. */
function DismissChat({
  title,
  reason,
  onReason,
  onConfirm,
  onClose,
}: {
  title: string;
  reason: string;
  onReason: (v: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <div className="jw-dismiss-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="jw-dismiss-chat" role="dialog" aria-modal="true" aria-labelledby="jw-dismiss-title">
        <header className="jw-dismiss-chat-head">
          <div>
            <p className="jw-dismiss-chat-kicker">Not for me</p>
            <h2 id="jw-dismiss-title" className="jw-dismiss-chat-title">
              {title}
            </h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className="jw-dismiss-bubbles">
          <p className="jw-dismiss-bubble is-them">
            Tell me why — I’ll use it to tune the next matches on this device (lower similar roles, keep your preferences sharper).
          </p>
          <form
            className="jw-dismiss-composer"
            onSubmit={(e) => {
              e.preventDefault();
              onConfirm();
            }}
          >
            <textarea
              className="jw-dismiss-input"
              autoFocus
              rows={3}
              maxLength={200}
              placeholder="e.g. too junior, wrong stack, fixed-term only, commute too far…"
              value={reason}
              onChange={(e) => onReason(e.target.value)}
            />
            <div className="jw-dismiss-chat-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                Keep it
              </button>
              <button type="submit" className="btn btn-pass btn-sm">
                Hide &amp; remember
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}

function JobDetailModal({
  card,
  source,
  analysis,
  onCompany,
  onClose,
  onApplied,
  onDismiss,
}: {
  card: JobCardSnapshot;
  source: JobSource;
  analysis?: Analysis;
  onCompany?: () => void;
  onClose: () => void;
  onApplied?: () => void;
  onDismiss?: (reason: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const hr = card.hrContact;

  return (
    <div className="habit-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="panel habit-modal jw-job-modal" role="dialog" aria-modal="true" aria-labelledby="jw-job-modal-title">
        <header className="jw-overview-hero jw-job-modal-hero">
          <p className="jw-eyebrow">
            <span>{source.name}</span>
            {card.matchScore > 0 && <span>{card.matchScore}% match</span>}
          </p>
          <div className="jw-overview-hero-row">
            <h2 id="jw-job-modal-title" className="jw-job-modal-title">
              <a href={card.url} target="_blank" rel="noopener noreferrer">
                {card.title}
              </a>
            </h2>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
          <p className="jw-overview-lead">
            {onCompany ? (
              <button type="button" className="jw-company-link jw-job-modal-company" onClick={onCompany}>
                {card.company || "Company"}
              </button>
            ) : (
              <strong>{card.company || "Company"}</strong>
            )}
            {card.location ? ` · ${card.location}` : ""}
          </p>
        </header>

        <div className="jw-overview-body jw-job-modal-body">
          {card.summary && (
            <div className="jw-job-modal-block">
              <h3 className="jw-overview-block-title">Fit</h3>
              <p className="jw-card-summary">{card.summary}</p>
            </div>
          )}

          {card.missing && (
            <div className="jw-job-modal-block">
              <h3 className="jw-overview-block-title">Missing</h3>
              <p>🧩 {card.missing}</p>
            </div>
          )}

          {card.cvTip && (
            <div className="jw-job-modal-block">
              <h3 className="jw-overview-block-title">CV tip</h3>
              <p>✍️ {card.cvTip}</p>
            </div>
          )}

          {hr && (
            <div className="jw-job-modal-block">
              <h3 className="jw-overview-block-title">HR contact</h3>
              <p>
                👤 {[hr.name, hr.role].filter(Boolean).join(" – ")}
                {hr.url && (
                  <>
                    {" – "}
                    <a href={hr.url} target="_blank" rel="noopener noreferrer">
                      {hr.url.replace(/^https?:\/\/(www\.)?/, "")}
                    </a>
                  </>
                )}
              </p>
            </div>
          )}

          {card.linkedinMessage && (
            <div className="jw-job-modal-block">
              <h3 className="jw-overview-block-title">LinkedIn message</h3>
              <div className="jw-card-message">
                <p>
                  <span className="jw-message-text">“{card.linkedinMessage}”</span>{" "}
                  {analysis?.messageBy === "CLOUD" && <WhereBadge where="CLOUD" engine="cloud" />}
                </p>
                <CopyButton text={card.linkedinMessage} />
              </div>
            </div>
          )}

          {analysis && <DealbreakerLine hits={analysis.dealbreakers} />}

          <p className="jw-apply-line">
            📝{" "}
            <a href={card.applyUrl || card.url} target="_blank" rel="noopener noreferrer">
              Application form
            </a>
          </p>
          <p className="field-hint jw-apply-note">Apply yourself on the platform. We never submit applications for you.</p>
        </div>

        {(onApplied || onDismiss) && (
          <div className="jw-job-modal-actions">
            {onApplied && (
              <button
                type="button"
                className="btn btn-applied btn-sm"
                onClick={() => {
                  onApplied();
                  onClose();
                }}
              >
                ✅ Applied
              </button>
            )}
            {onDismiss && (
              <button type="button" className="btn btn-pass btn-sm" onClick={() => setAsking(true)}>
                ❌ Not for me
              </button>
            )}
          </div>
        )}
      </section>

      {asking && onDismiss && (
        <DismissChat
          title={card.title}
          reason={reason}
          onReason={setReason}
          onClose={() => {
            setAsking(false);
            setReason("");
          }}
          onConfirm={() => {
            onDismiss(reason.trim());
            onClose();
          }}
        />
      )}
    </div>
  );
}

/**
 * Feed card face is always the same fields; longer fit notes open in a modal (like Day overview).
 */
export function JobCard({
  card,
  source,
  analysis,
  isNew,
  onApplied,
  onDismiss,
  onCompany,
  footer,
  duplicateWarning,
}: {
  card: JobCardSnapshot;
  source: JobSource;
  analysis?: Analysis;
  isNew?: boolean;
  onApplied?: () => void;
  onDismiss?: (reason: string) => void;
  onCompany?: () => void;
  /** Replaces the ✅/❌ buttons (e.g. "Add to tracker" in the extension). */
  footer?: ReactNode;
  /** Tracker found the same company + a similar title (possible repost). */
  duplicateWarning?: string;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <>
      <article
        className={`panel jw-card${isNew ? " is-new" : ""}`}
        role="button"
        tabIndex={0}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {isNew && <span className="jw-new-badge">new</span>}
        <div className="jw-card-face">
          <div className="jw-card-top">
            <h3 className="jw-card-title">
              <span className="jw-source-icon" title={source.name} aria-label={source.name}>
                {source.icon}
              </span>{" "}
              <a href={card.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                {card.title}
              </a>
            </h3>
            <FitRing score={card.matchScore} where={card.matchBy} engine={analysis?.fitEngine} />
          </div>

          <p className="jw-card-company">
            {onCompany ? (
              <button
                type="button"
                className="jw-company-link"
                onClick={(e) => {
                  e.stopPropagation();
                  onCompany();
                }}
                title="Research this company (cloud, with preview)"
              >
                <strong>{card.company || "Company"}</strong>
              </button>
            ) : (
              <strong>{card.company || "Company"}</strong>
            )}
          </p>

          <p className="jw-card-location">{card.location || "Location not listed"}</p>

          <p className="jw-card-posted">{card.postedLabel || "Posted recently"}</p>

          {duplicateWarning ? (
            <p className="jw-card-duplicate" role="note" title="Checked by the Tracker agent">
              ⚠️ {duplicateWarning}
            </p>
          ) : null}

          <p className="jw-apply-line">
            📝{" "}
            <a href={card.applyUrl || card.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
              Application form
            </a>
          </p>
        </div>

        <div className="jw-card-footer" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="icon-btn jw-view-more" onClick={() => setOpen(true)} aria-label="View more" title="View more">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.7" />
              <path d="M12 10.5v5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              <circle cx="12" cy="8.2" r="1" fill="currentColor" />
            </svg>
          </button>
          {footer ?? (
            <div className="jw-card-actions">
              <button type="button" className="btn btn-applied btn-sm" onClick={onApplied}>
                ✅ Applied
              </button>
              <button type="button" className="btn btn-pass btn-sm" onClick={() => setAsking(true)}>
                ❌ Not for me
              </button>
            </div>
          )}
        </div>
      </article>

      {asking && onDismiss && (
        <DismissChat
          title={card.title}
          reason={reason}
          onReason={setReason}
          onClose={() => {
            setAsking(false);
            setReason("");
          }}
          onConfirm={() => {
            onDismiss(reason.trim());
            setAsking(false);
            setReason("");
          }}
        />
      )}

      {open && (
        <JobDetailModal
          card={card}
          source={source}
          analysis={analysis}
          onCompany={onCompany}
          onClose={() => setOpen(false)}
          onApplied={onApplied}
          onDismiss={onDismiss}
        />
      )}
    </>
  );
}
