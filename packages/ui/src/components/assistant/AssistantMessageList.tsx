import { AGENT_META, type AgentId } from "@soarli/core";
import { useEffect, useRef, type CSSProperties } from "react";
import { formatCloudAiError } from "../../services/assistant/cloudErrors.ts";
import type { AssistantMessage, AssistantRichChoices, AssistantRichError, AssistantRichFitCompare } from "../../services/assistant/types.ts";
import { SimpleMarkdown } from "../SimpleMarkdown.tsx";

function FitCompareView({ rich }: { rich: AssistantRichFitCompare }) {
  const best = rich.items[0];
  return (
    <div className="jw-fit-compare">
      {best && (
        <div className="jw-fit-compare-best">
          <p className="jw-fit-compare-kicker">Best fit</p>
          <h3 className="jw-fit-compare-best-title">
            <span className="jw-fit-compare-icon" aria-hidden="true">
              🎯
            </span>
            {best.company}
          </h3>
          <p className="jw-fit-compare-role">{best.title}</p>
          <p className="jw-fit-compare-score-line">
            Fit{" "}
            <mark className="jw-mark is-big" style={{ "--mark": "color-mix(in srgb, var(--green) 55%, white)" } as CSSProperties}>
              {best.score}%
            </mark>
          </p>
        </div>
      )}

      <ol className="jw-fit-compare-list">
        {rich.items.map((item) => (
          <li key={`${item.company}-${item.title}-${item.rank}`} className={item.rank === 1 ? "is-best" : undefined}>
            <span className="jw-fit-compare-rank" aria-hidden="true">
              {String(item.rank).padStart(2, "0")}
            </span>
            <div className="jw-fit-compare-body">
              <div className="jw-fit-compare-head">
                <strong>{item.company}</strong>
                <span className={`jw-fit-pill${item.score >= 70 ? " is-high" : item.score >= 45 ? " is-mid" : " is-low"}`}>
                  {item.score}%
                </span>
              </div>
              <p className="jw-fit-compare-title">{item.title}</p>
              <p className="jw-fit-compare-missing">
                <span aria-hidden="true">🧩</span>{" "}
                <mark className="jw-mark" style={{ "--mark": "color-mix(in srgb, var(--signal) 70%, white)" } as CSSProperties}>
                  {item.missing}
                </mark>
              </p>
              {item.summary ? <p className="jw-fit-compare-why">{item.summary}</p> : null}
            </div>
          </li>
        ))}
      </ol>
      <p className="jw-fit-compare-note">Scored on this device · your CV stays here</p>
    </div>
  );
}

function ChoicesView({ rich, disabled, onChoose }: { rich: AssistantRichChoices; disabled?: boolean; onChoose?: (value: string) => void }) {
  return (
    <div className="jw-assistant-choices" role="group" aria-label="Choose an option">
      {rich.choices.map((c) => (
        <button
          key={c.id}
          type="button"
          className="btn btn-ghost btn-sm jw-assistant-choice"
          disabled={disabled}
          onClick={() => onChoose?.(c.value)}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

function ErrorView({
  title,
  body,
  helpUrl,
  helpLabel,
}: {
  title: string;
  body: string;
  helpUrl?: string;
  helpLabel?: string;
}) {
  return (
    <div className="jw-assistant-error" role="alert">
      <p className="jw-assistant-error-kicker">Cloud AI</p>
      <h3 className="jw-assistant-error-title">{title}</h3>
      <p className="jw-assistant-error-body">{body}</p>
      {helpUrl ? (
        <a className="btn btn-ghost btn-sm jw-assistant-error-link" href={helpUrl} target="_blank" rel="noopener noreferrer">
          {helpLabel || "Learn more"}
        </a>
      ) : null}
    </div>
  );
}

function AgentChip({ agents }: { agents: string[] }) {
  const specialists = agents.filter((a): a is AgentId => a !== "manager" && a in AGENT_META);
  const label = specialists.length ? specialists.map((a) => AGENT_META[a].label).join(" → ") : "Soarli";
  return (
    <p className="jw-agent-chip" title="Agent that handled this request (see Agent trace)">
      via {label}
    </p>
  );
}

function errorProps(m: AssistantMessage): Pick<AssistantRichError, "title" | "body" | "helpUrl" | "helpLabel"> {
  if (m.rich?.kind === "error") {
    return {
      title: m.rich.title,
      body: m.rich.body,
      helpUrl: m.rich.helpUrl,
      helpLabel: m.rich.helpLabel,
    };
  }
  const formatted = formatCloudAiError(m.text);
  return {
    title: formatted.title,
    body: formatted.body,
    helpUrl: formatted.helpUrl,
    helpLabel: formatted.helpLabel,
  };
}

export function AssistantMessageList({
  messages,
  busy,
  onChoice,
}: {
  messages: AssistantMessage[];
  busy?: boolean;
  onChoice?: (value: string) => void;
}) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const visible = messages.filter((m) => m.role !== "system");
  const lastId = visible[visible.length - 1]?.id;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lastId, messages.length]);

  return (
    <div className="jw-assistant-thread" role="log" aria-live="polite">
      {visible.map((m) => {
        const isLatest = m.id === lastId;
        return (
          <article key={m.id} className={`jw-assistant-msg is-${m.role}${m.status === "error" ? " is-error" : ""}${m.rich ? " is-rich" : ""}`}>
            {m.rich?.kind === "fitCompare" ? (
              <FitCompareView rich={m.rich} />
            ) : m.rich?.kind === "error" || m.status === "error" ? (
              <ErrorView {...errorProps(m)} />
            ) : (
              <>
                <SimpleMarkdown text={m.text} />
                {m.rich?.kind === "choices" ? (
                  <ChoicesView rich={m.rich} disabled={busy || !isLatest} onChoose={isLatest ? onChoice : undefined} />
                ) : null}
              </>
            )}
            {m.role === "assistant" && m.agents?.length ? <AgentChip agents={m.agents} /> : null}
          </article>
        );
      })}
      <div ref={endRef} aria-hidden="true" />
    </div>
  );
}
