import { CRITERION_LABEL, REPLY_CRITERIA, REPLY_KIND_LABEL, type Application, type Job, type ReplyKind, type ReplyProgress } from "@soarli/core";
import { useCallback, useEffect, useState } from "react";
import type { OptimizerData } from "../../services/agents/specialists/optimizer.ts";
import { useAgents } from "../../state/AgentsProvider.tsx";

const KINDS: Array<ReplyKind | "auto"> = ["auto", "cover_letter", "recruiter_email", "form_answer", "interview_answer"];

function strip(company: string): string {
  return company.replace(/\s*\(demo\)\s*$/i, "");
}

/** Overall score over time, 1–5. */
function Sparkline({ points }: { points: ReplyProgress["points"] }) {
  if (points.length < 2) return null;
  const w = 260;
  const h = 64;
  const x = (i: number) => 8 + (i * (w - 16)) / (points.length - 1);
  const y = (v: number) => h - 8 - ((v - 1) / 4) * (h - 16);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.overall).toFixed(1)}`).join(" ");
  return (
    <svg className="jw-opt-spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Overall score over ${points.length} replies`}>
      <line x1="8" x2={w - 8} y1={y(3)} y2={y(3)} className="jw-opt-spark-mid" />
      <path d={d} className="jw-opt-spark-line" />
      {points.map((p, i) => (
        <circle key={p.at} cx={x(i)} cy={y(p.overall)} r="3.5" className="jw-opt-spark-dot">
          <title>
            {new Date(p.at).toLocaleDateString()} · {REPLY_KIND_LABEL[p.kind]} · {p.overall}/5
          </title>
        </circle>
      ))}
    </svg>
  );
}

/** Optimizer: score a pasted reply per criterion, 1–3 improvements, an improved version; progress over time. */
export function ImproveReplyCard({ applications, jobs }: { applications: Application[]; jobs: Job[] }) {
  const { dispatch } = useAgents();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<ReplyKind | "auto">("auto");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OptimizerData["evaluation"] | null>(null);
  const [progress, setProgress] = useState<ReplyProgress | null>(null);
  const [copied, setCopied] = useState(false);
  const active = applications.filter((a) => !a.archived);
  const tracked = new Set(active.map((a) => a.jobId).filter(Boolean));

  const loadProgress = useCallback(async () => {
    try {
      const out = await dispatch({ text: "Show my reply progress", route: { agent: "optimizer", intent: "progress" } });
      setProgress((out.results[0]?.data as OptimizerData | null)?.progress ?? null);
    } catch {
      setProgress(null);
    }
  }, [dispatch]);

  useEffect(() => {
    void loadProgress();
  }, [loadProgress]);

  async function score() {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const [type, id] = target.split(":");
      const args: Record<string, unknown> = { text, ...(kind !== "auto" ? { kind } : {}), ...(type === "app" ? { applicationId: id } : type === "job" ? { jobId: id } : {}) };
      const out = await dispatch({ text: "Improve my reply", route: { agent: "optimizer", intent: "evaluate", args } });
      const r = out.results[0];
      if (!r?.ok) setError(r?.text ?? "Couldn’t score that.");
      setResult((r?.data as OptimizerData | null)?.evaluation ?? null);
      await loadProgress();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!result) return;
    await navigator.clipboard?.writeText(result.improved).catch(() => undefined);
    setCopied(true);
  }

  return (
    <>
      <section className="panel jw-coach-card" aria-label="Improve my reply">
        <h3>Improve my reply</h3>
        <p className="field-hint">Paste a cover letter, recruiter email, form answer or interview answer. Scores come from a fixed rubric on this device, so they’re comparable over time.</p>
        <div className="jw-coach-row">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as ReplyKind | "auto")} aria-label="Reply type">
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k === "auto" ? "Detect type" : REPLY_KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <select className="input" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Job">
            <option value="">No specific job</option>
            {active.length ? (
              <optgroup label="My applications">
                {active.map((a) => (
                  <option key={a.id} value={`app:${a.id}`}>
                    {a.vacancy_title} — {strip(a.company_name)}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label="New positions">
              {jobs
                .filter((j) => !tracked.has(j.id))
                .slice(0, 30)
                .map((j) => (
                  <option key={j.id} value={`job:${j.id}`}>
                    {j.title} — {strip(j.company)}
                  </option>
                ))}
            </optgroup>
          </select>
        </div>
        <textarea className="input jw-coach-text" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste your text here…" aria-label="Reply text" />
        <div className="jw-coach-actions">
          <button type="button" className="btn btn-sm" onClick={() => void score()} disabled={busy || text.trim().split(/\s+/).length < 15}>
            {busy ? "Scoring…" : "Score & improve"}
          </button>
        </div>
        {error ? <p className="jw-agent-error">{error}</p> : null}

        {result ? (
          <div className="jw-opt-result">
            <p className="jw-opt-overall">
              <strong>{result.overall}/5</strong> · {REPLY_KIND_LABEL[result.kind]} · {result.wordCount} words
            </p>
            <ul className="jw-opt-scores">
              {REPLY_CRITERIA.map((c) => (
                <li key={c}>
                  <span>{CRITERION_LABEL[c]}</span>
                  <span className="jw-opt-bar" aria-hidden="true">
                    <span style={{ width: `${result.scores[c] * 20}%` }} data-score={result.scores[c]} />
                  </span>
                  <span>{result.scores[c]}/5</span>
                </li>
              ))}
            </ul>
            {result.improvements.length ? (
              <>
                <h4>Top improvements</h4>
                <ol className="jw-opt-tips">
                  {result.improvements.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ol>
              </>
            ) : (
              <p className="field-hint">Nothing major to fix — this is solid.</p>
            )}
            <div className="jw-opt-improved-head">
              <h4>Improved version</h4>
              <span className="field-hint">{result.improvedEngine === "nano" ? "Gemini Nano · on device" : "Local rules · fill the [brackets] with real details"}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copy()}>
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <pre className="jw-opt-improved">{result.improved}</pre>
          </div>
        ) : null}
      </section>

      <section className="panel jw-coach-card" aria-label="Reply progress">
        <h3>Progress{progress?.points.length ? ` · ${progress.points.length} scored` : ""}</h3>
        {!progress?.points.length ? (
          <p className="field-hint">Score a few replies to see your progress here.</p>
        ) : (
          <div className="jw-opt-progress">
            <div>
              <Sparkline points={progress.points} />
              <p className="field-hint">
                Latest {progress.points.at(-1)!.overall}/5{progress.points.length > 1 ? ` · first ${progress.points[0].overall}/5` : ""}
              </p>
              {progress.trend ? (
                <table className="jw-opt-trend">
                  <thead>
                    <tr>
                      <th>Criterion</th>
                      <th>Earlier</th>
                      <th>Recent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {REPLY_CRITERIA.map((c) => (
                      <tr key={c}>
                        <td>{CRITERION_LABEL[c]}</td>
                        <td>{progress.trend![c].before}</td>
                        <td data-up={progress.trend![c].after > progress.trend![c].before ? "1" : progress.trend![c].after < progress.trend![c].before ? "-1" : "0"}>{progress.trend![c].after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
            <div className="jw-coach-pattern">
              <h4>Recurring weaknesses</h4>
              {progress.recurring.length ? (
                <ul>
                  {progress.recurring.map((g) => (
                    <li key={g.label}>
                      <strong>{g.label}</strong> <span className="jw-coach-count">{g.count}×</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="field-hint">None yet.</p>
              )}
            </div>
          </div>
        )}
      </section>
    </>
  );
}
