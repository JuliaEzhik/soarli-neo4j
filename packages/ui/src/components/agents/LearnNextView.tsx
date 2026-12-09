import { useCallback, useEffect, useState } from "react";
import type { LearningCoachData } from "../../services/agents/specialists/learningCoach.ts";
import { useAgents } from "../../state/AgentsProvider.tsx";

const FORMAT_LABEL: Record<string, string> = {
  course: "Course",
  article: "Article",
  video: "Video",
  docs: "Docs",
  book: "Book",
  programme: "Programme",
};

/** Learning Coach: verified resources for stored weaknesses. Reply scoring stays in Soarli chat. */
export function LearnNextView({ onAskSoarli }: { onAskSoarli: (text: string) => void }) {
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
          <p className="jw-tracker-kicker">Learning Coach</p>
          <h2>Learn next</h2>
          <p className="field-hint">
            Real courses, docs and articles for gaps from Top matches and rejected applications. Every link was checked. To score a reply, ask Soarli in chat (e.g. “Rate my cover letter: …”).
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()} disabled={busy}>
          {busy ? "Matching…" : "Refresh"}
        </button>
      </header>

      {error ? <p className="jw-agent-error">{error}</p> : null}

      {data && !data.groups.length && !data.patternGroups?.length ? (
        <div className="panel empty-state">
          <p>No weaknesses or graph patterns yet. Score jobs in Top matches, learn from a rejection, or load the Mira demo in Settings.</p>
          <div className="jw-match-actions">
            <button type="button" className="btn btn-sm" onClick={() => onAskSoarli("Show my top matches")}>
              Ask Soarli for top matches
            </button>
          </div>
        </div>
      ) : null}

      <div className="jw-learn-list">
        {data?.patternGroups?.map((g) => (
          <section key={`${g.level}-${g.insight.slice(0, 40)}`} className="panel jw-learn-group" aria-label={g.insight}>
            <header className="jw-learn-head">
              <div>
                <h3>
                  <span className="jw-coach-badge">{g.levelLabel}</span> {g.insight}
                </h3>
                <p className="field-hint">Courses linked in your local graph (prefer skills that build on what you have).</p>
              </div>
            </header>
            <ul className="jw-learn-resources">
              {g.courses.map((r) => (
                <li key={r.url}>
                  <a href={r.url} target="_blank" rel="noopener noreferrer">
                    <strong>{r.title}</strong>
                  </a>
                  <span className="field-hint">
                    {r.provider}
                    {r.free ? " · free" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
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
