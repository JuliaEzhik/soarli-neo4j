import {
  formatEvidencePill,
  type FitCompareReplyItem,
  type ReplyBlock,
  type ReplyEvidence,
  type SoarliReply,
} from "@soarli/core";
import type { CSSProperties, ReactNode } from "react";
import { inline, SimpleMarkdown } from "../SimpleMarkdown.tsx";

function EvidencePill({ evidence }: { evidence: ReplyEvidence }) {
  const cls =
    evidence.label === "Pattern"
      ? "jw-reply-ev is-pattern"
      : evidence.label === "Possible pattern"
        ? "jw-reply-ev is-possible"
        : "jw-reply-ev";
  return <span className={cls}>{formatEvidencePill(evidence)}</span>;
}

function InlineMd({ text }: { text: string }) {
  return <>{inline(text)}</>;
}

function FitCompareBlock({ items }: { items: FitCompareReplyItem[] }) {
  const best = items[0];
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
        {items.map((item) => (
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

function BlockView({ block }: { block: ReplyBlock }) {
  if (block.type === "p") {
    if (block.text.includes("\n")) return <SimpleMarkdown text={block.text} />;
    return (
      <p>
        <InlineMd text={block.text} />
      </p>
    );
  }
  if (block.type === "draft") {
    return (
      <pre className="jw-reply-draft">
        {block.subject ? <span className="jw-reply-draft-subject">{block.subject}</span> : null}
        {block.text}
      </pre>
    );
  }
  if (block.type === "fitCompare") {
    return <FitCompareBlock items={block.items} />;
  }
  return (
    <div>
      {block.title ? (
        <p className="jw-reply-section-title">
          <span><InlineMd text={block.title} /></span>
          {block.evidence ? <EvidencePill evidence={block.evidence} /> : null}
        </p>
      ) : null}
      <ul className="jw-reply-list">
        {block.items.map((it, i) => (
          <li key={`${it.lead}-${i}`}>
            {it.lead.includes("**") || it.lead.startsWith("[")
              ? <InlineMd text={it.lead} />
              : <strong><InlineMd text={it.lead} /></strong>}
            {it.note ? (
              <>
                {" "}
                <span className="jw-reply-item-note">
                  — <InlineMd text={it.note} />
                </span>
              </>
            ) : null}
            {it.evidence ? <EvidencePill evidence={it.evidence} /> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Choices({
  chips,
  disabled,
  onChoose,
}: {
  chips: NonNullable<SoarliReply["chips"]>;
  disabled?: boolean;
  onChoose?: (value: string) => void;
}) {
  return (
    <div className="jw-assistant-choices" role="group" aria-label="Choose an option">
      {chips.map((c) => (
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

export function SoarliReplyView({
  reply,
  disabled,
  onChoose,
}: {
  reply: SoarliReply;
  disabled?: boolean;
  onChoose?: (value: string) => void;
}): ReactNode {
  const error = reply.tone === "error" || reply.kind === "error";
  return (
    <div className={`jw-reply${error ? " is-error" : ""}`} role={error ? "alert" : undefined}>
      <p className="jw-reply-lead">
        <InlineMd text={reply.lead} />
      </p>
      {(reply.body ?? []).map((block, i) => (
        <BlockView key={i} block={block} />
      ))}
      {reply.next ? (
        <p className="jw-reply-next">
          <InlineMd text={reply.next} />
        </p>
      ) : null}
      {reply.chips?.length ? <Choices chips={reply.chips} disabled={disabled} onChoose={onChoose} /> : null}
      {reply.scope ? <p className="jw-reply-scope">{reply.scope}</p> : null}
      {reply.footer?.via ? <p className="jw-reply-foot">via {reply.footer.via}</p> : null}
    </div>
  );
}
