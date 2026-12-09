import { newId, type ContractType, type Job } from "@soarli/core";
import { useEffect, useState } from "react";
import { CloudDeclined, jdQualityHints } from "../services/cloud.ts";
import { postPublicJob, subscribeDirectApplications } from "../services/data.ts";
import { useSoarli } from "../state/SoarliProvider.tsx";
import { WhereBadge } from "./Badge.tsx";
import { SimpleMarkdown } from "./SimpleMarkdown.tsx";

const CONTRACTS: Array<[ContractType, string]> = [
  ["permanent", "Permanent"],
  ["fixed_term", "Fixed-term"],
  ["freelance", "Freelance"],
  ["working_student", "Working student"],
  ["internship", "Internship"],
];

/** Minimal employer side: post a job (appears live in candidate feeds) and get cloud JD quality hints. No candidate ranking. */
export function EmployerView({ jobs }: { jobs: Job[] }) {
  const ctx = useSoarli();
  const { services, user, toast } = ctx;
  const empty = { company: "", title: "", description: "", salaryBand: "", location: "", contractType: "permanent" as ContractType, applyUrl: "", directApply: false };
  const [f, setF] = useState(empty);
  const [hints, setHints] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const mine = jobs.filter((j) => j.postedBy === "employer" && j.createdBy === user?.uid);

  async function getHints() {
    if (f.description.trim().length < 80) return toast("Write at least a few sentences of the job description first.", "error");
    setBusy(true);
    try {
      setHints(await jdQualityHints(ctx, f));
    } catch (e) {
      if (!(e instanceof CloudDeclined)) toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    if (!/^https?:\/\//i.test(f.applyUrl)) return toast("Application form URL must start with https://", "error");
    setBusy(true);
    try {
      const salaryLine = f.salaryBand.trim() ? `\n\nSalary: ${f.salaryBand.trim()}` : "";
      const contractLine = `\nContract: ${CONTRACTS.find(([c]) => c === f.contractType)?.[1]}`;
      const publishedAt = Date.now();
      await postPublicJob(services.db, user.uid, {
        id: `employer-${newId()}`,
        sourceId: "employer",
        title: f.title.trim(),
        company: f.company.trim(),
        location: f.location.trim(),
        url: f.applyUrl.trim(),
        applyUrl: f.applyUrl.trim(),
        description: `${f.description.trim()}${salaryLine}${contractLine}`,
        salaryText: f.salaryBand.trim() || undefined,
        salaryBand: f.salaryBand.trim() || undefined,
        contractType: f.contractType,
        postedAt: publishedAt,
        publishedAt,
        postedBy: "employer",
        directApply: f.directApply,
      });
      toast("Published. It's now live in candidate feeds.", "success");
      setF(empty);
      setHints(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="jw-employer">
      <section className="panel jw-settings-section">
        <h2 className="panel-title">Post a job</h2>
        <p className="panel-desc">Your posting appears live in candidate feeds. Candidates apply through your application form. We never rank or score candidates for you.</p>
        <form className="form-stack" onSubmit={publish}>
          <div className="form-row">
            <label className="field">
              <span className="field-label">Company</span>
              <input className="input" required maxLength={120} value={f.company} onChange={(e) => set("company", e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Title</span>
              <input className="input" required maxLength={160} value={f.title} onChange={(e) => set("title", e.target.value)} />
            </label>
          </div>
          <div className="form-row">
            <label className="field">
              <span className="field-label">Location</span>
              <input className="input" required maxLength={120} placeholder="Berlin / Remote (Germany)" value={f.location} onChange={(e) => set("location", e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Contract type</span>
              <select className="input" value={f.contractType} onChange={(e) => set("contractType", e.target.value as ContractType)}>
                {CONTRACTS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Salary band</span>
              <input className="input" maxLength={80} placeholder="€65,000–€80,000" value={f.salaryBand} onChange={(e) => set("salaryBand", e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Job description</span>
            <textarea className="input textarea jobs-description-field" required rows={10} maxLength={20000} value={f.description} onChange={(e) => set("description", e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Application form URL</span>
            <input className="input" type="url" required placeholder="https://yourcompany.com/apply/…" value={f.applyUrl} onChange={(e) => set("applyUrl", e.target.value)} />
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={f.directApply} onChange={(e) => set("directApply", e.target.checked)} />
            <span>Also accept “Direct apply” (candidates send only what they choose: a note and optionally their CV)</span>
          </label>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={getHints}>
              JD quality hints ☁️
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Publish
            </button>
          </div>
        </form>
        {hints && (
          <div className="jw-hints">
            <h3 className="jw-md-h">
              JD quality &amp; inclusive language <WhereBadge where="CLOUD" engine="cloud" />
            </h3>
            <SimpleMarkdown text={hints} />
          </div>
        )}
      </section>

      {mine.length > 0 && (
        <section className="panel jw-settings-section">
          <h2 className="panel-title">Your postings</h2>
          <ul className="jw-employer-jobs">
            {mine.map((j) => (
              <li key={j.id}>
                <strong>{j.title}</strong> · {j.location}
                {j.directApply && <DirectInbox jobId={j.id} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function DirectInbox({ jobId }: { jobId: string }) {
  const { services } = useSoarli();
  const [rows, setRows] = useState<Array<{ id: string; note: string; cvText: string; contact: string }>>([]);
  useEffect(() => subscribeDirectApplications(services.db, jobId, setRows), [services.db, jobId]);
  return (
    <details className="jw-inbox">
      <summary>Direct applications ({rows.length}) — in arrival order, not ranked</summary>
      {rows.map((r) => (
        <div key={r.id} className="jw-inbox-item">
          <p>{r.note}</p>
          {r.contact && <p className="field-hint">Contact: {r.contact}</p>}
          {r.cvText && (
            <details>
              <summary>CV (shared by the candidate)</summary>
              <pre className="jw-preview-text">{r.cvText}</pre>
            </details>
          )}
        </div>
      ))}
    </details>
  );
}
