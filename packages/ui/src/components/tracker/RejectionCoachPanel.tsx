import { REJECTION_STAGE_LABEL, type Application } from "@soarli/core";
import { useEffect, useState } from "react";
import type { CoachData } from "../../services/agents/specialists/interviewCoach.ts";
import { useAgents } from "../../state/AgentsProvider.tsx";

/** Interview Coach for a rejected application — uses roadmap stage + notes already on each step. */
export function RejectionCoachPanel({
  app,
  onAskSoarli,
}: {
  app: Application;
  onAskSoarli?: (text: string) => void;
}) {
  const { dispatch } = useAgents();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CoachData | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setData(null);
    setError(null);
    setMessage("");
  }, [app.id]);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const out = await dispatch({
        text: `Learn from this rejection at ${app.company_name}`,
        route: { agent: "interviewCoach", intent: "from_application", args: { applicationId: app.id, company: app.company_name } },
      });
      const r = out.results[0];
      setData((r?.data as CoachData | null) ?? null);
      setMessage(r?.ok ? r.text : (r?.text ?? ""));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (app.status !== "rejected") return null;

  const advice = data?.advice;
  const stage = data?.stage;

  return (
    <section className="panel jw-coach-card jw-rejection-coach" aria-label="Learn from this rejection">
      <h3>Learn from this rejection</h3>
      <p className="field-hint">
        Interview Coach reads the status badge and the notes already saved on each interview step — no separate paste box. It never invents experience from your CV.
      </p>
      <div className="jw-coach-actions">
        <button type="button" className="btn btn-sm" onClick={() => void run()} disabled={busy}>
          {busy ? "Analysing…" : data ? "Refresh coaching" : "Learn from this rejection"}
        </button>
        {onAskSoarli && advice?.talkPrompts[0] ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAskSoarli(advice.talkPrompts[0])}>
            Talk it through with Soarli
          </button>
        ) : null}
        {onAskSoarli ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAskSoarli("What should I learn next?")}>
            Learn next
          </button>
        ) : null}
      </div>
      {error ? <p className="jw-agent-error">{error}</p> : null}

      {advice ? (
        <div className="jw-rejection-body">
          <p className="jw-rejection-stage">
            <strong>{REJECTION_STAGE_LABEL[stage ?? advice.stage]}</strong>
          </p>
          <p>{advice.meaning}</p>
          <h4>What to do next</h4>
          <ul className="jw-opt-tips">
            {advice.actions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          {advice.needsConversation ? (
            <p className="field-hint">Little feedback was saved on the steps — use “Talk it through with Soarli” and describe what was asked.</p>
          ) : null}
          {data?.noteChunks?.length ? (
            <>
              <h4>Notes used from this application</h4>
              <ul className="jw-coach-insights">
                {data.noteChunks.map((c) => (
                  <li key={`${c.source}-${c.label}`}>
                    <span className="jw-coach-badge">{c.source === "step_interview" ? "Interview" : c.source === "step_personal" ? "Personal" : "Notes"}</span>{" "}
                    <strong>{c.label}</strong>
                    <q className="jw-coach-quote">{c.text}</q>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {data?.insights?.length ? (
            <>
              <h4>Signals from those notes</h4>
              <ul className="jw-coach-insights">
                {data.insights.map((i) => (
                  <li key={i.id} data-kind={i.kind}>
                    <span className="jw-coach-badge">{i.kind === "went_well" ? "Went well" : i.kind === "weak_answer" ? "Weak" : "Next time"}</span> <strong>{i.label}</strong>
                    {i.evidence ? <q className="jw-coach-quote">{i.evidence}</q> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : message && !busy ? (
        <pre className="jw-rejection-md">{message}</pre>
      ) : null}
    </section>
  );
}
