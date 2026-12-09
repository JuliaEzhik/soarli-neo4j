import type { CloudPreview } from "@soarli/core";
import { useState } from "react";

/** "This is all the cloud sees" — shown before every cloud call; nothing is sent unless approved. */
export function PrivacyModal({ preview, onDecision }: { preview: CloudPreview; onDecision: (ok: boolean) => void }) {
  const [showRaw, setShowRaw] = useState(false);
  const blocked = preview.leaks.length > 0;

  return (
    <div className="habit-modal-backdrop jw-privacy-backdrop" onClick={(e) => e.target === e.currentTarget && onDecision(false)}>
      <section className="jw-privacy-modal" role="dialog" aria-modal="true" aria-labelledby="jw-privacy-title">
        <header className="jw-privacy-head">
          <div>
            <p className="jw-privacy-kicker">Privacy preview</p>
            <h2 className="jw-privacy-title" id="jw-privacy-title">
              This is all the cloud sees
            </h2>
            <p className="jw-privacy-subtitle">{preview.title}</p>
          </div>
          <button type="button" className="icon-btn jw-privacy-close" onClick={() => onDecision(false)} aria-label="Cancel">
            ×
          </button>
        </header>

        <div className="jw-privacy-body">
          <div className="jw-privacy-dest">
            <span className="jw-privacy-dest-label">Destination</span>
            <strong>{preview.destination}</strong>
          </div>

          {preview.fields.length > 0 && (
            <dl className="jw-privacy-fields">
              {preview.fields.map((f) => (
                <div key={f.label} className="jw-privacy-field">
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {preview.notes.length > 0 && (
            <ul className="jw-privacy-notes">
              {preview.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}

          <button type="button" className="btn btn-ghost btn-sm jw-privacy-toggle" onClick={() => setShowRaw((v) => !v)} aria-expanded={showRaw}>
            {showRaw ? "Hide exact text" : "Show the exact text that will be sent"}
          </button>
          {showRaw && <pre className="jw-privacy-raw">{preview.prompt}</pre>}

          {blocked && (
            <p className="jw-privacy-blocked">
              Blocked: the payload contains personal data ({preview.leaks.map((l) => l.kind).join(", ")}). Nothing will be sent.
            </p>
          )}
        </div>

        <footer className="jw-privacy-foot">
          <p className="jw-privacy-stay">
            CV, salary floor, visa status, interview notes, rejection texts, and local graph insights stay on this device — they are never in this payload.
          </p>
          <div className="jw-privacy-actions">
            <button type="button" className="btn btn-ghost" onClick={() => onDecision(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary jw-privacy-approve" disabled={blocked} onClick={() => onDecision(true)}>
              Approve &amp; send
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
