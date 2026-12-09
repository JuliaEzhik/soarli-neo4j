import type { Application, Job } from "@soarli/core";
import { useCallback, useEffect, useState } from "react";
import type { LearningCoachData } from "../../services/agents/specialists/learningCoach.ts";
import { useAgents } from "../../state/AgentsProvider.tsx";
import { ImproveReplyCard } from "./ImproveReplyCard.tsx";

const FORMAT_LABEL: Record<string, string> = {
  course: "Course",
  article: "Article",
  video: "Video",
  docs: "Docs",
  book: "Book",
  programme: "Programme",
};

/** Learning Coach resources + Optimizer “Improve my reply” (no separate Coach tab). */
export function LearnNextView({
  applications,
  jobs,
  onAskSoarli,
}: {
  applications: Application[];
  jobs: Job[];
  onAskSoarli: (text: string) => void;
}) {
  const { dispatch } = useAgents();
  const [data, setData] = useState<LearningCoachData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await dispatch({ text: "What should I learn next?", route: { agent: "learningCoach", intent: "recommend" } });
      setData((out.results[0]?.data as LearningCoachData | null) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [dispatch]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <section className="jw-agent-screen" aria-label="Learn next">
      <header className="jw-agent-screen-head">
        <div>
          <p className="jw-tracker-kicker">Learning Coach · Optimizer</p>
          <h2>Learn next</h2>
          <p className="field-hint">
            Resources for gaps from Top matches, rejected applications (My applications), and reply scores. Every link was checked. Rejection coaching lives on each rejected application.
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()} disabled={busy}>
          {busy ? "Matching…" : "Refresh"}
        </button>
      </header>

      <ImproveReplyCard applications={applications} jobs={jobs} />

      {error ? <p className="jw-agent-error">{error}</p> : null}

      {data && !data.groups.length ? (
        <div className="panel empty-state">
          <p>No weaknesses stored yet. Score jobs in Top matches, open a rejected application and learn from it, or improve a reply below.</p>
          <div className="jw-match-actions">
            <button type="button" className="btn btn-sm" onClick={() => onAskSoarli("Show my top matches")}>
              Ask Soarli for top matches
            </button>
          </div>
        </div>
      ) : null}

      <div className="jw-learn-list">
        {data?.groups.map((g) => (
          <section key={g.skillId} className="panel jw-learn-group" aria-label={g.label}>
            <header className="jw-learn-head">
              <div>
                <h3>{g.label}</h3>
                <p className="field-hint">
                  Seen {g.occurrences}×
                  {Object.keys(g.reportedBy).length ? ` · from ${Object.keys(g.reportedBy).join(", ")}` : ""}
                  {g.kind === "communication" ? " · communication" : " · skill"}
                </p>
              </div>
            </header>
            <ul className="jw-learn-resources">
              {g.resources.map((r) => (
                <li key={r.id}>
                  <a href={r.url} target="_blank" rel="noopener noreferrer">
                    <strong>{r.title}</strong>
                  </a>
                  <span className="field-hint">
                    {r.provider} · {FORMAT_LABEL[r.format] ?? r.format} · {r.free ? "free" : "limited free"}
                  </span>
                  <p className="jw-learn-why">{r.why}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}
