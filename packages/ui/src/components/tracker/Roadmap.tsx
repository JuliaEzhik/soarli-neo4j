import { buildRoadmapItems, currentRoadmapKey, daysBetween, daysInCurrentStatus, isHttpUrl, type Application, type InterviewStep } from "@soarli/core";
import { useState } from "react";
import { combineDateAndTime, formatDate, isoDateFromValue, toLocalTime } from "./dates.ts";
import { T } from "./labels.ts";
import { BinIcon } from "./StepModal.tsx";

function daysLabel(n: number | null): string {
  if (n == null) return "";
  if (n === 0) return T.roadmap.same_day;
  if (n === 1) return T.roadmap.day_one;
  return T.roadmap.days(n);
}

function waitLabel(step: InterviewStep): string {
  const days = step.answer_wait_days;
  const until = step.answer_expected_on;
  if (days == null && !until) return "";
  if (days != null && until) return T.wait_until(days, formatDate(until));
  if (days != null) return T.wait_days_only(days);
  return T.wait_date(formatDate(until));
}

export function roadmapSummary(app: Application): string {
  const d = daysInCurrentStatus(app);
  return d != null ? T.roadmap.current_days(Math.max(0, d)) : "";
}

/** Memoway status roadmap: status events and interview steps on one timeline. */
export function Roadmap({
  app,
  onEditStep,
  onDeleteStep,
  onDeleteStatus,
  onStatusDate,
  onStepDate,
}: {
  app: Application;
  onEditStep: (s: InterviewStep) => void;
  onDeleteStep: (id: string) => void;
  onDeleteStatus: (id: string) => void;
  onStatusDate: (eventId: string, date: string) => void;
  onStepDate: (stepId: string, iso: string | null) => void;
}) {
  const [openTasks, setOpenTasks] = useState<Set<string>>(new Set());
  const nodes = buildRoadmapItems(app);
  if (!nodes.length) return <ol className="jobs-status-roadmap"><li className="jobs-roadmap-empty">{T.roadmap.empty}</li></ol>;
  const currentKey = currentRoadmapKey(app, nodes);
  const canDeleteStatus = app.status_history.length > 1;

  return (
    <ol className="jobs-status-roadmap">
      {nodes.map((item, idx) => {
        const prev = idx > 0 ? nodes[idx - 1] : null;
        const gapDays = prev ? daysBetween(prev.at, item.at) : null;
        const gap = gapDays == null ? null : <span className="jobs-roadmap-gap">{daysLabel(gapDays)}</span>;
        const isCurrent = `${item.kind}-${item.id}` === currentKey;

        if (item.kind === "status") {
          const ev = item.event;
          return (
            <li key={`s-${ev.id}`} className={`jobs-roadmap-item${isCurrent ? " is-current" : ""}`}>
              <span className="jobs-roadmap-dot" aria-hidden="true" />
              <div className="jobs-roadmap-body">
                <div className="jobs-roadmap-card-head">
                  <div>
                    <div className="jobs-roadmap-kind">{T.roadmap.kind_status}</div>
                    <div className="jobs-roadmap-title">{T.statusLabel[ev.to_status] ?? ev.to_status}</div>
                  </div>
                  {canDeleteStatus && (
                    <button type="button" className="icon-btn jobs-delete-bin" aria-label={T.delete_status} title={T.delete_status} onClick={() => confirm(T.confirm_delete_status) && onDeleteStatus(ev.id)}>
                      <BinIcon />
                    </button>
                  )}
                </div>
                <div className="jobs-roadmap-meta">
                  <input className="input input-sm jobs-roadmap-date" type="date" value={isoDateFromValue(ev.changed_at)} onChange={(e) => e.target.value && onStatusDate(ev.id, e.target.value)} />
                  {gap}
                </div>
              </div>
            </li>
          );
        }

        const s = item.step;
        const open = openTasks.has(s.id);
        const tasks = s.tasks ?? [];
        const openCount = tasks.filter((t) => !t.done).length;
        const wait = waitLabel(s);
        return (
          <li key={`p-${s.id}`} className={`jobs-roadmap-item jobs-step-item is-${s.status}${isCurrent ? " is-current" : ""}`}>
            <span className="jobs-roadmap-dot" aria-hidden="true" />
            <div className="jobs-roadmap-body">
              <div className="jobs-roadmap-card-head">
                <div>
                  <div className="jobs-roadmap-kind">{T.roadmap.kind_interview}</div>
                  <div className="jobs-roadmap-title">{s.short_name || s.title || T.step_modal_title}</div>
                </div>
                <div className="jobs-roadmap-card-end">
                  <span className="jobs-step-badge">{T.stepStatus[s.status]}</span>
                  <button type="button" className="icon-btn jobs-delete-bin" aria-label={T.delete_step} title={T.delete_step} onClick={() => confirm(T.confirm_delete_step) && onDeleteStep(s.id)}>
                    <BinIcon />
                  </button>
                </div>
              </div>
              {s.with_people && (
                <div className="jobs-roadmap-people">
                  {T.step_with_label}: {s.with_people}
                </div>
              )}
              {s.description && <p className="jobs-roadmap-desc">{s.description}</p>}
              {s.notes && <p className="jobs-roadmap-desc">{s.notes}</p>}
              {wait && <div className="jobs-roadmap-wait">{wait}</div>}
              {s.interview_notes && <p className="jobs-roadmap-desc">{s.interview_notes}</p>}
              {tasks.length > 0 && (
                <div className={`jobs-roadmap-tasks${open ? " is-open" : ""}`}>
                  <button
                    type="button"
                    className="jobs-roadmap-tasks-toggle"
                    aria-expanded={open}
                    onClick={() =>
                      setOpenTasks((set) => {
                        const n = new Set(set);
                        n.has(s.id) ? n.delete(s.id) : n.add(s.id);
                        return n;
                      })
                    }
                  >
                    <span className="jobs-roadmap-tasks-label">{T.roadmap.tasks}</span>
                    <span className="jobs-roadmap-tasks-count">{openCount > 0 ? openCount : tasks.length}</span>
                    <span className="jobs-roadmap-tasks-caret" aria-hidden="true" />
                  </button>
                  <ul className="jobs-roadmap-tasks-list">
                    {tasks.map((task) => (
                      <li key={task.id} className={`jobs-roadmap-task-item${task.done ? " is-done" : ""}`}>
                        <span className="jobs-roadmap-task-title">
                          {task.title || T.step_task_default}
                          {task.remind ? " ⏰" : ""}
                        </span>
                        <span className="jobs-roadmap-task-due">{task.due_on ? formatDate(task.due_on) : T.step_task_no_due}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="jobs-roadmap-meta">
                <input
                  className="input input-sm jobs-roadmap-date"
                  type="date"
                  aria-label={T.step_date}
                  value={isoDateFromValue(s.scheduled_at)}
                  onChange={(e) => onStepDate(s.id, combineDateAndTime(e.target.value, toLocalTime(s.scheduled_at)))}
                />
                <input
                  className="input input-sm jobs-roadmap-time"
                  type="time"
                  aria-label={T.step_time}
                  value={toLocalTime(s.scheduled_at)}
                  onChange={(e) => onStepDate(s.id, combineDateAndTime(isoDateFromValue(s.scheduled_at) || isoDateFromValue(new Date().toISOString()), e.target.value))}
                />
                {isHttpUrl(s.meeting_url) && (
                  <a className="jobs-step-join" href={s.meeting_url} target="_blank" rel="noopener noreferrer">
                    {T.step_join}
                  </a>
                )}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEditStep(s)}>
                  {T.edit_step}
                </button>
                {gap}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
