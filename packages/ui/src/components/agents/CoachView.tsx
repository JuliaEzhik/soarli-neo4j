import type { Application, InterviewInsightDoc, Job, PatternRow } from "@soarli/core";
import { useCallback, useEffect, useState } from "react";
import type { CoachData, CoachPatterns } from "../../services/agents/specialists/interviewCoach.ts";
import { useAgents } from "../../state/AgentsProvider.tsx";
import { ImproveReplyCard } from "./ImproveReplyCard.tsx";

const KIND_LABEL: Record<InterviewInsightDoc["kind"], string> = { went_well: "Went well", weak_answer: "Weak answer", suggestion: "Next time" };

function Quote({ text }: { text: string }) {
  return text ? <q className="jw-coach-quote">{text}</q> : null;
}

function Patterns({ title, rows, empty }: { title: string; rows: PatternRow[]; empty: string }) {
  return (
    <div className="jw-coach-pattern">
      <h4>{title}</h4>
      {rows.length ? (
        <ul>
          {rows.slice(0, 5).map((r) => (
            <li key={r.key}>
              <strong>{r.label}</strong> <span className="jw-coach-count">{r.count}×</span>
              {r.examples[0] ? <Quote text={r.examples[0]} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="field-hint">{empty}</p>
      )}
    </div>
  );
}

/** Interview Coach: paste notes or a rejection → structured insights; patterns over everything stored. */
export function InterviewNotesCard({ applications, onAskSoarli }: { applications: Application[]; onAskSoarli: (text: string) => void }) {
  const { dispatch } = useAgents();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<"notes" | "rejection">("notes");
  const [applicationId, setApplicationId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CoachData | null>(null);
  const [message, setMessage] = useState("");
  const [patterns, setPatterns] = useState<CoachPatterns | null>(null);
  const active = applications.filter((a) => !a.archived);

  const loadPatterns = useCallback(async () => {
    try {
      const out = await dispatch({ text: "Show my interview patterns", route: { agent: "interviewCoach", intent: "patterns" } });
      setPatterns((out.results[0]?.data as CoachData | null)?.patterns ?? null);
    } catch {
      setPatterns(null);
    }
  }, [dispatch]);

  useEffect(() => {
    void loadPatterns();
  }, [loadPatterns]);

  async function analyze() {
    setBusy(true);
    setError(null);
    try {
      const out = await dispatch({
        text: kind === "rejection" ? "Analyse a rejection email" : "Analyse my interview notes",
        route: { agent: "interviewCoach", intent: "analyze_notes", args: { text, kind, ...(applicationId ? { applicationId } : {}) } },
      });
      const r = out.results[0];
      setResult((r?.data as CoachData | null) ?? null);
      setMessage(r?.ok ? "" : (r?.text ?? ""));
      await loadPatterns();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const insights = result?.insights ?? [];
  const rejections = result?.rejections ?? [];
  const hasGaps = insights.some((i) => i.kind !== "went_well" && i.skillId) || rejections.some((r) => r.skillId);

  return (
    <>
      <section className="panel jw-coach-card" aria-label="Interview notes">
        <h3>Interview notes</h3>
        <p className="field-hint">Paste your notes after an interview, or a rejection email. Analysed on this device; every insight quotes your own words.</p>
        <div className="jw-coach-row">
          <div className="jw-coach-kind" role="radiogroup" aria-label="Text type">
            <label>
              <input type="radio" name="coach-kind" checked={kind === "notes"} onChange={() => setKind("notes")} /> Interview notes
            </label>
            <label>
              <input type="radio" name="coach-kind" checked={kind === "rejection"} onChange={() => setKind("rejection")} /> Rejection email
            </label>
          </div>
          <select className="input" value={applicationId} onChange={(e) => setApplicationId(e.target.value)} aria-label="Application">
            <option value="">Not linked to an application</option>
            {active.map((a) => (
              <option key={a.id} value={a.id}>
                {a.vacancy_title} — {a.company_name}
              </option>
            ))}
          </select>
        </div>
        <textarea
          className="input jw-coach-text"
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={kind === "notes" ? "e.g. The intro went well. I struggled with the SQL window functions question and rambled on the stakeholder story…" : "Paste the rejection email here…"}
          aria-label={kind === "notes" ? "Interview notes text" : "Rejection email text"}
        />
        <div className="jw-coach-actions">
          <button type="button" className="btn btn-sm" onClick={() => void analyze()} disabled={busy || text.trim().length < 20}>
            {busy ? "Analysing…" : "Analyse"}
          </button>
          {hasGaps ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAskSoarli("What should I learn next?")}>
              What should I learn next?
            </button>
          ) : null}
        </div>
        {error ? <p className="jw-agent-error">{error}</p> : null}
        {message ? <p className="field-hint">{message}</p> : null}

        {rejections.length ? (
          <ul className="jw-coach-insights">
            {rejections.map((r) => (
              <li key={r.id} data-kind="rejection">
                <span className="jw-coach-badge">Rejection</span> <strong>{r.label}</strong>
                <Quote text={r.evidence} />
              </li>
            ))}
          </ul>
        ) : null}
        {insights.length ? (
          <ul className="jw-coach-insights">
            {insights.map((i) => (
              <li key={i.id} data-kind={i.kind}>
                <span className="jw-coach-badge">{KIND_LABEL[i.kind]}</span> <strong>{i.label}</strong>
                <Quote text={i.evidence} />
              </li>
            ))}
          </ul>
        ) : result && !rejections.length ? (
          <p className="field-hint">No clear signals found. Try a sentence each on what went well and where you struggled.</p>
        ) : null}
      </section>

      <section className="panel jw-coach-card" aria-label="Interview patterns">
        <h3>Patterns{patterns?.notes ? ` · ${patterns.notes} analysed` : ""}</h3>
        <div className="jw-coach-patterns">
          <Patterns title="Why you were rejected" rows={patterns?.rejections ?? []} empty="No rejections analysed yet." />
          <Patterns title="Recurring weak spots" rows={patterns?.weak ?? []} empty="No weak spots recorded yet." />
          <Patterns title="What keeps going well" rows={patterns?.strong ?? []} empty="Nothing recorded yet." />
        </div>
      </section>
    </>
  );
}

export function CoachView({ applications, jobs, onAskSoarli }: { applications: Application[]; jobs: Job[]; onAskSoarli: (text: string) => void }) {
  return (
    <section className="jw-agent-screen" aria-label="Coach">
      <header className="jw-agent-screen-head">
        <div>
          <p className="jw-tracker-kicker">Interview Coach · Optimizer</p>
          <h2>Coach</h2>
          <p className="field-hint">Learn from every interview, rejection and reply. Analysed on this device; results go only to your own private store.</p>
        </div>
      </header>
      <ImproveReplyCard applications={applications} jobs={jobs} />
      <InterviewNotesCard applications={applications} onAskSoarli={onAskSoarli} />
    </section>
  );
}
