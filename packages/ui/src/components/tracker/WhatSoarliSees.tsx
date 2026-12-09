import type { Application } from "@soarli/core";
import { useEffect, useState } from "react";
import { levelLabel, whatWentWrongForApp } from "../../services/agents/graphReads.ts";
import { useGraphOptional } from "../../state/GraphProvider.tsx";
import { useSoarli } from "../../state/SoarliProvider.tsx";

/** Part F — insight badges for one application (Observation / Possible pattern / Pattern). */
export function WhatSoarliSees({ app }: { app: Application }) {
  const graph = useGraphOptional();
  const { user } = useSoarli();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Array<{ insightId: string; text: string; level: string; confidence: number; evidenceCount: number }>>([]);

  useEffect(() => {
    if (!graph?.graph || graph.mode === "unavailable" || graph.mode === "loading") {
      setRows([]);
      return;
    }
    let alive = true;
    setBusy(true);
    setError(null);
    void whatWentWrongForApp(graph.graph, user?.uid ?? "anonymous", app.id)
      .then((r) => {
        if (alive) setRows(r);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [app.id, graph?.graph, graph?.mode, user?.uid]);

  if (!graph || graph.mode === "unavailable") return null;
  if (app.status !== "rejected" && !rows.length && !busy) return null;

  return (
    <section className="panel jw-coach-card" aria-label="What Soarli sees">
      <h3>What Soarli sees</h3>
      <p className="field-hint">From your local graph only — Observations need more evidence before they become Patterns. Nothing is invented.</p>
      {busy ? <p className="field-hint">Reading local graph…</p> : null}
      {error ? <p className="jw-agent-error">{error}</p> : null}
      {!busy && !rows.length ? <p className="field-hint">No linked insights for this application yet. Sync happens after Tracker / Interview Coach turns, or load the Mira demo in Settings.</p> : null}
      <ul className="jw-opt-tips">
        {rows.map((r) => (
          <li key={r.insightId}>
            <span className="jw-coach-badge">{levelLabel(r.level)}</span> based on {r.evidenceCount} application{r.evidenceCount === 1 ? "" : "s"}
            {open ? <q className="jw-coach-quote">{r.text}</q> : r.text ? <span> — {r.text.slice(0, 120)}{r.text.length > 120 ? "…" : ""}</span> : null}
          </li>
        ))}
      </ul>
      {rows.length ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen((v) => !v)}>
          {open ? "Hide evidence text" : "Expand evidence"}
        </button>
      ) : null}
    </section>
  );
}
