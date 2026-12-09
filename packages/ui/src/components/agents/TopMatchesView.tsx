import type { Engine } from "@soarli/core";
import { useCallback, useEffect, useState } from "react";
import type { JobScoutData } from "../../services/agents/specialists/jobScout.ts";
import { useAgents } from "../../state/AgentsProvider.tsx";
import { useSoarli } from "../../state/SoarliProvider.tsx";
import { WhereBadge } from "../Badge.tsx";

function pill(score: number): string {
  return `jw-fit-pill${score >= 70 ? " is-high" : score >= 45 ? " is-mid" : " is-low"}`;
}

/** Job Scout: best jobs for the CV with concrete, CV-grounded tips per job. */
export function TopMatchesView({ jobsCount, onAskSoarli, onOpenSettings }: { jobsCount: number; onAskSoarli: (text: string) => void; onOpenSettings: () => void }) {
  const { dispatch } = useAgents();
  const { profile } = useSoarli();
  const [data, setData] = useState<JobScoutData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await dispatch({ text: "Show my top matches", route: { agent: "jobScout", intent: "top_matches" } });
      setData((out.results[0]?.data as JobScoutData | null) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [dispatch]);

  useEffect(() => {
    void refresh();
    // Re-rank when the CV or the number of jobs changes.
  }, [refresh, profile.cvText, jobsCount]);

  return (
    <section className="jw-agent-screen" aria-label="Top matches">
      <header className="jw-agent-screen-head">
        <div>
          <p className="jw-tracker-kicker">Job Scout</p>
          <h2>Top matches</h2>
          <p className="field-hint">Ranked on this device against your CV. Tips only use what your CV actually says — add your real numbers, never invented ones.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()} disabled={busy}>
          {busy ? "Scoring…" : "Refresh"}
        </button>
      </header>

      {error ? <p className="jw-agent-error">{error}</p> : null}
      {data?.needsCv ? (
        <div className="panel empty-state">
          <p>Import your CV to get matches and tips.</p>
          <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
            Open Settings
          </button>
        </div>
      ) : data && !data.matches.length ? (
        <div className="panel empty-state">
          <p>No scored jobs yet. Add or seed jobs in New positions.</p>
        </div>
      ) : null}

      <ol className="jw-match-list">
        {data?.matches.map((m, i) => (
          <li key={m.jobId} className="panel jw-match">
            <div className="jw-match-head">
              <span className="jw-fit-compare-rank" aria-hidden="true">
                {String(i + 1).padStart(2, "0")}
              </span>
              <div className="jw-match-title">
                <a href={m.url} target="_blank" rel="noopener noreferrer">
                  <strong>{m.title}</strong>
                </a>
                <span className="field-hint">
                  {m.company}
                  {m.location ? ` · ${m.location}` : ""}
                  {m.passes ? "" : " · fails a dealbreaker"}
                </span>
              </div>
              <span className={pill(m.score)}>{m.score}%</span>
              <WhereBadge where="LOCAL" engine={m.fitEngine === "none" ? undefined : (m.fitEngine as Engine)} />
            </div>
            {m.summary ? <p className="jw-match-summary">{m.summary}</p> : null}
            <p className="jw-match-tips-head">Strengthen your CV for this job</p>
            {m.tips.length ? (
              <ul className="jw-match-tips">
                {m.tips.map((t) => (
                  <li key={t.skill} data-kind={t.kind}>
                    <span className="jw-match-tip-kind">{t.kind === "missing" ? "Gap" : "Prove it"}</span> {t.tip}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="field-hint">Your CV already covers what this ad asks for.</p>
            )}
            <div className="jw-match-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAskSoarli(`Write a cover letter for ${m.company.replace(/\s*\(demo\)\s*$/i, "")}`)}>
                Draft cover letter
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
