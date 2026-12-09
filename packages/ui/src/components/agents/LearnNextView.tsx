import { useCallback, useEffect, useState } from "react";
import { FEEDBACK_QUESTION, feedbackRatingChips, levelLabelWithCount, type LearningPlan } from "@soarli/core";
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

function originHint(origin: string): string {
  if (origin === "your_notes") return "from your interview notes";
  if (origin === "cv_analysis") return "from comparing your CV with the posting";
  return "typical for a rejection at this stage";
}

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
      const out = await dispatch({
        text: "What should I learn next?",
        route: { agent: "learningCoach", intent: "recommend", args: { screen: "learnNext" } },
      });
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

  const plan: LearningPlan | null = data?.plan ?? null;
  const empty = plan && !plan.items.length;

  return (
    <section className="jw-agent-screen" aria-label="Learn next">
      <header className="jw-agent-screen-head">
        <div>
          <p className="jw-tracker-kicker">Learning Coach</p>
          <h2>Learn next</h2>
          <p className="field-hint">
            Real courses and articles for gaps from your applications and interview notes. Links last checked
            {plan?.checkedAt ? ` ${plan.checkedAt}` : ""}. To score a reply, ask Soarli in chat.
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()} disabled={busy}>
          {busy ? "Matching…" : "Refresh"}
        </button>
      </header>

      {error ? <p className="jw-agent-error">{error}</p> : null}

      {empty ? (
        <div className="panel empty-state">
          <p>{plan.stateNote}</p>
          <div className="jw-match-actions">
            <button type="button" className="btn btn-sm" onClick={() => onAskSoarli("Show my top matches")}>
              Ask Soarli for top matches
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAskSoarli("Review my rejections")}>
              Review my rejections
            </button>
          </div>
        </div>
      ) : null}

      <div className="jw-learn-list">
        {plan?.items.map((item) => (
          <section key={item.gap.gapId} className="panel jw-learn-group" aria-label={item.gap.label}>
            <header className="jw-learn-head">
              <div>
                <h3>{item.gap.label}</h3>
                <p className="field-hint">
                  {levelLabelWithCount(item.level, item.count)} · {originHint(item.gap.origin)}
                  {item.gap.kind === "communication" ? " · communication" : " · skill"}
                </p>
              </div>
            </header>
            <ul className="jw-learn-resources">
              {item.resources.map((r) => (
                <li key={r.resource.id}>
                  <a href={r.resource.url} target="_blank" rel="noopener noreferrer">
                    <strong>{r.resource.title}</strong>
                  </a>
                  <span className="field-hint">
                    {r.resource.provider} · {FORMAT_LABEL[r.resource.format] ?? r.resource.format} ·{" "}
                    {r.resource.free ? "free" : "free to start, may be limited"}
                  </span>
                  <p className="jw-learn-why">{r.why}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {data?.feedback?.ask ? (
        <div className="panel jw-learn-feedback" aria-label={FEEDBACK_QUESTION}>
          <p>{FEEDBACK_QUESTION}</p>
          <div className="jw-match-actions">
            {feedbackRatingChips().map((c) => (
              <button key={c.value} type="button" className="btn btn-sm" onClick={() => onAskSoarli(c.value)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
