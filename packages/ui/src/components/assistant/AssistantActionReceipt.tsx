import type { ActionAuditRecord } from "../../services/assistant/types.ts";

export function AssistantActionReceipt({ rows, onUndo }: { rows: ActionAuditRecord[]; onUndo: (id: string) => void }) {
  if (!rows.length) return null;
  return (
    <section className="panel jw-assistant-audit">
      <h3 className="panel-title">Recent actions</h3>
      <ul>
        {rows.slice(0, 8).map((r) => (
          <li key={r.id}>
            <div>
              <strong>{r.type}</strong>
              <span className="field-hint">{new Date(r.at).toLocaleString()}</span>
            </div>
            <p>{r.summary}</p>
            {(r.previousApp || r.createdAppId) && r.success && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onUndo(r.id)}>
                Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
