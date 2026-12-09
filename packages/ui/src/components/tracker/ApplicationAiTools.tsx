import type { Application, Job } from "@soarli/core";
import { useState } from "react";
import { sendDirectApplication } from "../../services/data.ts";
import { useSoarli } from "../../state/SoarliProvider.tsx";

/**
 * Short line shown in Soarli chat for Research company.
 * The cloud call uses the full researchPrompt(company, role) briefing template.
 */
export function companyResearchChatPrompt(company: string, role: string): string {
  return `I'm preparing for an interview at **${company}** for the position of **${role}**, give me an overview about company.`;
}

/**
 * Short line shown in Soarli chat for Interview prep.
 * The cloud call uses interviewPrepBriefingPrompt with tracker + profile context.
 */
export function interviewPrepChatPrompt(company: string, role: string): string {
  return `Help me prepare for interviews at **${company}** for the **${role}**.`;
}

export function linkedInRedraftChatPrompt(company: string, role: string, hrFirstName?: string): string {
  const to = hrFirstName?.trim() ? ` addressed to ${hrFirstName.trim()}` : "";
  return [
    `Draft a concise LinkedIn outreach message${to} for the ${role} role at ${company}.`,
    "Write 2–3 sentences in first person, professional tone, no placeholders, explaining interest and fit.",
  ].join(" ");
}

/** AI helpers open Soarli with a prepared prompt for this application. */
export function ApplicationAiTools({
  app,
  job,
  onAskSoarli,
}: {
  app: Application;
  job?: Job;
  onUpdate: (a: Application) => Promise<void>;
  onAskSoarli?: (prompt: string) => void;
}) {
  const [direct, setDirect] = useState(false);
  const hrFirst = app.card?.hrContact?.name?.split(" ")[0];

  function ask(prompt: string) {
    onAskSoarli?.(prompt);
  }

  return (
    <div className="jw-ai-tools">
      <h4 className="jw-md-h">AI helpers</h4>
      <div className="form-actions">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!onAskSoarli}
          onClick={() => ask(companyResearchChatPrompt(app.company_name, app.vacancy_title))}
        >
          Research company ☁️
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!onAskSoarli}
          onClick={() => ask(interviewPrepChatPrompt(app.company_name, app.vacancy_title))}
        >
          Interview prep chat ☁️
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!onAskSoarli}
          onClick={() => ask(linkedInRedraftChatPrompt(app.company_name, app.vacancy_title, hrFirst))}
        >
          Redraft message ☁️
        </button>
        {job?.directApply && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDirect(true)}>
            Direct apply…
          </button>
        )}
      </div>
      <p className="field-hint">☁️ = opens a new Soarli chat with a ready prompt (same as typing it yourself).</p>
      {direct && job && <DirectApplyModal job={job} onClose={() => setDirect(false)} />}
    </div>
  );
}

/** Sends only what the candidate ticks: a note, optionally the CV text, optionally a contact line. */
function DirectApplyModal({ job, onClose }: { job: Job; onClose: () => void }) {
  const { services, user, profile, toast } = useSoarli();
  const [note, setNote] = useState("");
  const [contact, setContact] = useState("");
  const [includeCv, setIncludeCv] = useState(false);
  const [busy, setBusy] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    if (!confirm(`Send this to ${job.company}? Only the items shown here are sent.`)) return;
    setBusy(true);
    try {
      await sendDirectApplication(services.db, user.uid, job.id, { note: note.trim(), contact: contact.trim(), cvText: includeCv ? profile.cvText : "" });
      toast(`Sent to ${job.company}`, "success");
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="habit-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="panel habit-modal jobs-modal" role="dialog" aria-modal="true">
        <header className="habit-modal-head">
          <h2 className="panel-title">Direct apply · {job.company}</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        <form className="form-stack" onSubmit={send}>
          <p className="field-hint">This employer accepts direct applications. Nothing is sent unless you press Send, and only what you fill in below.</p>
          <label className="field">
            <span className="field-label">Note to the employer</span>
            <textarea className="input textarea" rows={4} required maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">How to reach you</span>
            <input className="input" maxLength={200} placeholder="email or phone" value={contact} onChange={(e) => setContact(e.target.value)} />
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={includeCv} disabled={!profile.cvText} onChange={(e) => setIncludeCv(e.target.checked)} />
            <span>Attach my CV ({profile.cvFileName || "imported text"}){!profile.cvText && " — import one in Settings first"}</span>
          </label>
          {includeCv && <pre className="jw-preview-text">{profile.cvText.slice(0, 1200)}{profile.cvText.length > 1200 ? "…" : ""}</pre>}
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Send
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
