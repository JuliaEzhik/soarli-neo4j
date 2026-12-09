import { jobFromUserInput } from "@soarli/core";
import { useMemo, useState } from "react";
import { saveUserJob } from "../services/data.ts";
import { useSoarli } from "../state/SoarliProvider.tsx";

/** Manual add from LinkedIn, XING or any platform: paste a link and/or the job text. We never fetch or scrape those sites. */
export function AddJobModal({ onClose, initial }: { onClose: () => void; initial?: { url?: string; text?: string; pageTitle?: string } }) {
  const { registry, services, user, toast } = useSoarli();
  const [url, setUrl] = useState(initial?.url ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [picked, setPicked] = useState<string>("auto");
  const [busy, setBusy] = useState(false);
  const detected = useMemo(() => (url ? registry.forUrl(url) : null), [url, registry]);
  const source = picked === "auto" ? detected ?? registry.get("web") : registry.get(picked);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || (!url && !text.trim())) return;
    setBusy(true);
    try {
      const job = jobFromUserInput(source, { url, text, pageTitle: initial?.pageTitle });
      await saveUserJob(services.db, user.uid, job);
      toast("Added. Scoring it on your device…", "success");
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="habit-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="panel habit-modal jobs-modal" role="dialog" aria-modal="true" aria-labelledby="jw-add-title">
        <header className="habit-modal-head">
          <h2 className="panel-title" id="jw-add-title">
            Add a job
          </h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        <form className="form-stack" onSubmit={submit}>
          <label className="field">
            <span className="field-label">Link to the post</span>
            <input className="input" type="url" placeholder="https://www.linkedin.com/jobs/view/…" value={url} onChange={(e) => setUrl(e.target.value)} />
            {detected && (
              <span className="field-hint">
                Detected: {detected.icon} {detected.name}
              </span>
            )}
          </label>
          <label className="field">
            <span className="field-label">Platform</span>
            <select className="input" value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="auto">Detect from link</option>
              {registry.platforms().map((s) => (
                <option key={s.id} value={s.id}>
                  {s.icon} {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Job description</span>
            <span className="field-hint">Paste the full posting. We don't fetch LinkedIn or XING pages; use the extension's “Analyze this page” instead.</span>
            <textarea className="input textarea jobs-description-field" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Add &amp; analyze locally
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
