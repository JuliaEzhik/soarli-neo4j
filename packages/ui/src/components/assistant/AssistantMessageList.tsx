import { normalizeLegacyReply, type SoarliReply } from "@soarli/core";
import { useEffect, useRef } from "react";
import { formatCloudAiError } from "../../services/assistant/cloudErrors.ts";
import type { AssistantMessage } from "../../services/assistant/types.ts";
import { SimpleMarkdown } from "../SimpleMarkdown.tsx";
import { SoarliReplyView } from "./SoarliReplyView.tsx";

function toReply(m: AssistantMessage): SoarliReply {
  if (m.reply) return m.reply;
  return normalizeLegacyReply({
    text: m.text,
    rich: m.status === "error" && m.rich?.kind !== "error"
      ? { kind: "error", ...formatCloudAiError(m.text) } : m.rich ?? null,
    agents: m.agents ?? null,
    status: m.status ?? null,
  });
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
        const isError = m.status === "error" || m.rich?.kind === "error" || m.reply?.tone === "error";
        if (m.role === "user") {
          return (
            <article key={m.id} className="jw-assistant-msg is-user">
              <SimpleMarkdown text={m.text} />
            </article>
          );
        }
        return (
          <article key={m.id} className={`jw-assistant-msg is-assistant${isError ? " is-error" : ""}`}>
            <SoarliReplyView
              reply={toReply(m)}
              disabled={busy || !isLatest}
              onChoose={isLatest ? onChoice : undefined}
            />
          </article>
        );
      })}
      <div ref={endRef} aria-hidden="true" />
    </div>
  );
}
