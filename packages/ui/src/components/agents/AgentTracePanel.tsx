import { AGENT_META, type AgentRun, type TraceStep } from "@soarli/core";
import { useSyncExternalStore } from "react";
import { clearRuns, getRuns, onRuns } from "../../services/agents/traceLog.ts";

const ENGINE_LABEL: Record<TraceStep["engine"], string> = {
  nano: "Gemini Nano · on device",
  cloud: "Gemini · cloud",
  rules: "rules · on device",
  none: "—",
};

const SOURCE_LABEL: Record<AgentRun["route"]["source"], string> = {
  llm: "Gemini Nano router",
  rules: "rule router",
  ui: "screen",
  sticky: "ongoing flow",
  context: "conversation focus",
};

function RunRow({ run }: { run: AgentRun }) {
  const time = new Date(run.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const handledBy = run.agents.filter((a) => a !== "manager").map((a) => AGENT_META[a].label);
  return (
    <li className={`jw-trace-run${run.ok ? "" : " is-failed"}`}>
      <details>
        <summary>
          <span className="jw-trace-time">{time}</span>
          <span className="jw-trace-agents">{handledBy.length ? handledBy.join(" → ") : "Soarli"}</span>
          <span className="jw-trace-request">{run.request}</span>
          <span className="jw-trace-ms">{run.totalMs} ms</span>
        </summary>
        <p className="jw-trace-route">
          Routed by {SOURCE_LABEL[run.route.source]} → <strong>{AGENT_META[run.route.agent].label}</strong> / {run.route.intent}
          {run.route.source === "llm" ? ` (${Math.round(run.route.confidence * 100)}%)` : ""}
          {run.rulesRoute && (run.rulesRoute.agent !== run.route.agent || run.rulesRoute.intent !== run.route.intent)
            ? ` · rules would pick ${AGENT_META[run.rulesRoute.agent].label} / ${run.rulesRoute.intent}`
            : ""}
        </p>
        <ol className="jw-trace-steps">
          {run.steps.map((s, i) => (
            <li key={i} className={s.ok ? undefined : "is-failed"}>
              <strong>{AGENT_META[s.agent].label}</strong> · {s.action} · {ENGINE_LABEL[s.engine]} · {s.ms} ms
              {s.note ? <span className="jw-trace-note"> — {s.note}</span> : null}
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

/** Which agent handled each request, how it was routed and which engine ran. */
export function AgentTracePanel() {
  const runs = useSyncExternalStore(onRuns, getRuns, getRuns);
  return (
    <details className="panel jw-trace">
      <summary className="jw-trace-head">
        <span className="jw-tracker-kicker">Agent trace</span>
        <span className="field-hint">
          {runs.length ? `${runs.length} request${runs.length === 1 ? "" : "s"} this session` : "Which agent handled each request"}
        </span>
      </summary>
      {runs.length ? (
        <>
          <ol className="jw-trace-runs">
            {runs.map((r) => (
              <RunRow key={r.id} run={r} />
            ))}
          </ol>
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearRuns}>
            Clear trace
          </button>
        </>
      ) : (
        <p className="field-hint">Ask Soarli something — the Manager’s routing and each specialist step will appear here.</p>
      )}
    </details>
  );
}
