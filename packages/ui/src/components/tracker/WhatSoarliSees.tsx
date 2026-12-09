import type { Application } from "@soarli/core";
import { useEffect, useState } from "react";
import { whatWentWrongForApp } from "../../services/agents/graphReads.ts";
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
      <p className="field-hint">Themes that show up across your rejections. One rejection is a hint; many with the same theme are clearer. We never invent reasons.</p>
      {busy ? <p className="field-hint">Checking your history…</p> : null}
      {error ? <p className="jw-agent-error">{error}</p> : null}
      {!busy && !rows.length ? <p className="field-hint">Nothing linked to this application yet. Load the demo in Settings, or keep tracking rejections.</p> : null}
      <ul className="jw-opt-tips">
        {rows.map((r) => {
          const badge =
            r.level === "pattern" ? "Clear theme" : r.level === "possible_pattern" ? "Early signal" : "Single hint";
          const cleaned = r.text
            .replace(/^(Observation|Possible pattern|Pattern)\s*\([^)]+\):\s*/i, "")
            .replace(/\brepeated rejections share \w+\s+[“"]([^”"]+)[”"]\.?/i, "Often about “$1”.")
            .slice(0, open ? 400 : 120);
          return (
            <li key={r.insightId}>
              <span className="jw-coach-badge">{badge}</span>
              {cleaned ? <span> — {cleaned}{!open && r.text.length > 120 ? "…" : ""}</span> : null}
            </li>
          );
        })}
      </ul>
      {rows.length ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen((v) => !v)}>
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </section>
  );
}
