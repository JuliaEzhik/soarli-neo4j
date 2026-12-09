import { useEffect, useRef, useState } from "react";
import { extractCvText } from "../../services/cvImport.ts";

const DRAFT_KEY = "soarli:assistant:composerDraft";

function loadDraft(): string {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveDraft(value: string) {
  try {
    if (value) localStorage.setItem(DRAFT_KEY, value);
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

export function AssistantComposer({
  busy,
  onSend,
  onStop,
}: {
  busy: boolean;
  onSend: (text: string) => Promise<void>;
  onStop?: () => void;
}) {
  const [text, setText] = useState(loadDraft);
  const [attachMsg, setAttachMsg] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    saveDraft(text);
  }, [text]);

  async function addFile(file: File) {
    const body = await extractCvText(file);
    const snippet = body.slice(0, 6000);
    setText((prev) => `${prev}\n\n[Attached: ${file.name}]\n${snippet}`.trim());
    setAttachMsg(`Attached ${file.name} (${snippet.length} chars extracted).`);
  }

  return (
    <form
      className="jw-assistant-composer"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const v = text.trim();
        if (!v) return;
        setText("");
        saveDraft("");
        await onSend(v);
      }}
    >
      <textarea
        className="input textarea"
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey) return;
          e.preventDefault();
          const form = e.currentTarget.form;
          if (form && !busy && text.trim()) form.requestSubmit();
        }}
        placeholder="Ask naturally: 'When is my next interview?' or paste a recruiter email... (Enter to send, Shift+Enter for new line)"
        disabled={busy}
      />
      <div className="jw-assistant-composer-foot">
        <label className={`btn btn-ghost btn-sm jw-file-btn${busy ? " is-disabled" : ""}`}>
          Attach file
          <input
            ref={fileRef}
            type="file"
            hidden
            disabled={busy}
            accept=".txt,.md,.pdf,text/plain,application/pdf"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.currentTarget.value = "";
              if (!f || busy) return;
              await addFile(f);
            }}
          />
        </label>
        {busy ? (
          <button
            type="button"
            className="btn btn-primary jw-assistant-stop"
            onClick={() => onStop?.()}
            aria-label="Stop generating"
            title="Stop"
          >
            <span className="jw-assistant-stop-icon" aria-hidden="true" />
            Stop
          </button>
        ) : (
          <button type="submit" className="btn btn-primary">
            Send
          </button>
        )}
      </div>
      {attachMsg && <p className="field-hint">{attachMsg}</p>}
    </form>
  );
}
