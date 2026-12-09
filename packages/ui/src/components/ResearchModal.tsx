import { useEffect, useRef, useState } from "react";
import { formatCloudAiError } from "../services/assistant/cloudErrors.ts";
import { CloudDeclined, researchCompany } from "../services/cloud.ts";
import type { GroundedResult } from "../services/runner.ts";
import { useSoarli } from "../state/SoarliProvider.tsx";
import { WhereBadge } from "./Badge.tsx";
import { SimpleMarkdown } from "./SimpleMarkdown.tsx";

/** Google Search suggestions must be shown as provided; a shadow root keeps their CSS isolated. */
function SearchSuggestions({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !html) return;
    const root = ref.current.shadowRoot ?? ref.current.attachShadow({ mode: "open" });
    root.innerHTML = html;
  }, [html]);
  return <div ref={ref} className="jw-search-suggestions" />;
}

export function ResearchModal({ company, role, onClose }: { company: string; role: string; onClose: () => void }) {
  const ctx = useSoarli();
  const [state, setState] = useState<{ status: "asking" | "loading" | "done" | "error"; result?: GroundedResult; error?: string }>({ status: "asking" });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        const p = researchCompany(ctx, company, role);
        setState({ status: "loading" });
        const result = await p;
        setState({ status: "done", result });
      } catch (e) {
        if (e instanceof CloudDeclined) onClose();
        else setState({ status: "error", error: e instanceof Error ? e.message : String(e) });
      }
    })();
  }, []);

  if (state.status === "asking") return null;
  const errorView = state.status === "error" ? formatCloudAiError(state.error || "Unknown error") : null;
  return (
    <div className="habit-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="panel habit-modal jw-research-modal" role="dialog" aria-modal="true">
        <header className="habit-modal-head">
          <div>
            <p className="habit-detail-kicker">Company research · {role}</p>
            <h2 className="panel-title">
              {company} {state.status === "done" && <WhereBadge where="CLOUD" engine="cloud" />}
            </h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        {state.status === "loading" && <p className="field-hint">Researching with Grounding with Google Search…</p>}
        {errorView && (
          <div className="jw-assistant-error" role="alert">
            <p className="jw-assistant-error-kicker">Cloud AI</p>
            <h3 className="jw-assistant-error-title">{errorView.title}</h3>
            <p className="jw-assistant-error-body">{errorView.body}</p>
            {errorView.helpUrl ? (
              <a className="btn btn-ghost btn-sm jw-assistant-error-link" href={errorView.helpUrl} target="_blank" rel="noopener noreferrer">
                {errorView.helpLabel || "Learn more"}
              </a>
            ) : null}
          </div>
        )}
        {state.result && (
          <>
            <SimpleMarkdown text={state.result.text} />
            {state.result.sources.length > 0 && (
              <div className="jw-sources">
                <h4 className="jw-md-h">Sources</h4>
                <ol>
                  {state.result.sources.map((s, i) => (
                    <li key={i}>
                      <a href={s.uri} target="_blank" rel="noopener noreferrer">
                        {s.title}
                      </a>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {state.result.renderedContent && <SearchSuggestions html={state.result.renderedContent} />}
          </>
        )}
      </section>
    </div>
  );
}
