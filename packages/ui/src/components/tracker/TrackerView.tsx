import {
  APP_RESULTS,
  APP_STATUSES,
  archivePatch,
  changeStatus,
  companyId,
  unarchivePatch,
  type ApplicationDocument,
  createApplication,
  deleteStatusEvent,
  deleteStep,
  todayIso,
  trackerTotals,
  updateStatusEventDate,
  upsertStep,
  type Application,
  type AppResult,
  type AppStatus,
  type InterviewStep,
  type Job,
} from "@soarli/core";
import { useEffect, useMemo, useState } from "react";
import { persistApplication, mirrorApplicationsList } from "../../services/agents/persistApplication.ts";
import { createApplicationDoc } from "../../services/data.ts";
import { useGraphOptional } from "../../state/GraphProvider.tsx";
import { useSoarli } from "../../state/SoarliProvider.tsx";
import { ApplicationAiTools } from "./ApplicationAiTools.tsx";
import { JobCardBody } from "../JobCard.tsx";
import { T } from "./labels.ts";
import { Roadmap, roadmapSummary } from "./Roadmap.tsx";
import { RejectionCoachPanel } from "./RejectionCoachPanel.tsx";
import { WhatSoarliSees } from "./WhatSoarliSees.tsx";
import { BinIcon, StepModal } from "./StepModal.tsx";

type Filter = "all" | AppStatus;
const FILTERS: Filter[] = ["all", "pre_applied", "applied", "interviewing", "offer", "rejected"];

/** Next open interview round — Memoway iOS card helper. */
function nextInterviewStep(app: Application): InterviewStep | null {
  const open = app.interview_steps.filter((s) => s.status === "pending");
  if (!open.length) return null;
  return [...open].sort((a, b) => {
    if (a.scheduled_at && b.scheduled_at) return a.scheduled_at.localeCompare(b.scheduled_at);
    if (a.scheduled_at) return -1;
    if (b.scheduled_at) return 1;
    return a.sort_order - b.sort_order;
  })[0];
}

/** Soonest open follow-up task across interview steps (Memoway next-action). */
function nextOpenTask(app: Application): { title: string; due_on: string | null; stepId: string } | null {
  const tasks = app.interview_steps.flatMap((s) =>
    (s.tasks ?? [])
      .filter((t) => !t.done)
      .map((t) => ({ title: t.title || T.step_task_default, due_on: t.due_on, stepId: s.id, sort: t.sort_order })),
  );
  if (!tasks.length) return null;
  tasks.sort((a, b) => {
    if (a.due_on && b.due_on) return a.due_on.localeCompare(b.due_on);
    if (a.due_on) return -1;
    if (b.due_on) return 1;
    return a.sort - b.sort;
  });
  return tasks[0];
}

function matchesSearch(app: Application, needle: string): boolean {
  const q = needle.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    app.company_name,
    app.vacancy_title,
    app.notes,
    app.job_description,
    ...app.required_skills,
    app.card?.location ?? "",
    app.card?.summary ?? "",
    ...app.interview_steps.flatMap((s) => [s.short_name, s.title, s.with_people, s.notes, s.interview_notes]),
  ]
    .join("\n")
    .toLowerCase();
  return hay.includes(q);
}

function sortApplications(list: Application[]): Application[] {
  return [...list].sort((a, b) => {
    const na = nextInterviewStep(a)?.scheduled_at ?? "";
    const nb = nextInterviewStep(b)?.scheduled_at ?? "";
    if (na && nb) return na.localeCompare(nb);
    if (na) return -1;
    if (nb) return 1;
    return (b.updated_at || "").localeCompare(a.updated_at || "");
  });
}

/**
 * "My applications" — Memoway tracker + Spezlwirtschaft styling:
 * search, status chips, next-interview cards, roadmap process.
 */
export function TrackerView({
  applications,
  jobsById,
  onAskSoarli,
}: {
  applications: Application[];
  jobsById: Map<string, Job>;
  onAskSoarli?: (prompt: string) => void;
}) {
  const { services, user, registry, toast } = useSoarli();
  const graphCtx = useGraphOptional();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [stepModal, setStepModal] = useState<{ step: InterviewStep | null } | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 980px)").matches);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 980px)");
    const fn = () => setIsMobile(mq.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, []);

  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = useMemo(() => applications.filter((a) => a.archived).length, [applications]);
  const visible = useMemo(() => applications.filter((a) => !!a.archived === showArchived), [applications, showArchived]);
  const totals = useMemo(() => trackerTotals(visible), [visible]);
  const rows = useMemo(
    () =>
      sortApplications(
        visible.filter((a) => (filter === "all" || a.status === filter) && matchesSearch(a, query)),
      ),
    [visible, filter, query],
  );
  const active = applications.find((a) => a.id === activeId) ?? null;
  const isFiltered = filter !== "all" || query.trim().length > 0;
  const activeNext = active ? nextInterviewStep(active) : null;
  const activeTask = active ? nextOpenTask(active) : null;

  function listAfter(next: Application): Application[] {
    const i = applications.findIndex((a) => a.id === next.id);
    if (i >= 0) return applications.map((a, idx) => (idx === i ? next : a));
    return [...applications, next];
  }

  async function persist(next: Application) {
    if (!user) return;
    try {
      await persistApplication(services.db, user.uid, next, {
        graph: graphCtx?.graph,
        applications: listAfter(next),
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  }

  function guarded(fn: () => Application) {
    try {
      return persist(fn());
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  }

  return (
    <section className={`reading-layout jobs-layout jw-tracker fade-in${isMobile && active ? " is-detail-open" : ""}`} aria-labelledby="jw-tracker-title">
      <header className="panel jw-tracker-toolbar">
        <div className="jw-tracker-toolbar-top">
          <div className="jw-tracker-toolbar-main">
            <p className="jw-tracker-kicker">Pipeline</p>
            <h2 className="panel-title" id="jw-tracker-title">
              My applications
            </h2>
            <p className="panel-desc">
              {showArchived ? T.archived_note(visible.length) : visible.length ? T.note_items(visible.length) : T.note_empty}
            </p>
            {archivedCount || showArchived ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setShowArchived((v) => !v), setActiveId(null))}>
                {showArchived ? T.hide_archived : T.show_archived(archivedCount)}
              </button>
            ) : null}
          </div>
          <button type="button" className="btn btn-primary btn-sm jw-tracker-new" onClick={() => setNewOpen(true)}>
            {T.new}
          </button>
        </div>
        <div className="jw-tracker-stats" role="group" aria-label="Pipeline overview">
          {(
            [
              ["all", totals.all, "All"],
              ["pre_applied", totals.pre_applied, "Pre-applied"],
              ["applied", totals.applied, "Applied"],
              ["interviewing", totals.interviewing, "Interviewing"],
              ["offer", totals.offer, "Offer"],
              ["rejected", totals.rejected, "Rejected"],
            ] as const
          ).map(([key, value, label]) => (
            <button
              key={key}
              type="button"
              className={`jw-tracker-stat${filter === key ? " is-active" : ""}`}
              aria-pressed={filter === key}
              aria-label={`${label}: ${value}`}
              onClick={() => setFilter(key)}
            >
              <strong>{value}</strong>
              <span className="jw-tracker-stat-label">{label}</span>
            </button>
          ))}
        </div>
      </header>

      <div className="reading-body">
        <article className="panel reading-board jw-tracker-board">
          <div className="jw-tracker-search">
            <label className="jw-tracker-search-field">
              <span className="jw-tracker-search-icon" aria-hidden="true">⌕</span>
              <input
                className="input"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={T.search_placeholder}
                aria-label={T.search_placeholder}
              />
              {query.trim() && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQuery("")}>
                  {T.search_clear}
                </button>
              )}
            </label>
            <div className="jw-tracker-filters reading-filters" role="tablist" aria-label="Status filter">
              {FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="tab"
                  aria-selected={filter === f}
                  className={`btn btn-ghost btn-sm${filter === f ? " is-active" : ""}`}
                  onClick={() => setFilter(f)}
                >
                  {T.filter[f as keyof typeof T.filter]}
                </button>
              ))}
            </div>
          </div>

          {rows.length ? (
            <ul className="jw-tracker-list" id="jobs-list">
              {rows.map((it) => {
                const next = nextInterviewStep(it);
                return (
                  <li key={it.id}>
                    <button type="button" className={`jw-tracker-card-row${it.id === activeId ? " is-active" : ""}`} onClick={() => setActiveId(it.id)}>
                      <span className="jw-tracker-avatar" aria-hidden="true">
                        {(it.company_name || "?").slice(0, 1).toUpperCase()}
                      </span>
                      <span className="jw-tracker-card-main">
                        <span className="jw-tracker-card-top">
                          <span className="jw-tracker-role">{it.vacancy_title}</span>
                          <span className={`jw-tracker-status is-${it.status}`}>{T.statusLabel[it.status]}</span>
                        </span>
                        <span className="jw-tracker-company">{it.company_name}</span>
                        <span className="jw-tracker-meta">
                          {[
                            it.card?.postedAt
                              ? `Posted ${new Date(it.card.publishedAt ?? it.card.postedAt).toISOString().slice(0, 10)}`
                              : null,
                            it.applied_on ? `${T.applied_on} ${it.applied_on}` : null,
                            it.card?.matchScore ? `Fit ${it.card.matchScore}%` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        {next && (
                          <span className="jw-tracker-next">
                            <strong>{T.next_step}</strong>
                            <span>{next.short_name || next.title || T.step_modal_title}</span>
                            <em>{next.scheduled_at ? next.scheduled_at.slice(0, 16).replace("T", " ") : T.schedule_step}</em>
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div id="jobs-empty" className="empty-state">
              <h2 className="empty-title">{isFiltered ? T.search_empty_title : T.empty_title}</h2>
              <p className="empty-text">
                {isFiltered ? T.search_empty_text : `${T.empty_text} Tap ✅ Applied on a job card to add it here.`}
              </p>
              {isFiltered ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setQuery(""), setFilter("all"))}>
                  {T.search_clear}
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setNewOpen(true)}>
                  {T.new}
                </button>
              )}
            </div>
          )}
        </article>

        <aside className="panel reading-side jw-tracker-side">
          {active ? (
            <div id="job-detail" key={active.id}>
              <header className="jw-tracker-detail-head">
                <button type="button" className="btn btn-ghost btn-sm jobs-back-btn" onClick={() => setActiveId(null)}>
                  ← {T.back}
                </button>
                <p className="jw-tracker-kicker">{T.detail_kicker}</p>
                <h3 className="jw-tracker-detail-title">
                  {active.vacancy_title}
                </h3>
                <p className="jw-tracker-detail-company">{active.company_name}</p>
                <div className="jw-tracker-detail-pills">
                  <span className={`jw-tracker-status is-${active.status}`}>{T.statusLabel[active.status]}</span>
                  {active.applied_on && <span className="jw-tracker-pill">{T.applied_on} {active.applied_on}</span>}
                  {active.archived && <span className="jw-tracker-pill">{T.archived_badge}</span>}
                  {active.cv_version && <span className="jw-tracker-pill">CV {active.cv_version}</span>}
                </div>
              </header>

              {activeTask ? (
                <button
                  type="button"
                  className="jw-tracker-next-action"
                  onClick={() => {
                    const step = active.interview_steps.find((s) => s.id === activeTask.stepId) ?? null;
                    setStepModal({ step });
                  }}
                >
                  <span className="jw-tracker-kicker">{T.next_action}</span>
                  <strong>{activeTask.title}</strong>
                  <span>{activeTask.due_on ? `${T.step_task_due}: ${activeTask.due_on}` : T.step_task_no_due}</span>
                </button>
              ) : activeNext ? (
                <button type="button" className="jw-tracker-next-action" onClick={() => setStepModal({ step: activeNext })}>
                  <span className="jw-tracker-kicker">{T.next_step}</span>
                  <strong>{activeNext.short_name || activeNext.title || T.step_modal_title}</strong>
                  <span>{activeNext.scheduled_at ? activeNext.scheduled_at.slice(0, 16).replace("T", " ") : T.schedule_step}</span>
                  {activeNext.with_people ? <span>{activeNext.with_people}</span> : null}
                </button>
              ) : active.status !== "rejected" ? (
                <button type="button" className="jw-tracker-next-action is-add" onClick={() => setStepModal({ step: null })}>
                  <span className="jw-tracker-kicker">{T.next_action}</span>
                  <strong>{T.add_step}</strong>
                  <span>{T.process_title}</span>
                </button>
              ) : null}

              {active.status === "rejected" ? <WhatSoarliSees app={active} /> : null}
              {active.status === "rejected" ? <RejectionCoachPanel app={active} onAskSoarli={onAskSoarli} /> : null}

              <div className="jobs-roadmap-block jw-tracker-process">
                <div className="jobs-roadmap-head jobs-roadmap-head-actions">
                  <div>
                    <h4 className="jw-tracker-process-title">{T.process_title}</h4>
                    <p className="field-hint" style={{ margin: 0 }}>
                      {roadmapSummary(active)}
                    </p>
                    {active.status === "rejected" && <p className="field-hint">{T.steps_rejected_locked}</p>}
                  </div>
                  <div className="jobs-roadmap-add">
                    <button type="button" className="btn btn-ghost btn-sm" aria-expanded={menuOpen} aria-haspopup="menu" onClick={() => setMenuOpen((v) => !v)}>
                      {T.roadmap.add}
                      <span className="jobs-roadmap-add-caret" aria-hidden="true" />
                    </button>
                    {menuOpen && (
                      <div className="jobs-roadmap-add-menu" role="menu">
                        <button type="button" className="jobs-roadmap-add-item" role="menuitem" onClick={() => (setMenuOpen(false), setStatusOpen(true))}>
                          {T.roadmap.change_status}
                        </button>
                        {active.status !== "rejected" && (
                          <button type="button" className="jobs-roadmap-add-item" role="menuitem" onClick={() => (setMenuOpen(false), setStepModal({ step: null }))}>
                            {T.add_step}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <Roadmap
                  app={active}
                  onEditStep={(s) => setStepModal({ step: s })}
                  onDeleteStep={(id) => guarded(() => deleteStep(active, id))}
                  onDeleteStatus={(id) => guarded(() => deleteStatusEvent(active, id))}
                  onStatusDate={(id, date) => guarded(() => updateStatusEventDate(active, id, date))}
                  onStepDate={(id, iso) => guarded(() => ({ ...active, interview_steps: active.interview_steps.map((s) => (s.id === id ? { ...s, scheduled_at: iso } : s)) }))}
                />
              </div>

              {active.card && (
                <div className="jw-tracker-card">
                  <JobCardBody card={active.card} source={registry.get(active.card.sourceId)} />
                  <p className="jw-apply-line">
                    📝{" "}
                    <a href={active.card.applyUrl || active.card.url} target="_blank" rel="noopener noreferrer">
                      Application form
                    </a>
                  </p>
                </div>
              )}

              <DetailForm
                app={active}
                msg={msg}
                onSave={async (patch) => {
                  await persist({ ...active, ...patch });
                  setMsg(T.saved);
                }}
                onArchive={async () => {
                  await persist({ ...active, ...(active.archived ? unarchivePatch() : archivePatch()), company_id: active.company_id || companyId(active.company_name) });
                  toast(active.archived ? `Restored ${active.company_name}.` : `Archived ${active.company_name} — find it under “Show archived”.`);
                  setActiveId(null);
                }}
              />

              <ApplicationAiTools
                app={active}
                job={active.jobId ? jobsById.get(active.jobId) : undefined}
                onUpdate={persist}
                onAskSoarli={onAskSoarli}
              />
            </div>
          ) : (
            <p className="field-hint jw-tracker-side-hint">{T.select_hint}</p>
          )}
        </aside>
      </div>

      {newOpen && (
        <NewApplicationModal
          onClose={() => setNewOpen(false)}
          onCreate={async (data) => {
            if (!user) return;
            const draft = createApplication(data);
            const id = await createApplicationDoc(services.db, user.uid, draft);
            const app: Application = { ...draft, id };
            await mirrorApplicationsList(user.uid, {
              graph: graphCtx?.graph,
              applications: [...applications, app],
            });
            setNewOpen(false);
            setActiveId(id);
          }}
        />
      )}
      {statusOpen && active && (
        <StatusModal
          app={active}
          onClose={() => setStatusOpen(false)}
          onSave={async (status, date, result) => {
            await persist(changeStatus(active, status, { date, result, appliedNow: date === undefined }));
            setStatusOpen(false);
          }}
        />
      )}
      {stepModal && active && (
        <StepModal
          step={stepModal.step}
          sortOrder={active.interview_steps.length + 1}
          onClose={() => setStepModal(null)}
          onDelete={stepModal.step ? () => (guarded(() => deleteStep(active, stepModal.step!.id)), setStepModal(null)) : undefined}
          onSave={async (step) => {
            try {
              await persist(upsertStep(active, step));
              return null;
            } catch (e) {
              return e instanceof Error ? e.message : String(e);
            }
          }}
        />
      )}
    </section>
  );
}

function DetailForm({
  app,
  msg,
  onSave,
  onArchive,
}: {
  app: Application;
  msg: string;
  onSave: (patch: Partial<Application>) => Promise<void>;
  onArchive: () => void;
}) {
  const [cvVersion, setCvVersion] = useState(app.cv_version ?? "");
  const [documents, setDocuments] = useState<ApplicationDocument[]>(app.documents ?? []);
  const [docName, setDocName] = useState("");
  const [docUrl, setDocUrl] = useState("");
  const [company, setCompany] = useState(app.company_name);
  const [vacancy, setVacancy] = useState(app.vacancy_title);
  const [linkedin, setLinkedin] = useState(app.linkedin_url);
  const [position, setPosition] = useState(app.position_url);
  const [appliedOn, setAppliedOn] = useState(app.applied_on ?? "");
  const [description, setDescription] = useState(app.job_description || app.required_skills.join("\n"));
  const [notes, setNotes] = useState(app.notes);

  return (
    <form
      className="form-stack jw-tracker-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          company_name: company,
          vacancy_title: vacancy,
          linkedin_url: linkedin,
          position_url: position,
          applied_on: appliedOn || null,
          ...((appliedOn || null) !== app.applied_on ? { appliedAt: undefined } : {}),
          job_description: description,
          notes,
          cv_version: cvVersion.trim(),
          documents,
        });
      }}
    >
      <p className="jw-tracker-kicker">Details</p>
      <label className="field">
        <span className="field-label">{T.company}</span>
        <input className="input" required value={company} onChange={(e) => setCompany(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{T.vacancy}</span>
        <input className="input" required value={vacancy} onChange={(e) => setVacancy(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{T.linkedin}</span>
        <input className="input" type="url" placeholder="https://www.linkedin.com/jobs/view/..." value={linkedin} onChange={(e) => setLinkedin(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{T.position_url}</span>
        <span className="field-hint">{T.position_url_hint}</span>
        <input className="input" type="url" placeholder={T.position_url_placeholder} value={position} onChange={(e) => setPosition(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{T.applied_date}</span>
        <input className="input" type="date" value={appliedOn} onChange={(e) => setAppliedOn(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{T.description}</span>
        <span className="field-hint">{T.description_hint}</span>
        <textarea className="input textarea jobs-description-field" rows={8} placeholder={T.description_placeholder} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{T.notes}</span>
        <textarea className="input textarea" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{T.cv_version}</span>
        <span className="field-hint">{T.cv_version_hint}</span>
        <input className="input" maxLength={60} value={cvVersion} onChange={(e) => setCvVersion(e.target.value)} />
      </label>
      <div className="field">
        <span className="field-label">{T.documents}</span>
        <span className="field-hint">{T.documents_hint}</span>
        {documents.length ? (
          <ul className="jw-tracker-docs">
            {documents.map((d, i) => (
              <li key={`${d.name}-${i}`}>
                {d.url ? (
                  <a href={d.url} target="_blank" rel="noopener noreferrer">
                    {d.name}
                  </a>
                ) : (
                  d.name
                )}{" "}
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${d.name}`} onClick={() => setDocuments((all) => all.filter((_, j) => j !== i))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="jw-tracker-doc-add">
          <input className="input" placeholder={T.document_name} value={docName} onChange={(e) => setDocName(e.target.value)} />
          <input className="input" type="url" placeholder={T.document_url} value={docUrl} onChange={(e) => setDocUrl(e.target.value)} />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!docName.trim()}
            onClick={() => {
              const kind: ApplicationDocument["kind"] = /cover/i.test(docName) ? "cover_letter" : /portfolio|github/i.test(docName) ? "portfolio" : /cert/i.test(docName) ? "certificate" : /\b(cv|resume)\b/i.test(docName) ? "cv" : "other";
              setDocuments((all) => [...all, { name: docName.trim(), kind, ...(docUrl.trim() ? { url: docUrl.trim() } : {}), added_at: new Date().toISOString() }]);
              setDocName("");
              setDocUrl("");
            }}
          >
            {T.document_add}
          </button>
        </div>
      </div>
      <div className="form-actions jw-tracker-form-actions">
        <button type="submit" className="btn btn-primary btn-sm">
          {T.save}
        </button>
        <span className="form-status">{msg}</span>
        <button type="button" className="btn btn-sm jw-tracker-delete" onClick={onArchive} title="Archived applications are kept, never deleted">
          <BinIcon />
          {app.archived ? T.unarchive : T.archive}
        </button>
      </div>
    </form>
  );
}

function StatusModal({ app, onClose, onSave }: { app: Application; onClose: () => void; onSave: (s: AppStatus, date: string | undefined, r: AppResult) => void }) {
  const [status, setStatus] = useState<AppStatus>(app.status);
  const [date, setDate] = useState(todayIso());
  const [result, setResult] = useState<AppResult>(app.result || "pending");
  return (
    <div className="habit-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="panel habit-modal jobs-modal jobs-status-modal" role="dialog" aria-modal="true">
        <header className="habit-modal-head">
          <h2 className="panel-title">{T.roadmap.change_status}</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        <form className="form-stack" onSubmit={(e) => (e.preventDefault(), onSave(status, date, result))}>
          <label className="field">
            <span className="field-label">{T.status}</span>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as AppStatus)} autoFocus>
              {APP_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {T.statusLabel[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">{T.status_changed_on}</span>
            <input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">{T.result}</span>
            <select className="input" value={result} onChange={(e) => setResult(e.target.value as AppResult)}>
              {APP_RESULTS.map((r) => (
                <option key={r} value={r}>
                  {T.resultLabel[r]}
                </option>
              ))}
            </select>
          </label>
          <div className="form-actions">
            {app.status === "pre_applied" && status === "applied" && !app.applied_on && date === todayIso() && (
              <button type="button" className="btn" onClick={() => onSave(status, undefined, result)}>
                Mark applied now
              </button>
            )}
            <button type="submit" className="btn btn-primary">
              {T.save}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function NewApplicationModal({ onClose, onCreate }: { onClose: () => void; onCreate: (data: Parameters<typeof createApplication>[0]) => void }) {
  const [f, setF] = useState({ linkedin_url: "", position_url: "", company_name: "", vacancy_title: "", applied_on: todayIso(), status: "applied" as AppStatus, job_description: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  return (
    <div className="habit-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="panel habit-modal jobs-modal" role="dialog" aria-modal="true">
        <header className="habit-modal-head">
          <h2 className="panel-title">{T.new_title}</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        <form className="form-stack" onSubmit={(e) => (e.preventDefault(), onCreate({ ...f, applied_on: f.status === "pre_applied" ? null : f.applied_on || todayIso() }))}>
          <label className="field">
            <span className="field-label">{T.linkedin}</span>
            <input className="input" type="url" placeholder="https://www.linkedin.com/jobs/view/..." value={f.linkedin_url} onChange={set("linkedin_url")} />
          </label>
          <label className="field">
            <span className="field-label">{T.position_url}</span>
            <span className="field-hint">{T.position_url_hint}</span>
            <input className="input" type="url" placeholder={T.position_url_placeholder} value={f.position_url} onChange={set("position_url")} />
          </label>
          <label className="field">
            <span className="field-label">{T.company}</span>
            <input className="input" required value={f.company_name} onChange={set("company_name")} />
          </label>
          <label className="field">
            <span className="field-label">{T.vacancy}</span>
            <input className="input" required value={f.vacancy_title} onChange={set("vacancy_title")} />
          </label>
          <label className="field">
            <span className="field-label">{T.applied_date}</span>
            <input className="input" type="date" disabled={f.status === "pre_applied"} value={f.status === "pre_applied" ? "" : f.applied_on} onChange={set("applied_on")} />
          </label>
          <label className="field">
            <span className="field-label">{T.status}</span>
            <select className="input" value={f.status} onChange={set("status")}>
              {APP_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {T.statusLabel[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">{T.description}</span>
            <span className="field-hint">{T.description_hint}</span>
            <textarea className="input textarea jobs-description-field" rows={8} placeholder={T.description_placeholder} value={f.job_description} onChange={set("job_description")} />
          </label>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary">
              {T.create}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
