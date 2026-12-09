import { emptyStep, newId, STEP_STATUSES, todayIso, type InterviewStep, type StepTask } from "@soarli/core";
import { useState } from "react";
import { addDays, combineDateAndTime, isoDateFromValue, toLocalTime } from "./dates.ts";
import { T } from "./labels.ts";

function BinIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
    </svg>
  );
}

export { BinIcon };

/** Memoway "Interview step" modal: before / after sections and follow-up tasks. */
export function StepModal({
  step,
  sortOrder,
  onSave,
  onDelete,
  onClose,
}: {
  step: InterviewStep | null;
  sortOrder: number;
  onSave: (step: InterviewStep) => Promise<string | null>;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const base = step ?? emptyStep(sortOrder);
  const [shortName, setShortName] = useState(base.short_name || base.title);
  const [withPeople, setWithPeople] = useState(base.with_people);
  const [date, setDate] = useState(isoDateFromValue(base.scheduled_at));
  const [time, setTime] = useState(toLocalTime(base.scheduled_at));
  const [duration, setDuration] = useState(base.duration_minutes?.toString() ?? "");
  const [status, setStatus] = useState(base.status);
  const [meeting, setMeeting] = useState(base.meeting_url);
  const [description, setDescription] = useState(base.description);
  const [notes, setNotes] = useState(base.notes);
  const [waitDays, setWaitDays] = useState(base.answer_wait_days?.toString() ?? "");
  const [answerOn, setAnswerOn] = useState(base.answer_expected_on ?? "");
  const [interviewNotes, setInterviewNotes] = useState(base.interview_notes);
  const [tasks, setTasks] = useState<StepTask[]>(base.tasks ?? []);
  const [msg, setMsg] = useState("");

  const patchTask = (id: string, patch: Partial<StepTask>) => setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  async function done(e?: React.FormEvent) {
    e?.preventDefault();
    const hasContent = shortName.trim() || withPeople || date || description || notes || interviewNotes || meeting;
    if (!hasContent) return onClose();
    const name = shortName.trim() || T.step_modal_title;
    const dur = Number(duration);
    const err = await onSave({
      ...base,
      title: name,
      short_name: name,
      with_people: withPeople.trim(),
      scheduled_at: combineDateAndTime(date, time),
      duration_minutes: duration && dur > 0 ? Math.round(dur) : null,
      status,
      meeting_url: meeting.trim(),
      description: description.trim(),
      notes: notes.trim(),
      answer_wait_days: waitDays === "" ? null : Number(waitDays),
      answer_expected_on: answerOn || null,
      interview_notes: interviewNotes.trim(),
      tasks,
    });
    if (err) setMsg(err);
    else onClose();
  }

  return (
    <div className="habit-modal-backdrop" onClick={(e) => e.target === e.currentTarget && done()}>
      <section className="panel habit-modal jobs-modal jobs-step-modal" role="dialog" aria-modal="true" aria-labelledby="step-modal-title">
        <header className="jobs-step-modal-head">
          <div className="jobs-step-modal-head-text">
            <h2 className="panel-title" id="step-modal-title">
              {step ? T.edit_step : T.step_modal_title}
            </h2>
            <p className="field-hint jobs-step-modal-subtitle">Changes save when you press Done</p>
          </div>
          <div className="jobs-step-modal-head-actions">
            {step && onDelete && (
              <button type="button" className="icon-btn jobs-delete-bin" aria-label={T.delete_step} title={T.delete_step} onClick={() => confirm(T.confirm_delete_step) && onDelete()}>
                <BinIcon />
              </button>
            )}
            <button type="button" className="icon-btn" aria-label={T.step_done} onClick={() => done()}>
              ×
            </button>
          </div>
        </header>
        <div className="jobs-step-modal-scroll">
          <form id="step-form" className="form-stack jobs-step-form" onSubmit={done}>
            <div className="jobs-step-section">
              <h3 className="jobs-step-section-title">{T.step_section_before}</h3>
              <label className="field">
                <span className="field-label">{T.step_short_name}</span>
                <span className="field-hint">{T.step_short_name_hint}</span>
                <input className="input" maxLength={80} placeholder={T.step_short_placeholder} value={shortName} onChange={(e) => setShortName(e.target.value)} autoFocus />
              </label>
              <label className="field">
                <span className="field-label">{T.step_with}</span>
                <input className="input" maxLength={300} placeholder={T.step_with_placeholder} value={withPeople} onChange={(e) => setWithPeople(e.target.value)} />
              </label>
              <div className="form-row">
                <label className="field">
                  <span className="field-label">{T.step_date}</span>
                  <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </label>
                <label className="field">
                  <span className="field-label">{T.step_time}</span>
                  <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                </label>
                <label className="field">
                  <span className="field-label">{T.step_duration}</span>
                  <span className="field-hint">{T.step_duration_hint}</span>
                  <input className="input" type="number" min={5} max={480} step={5} placeholder="60" value={duration} onChange={(e) => setDuration(e.target.value)} />
                </label>
              </div>
              <label className="field">
                <span className="field-label">{T.step_status}</span>
                <select className="input" value={status} onChange={(e) => setStatus(e.target.value as InterviewStep["status"])}>
                  {STEP_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {T.stepStatus[s]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">{T.step_meeting_url}</span>
                <span className="field-hint">{T.step_meeting_url_hint}</span>
                <input className="input" type="text" inputMode="url" autoComplete="url" maxLength={500} placeholder="https://meet.google.com/…" value={meeting} onChange={(e) => setMeeting(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">{T.step_description}</span>
                <span className="field-hint">{T.step_description_hint}</span>
                <textarea className="input textarea" rows={4} placeholder={T.step_description_placeholder} value={description} onChange={(e) => setDescription(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">{T.step_email_notes}</span>
                <span className="field-hint">{T.step_email_notes_hint}</span>
                <textarea className="input textarea" rows={4} placeholder={T.step_email_notes_placeholder} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
            </div>
            <div className="jobs-step-section">
              <h3 className="jobs-step-section-title">{T.step_section_after}</h3>
              <p className="field-hint">{T.step_section_after_hint}</p>
              <div className="form-row">
                <label className="field">
                  <span className="field-label">{T.step_wait_days}</span>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={365}
                    placeholder="7"
                    value={waitDays}
                    onChange={(e) => {
                      setWaitDays(e.target.value);
                      const n = Number(e.target.value);
                      if (e.target.value !== "" && Number.isFinite(n) && n >= 0) setAnswerOn(addDays(date, n));
                    }}
                  />
                </label>
                <label className="field">
                  <span className="field-label">{T.step_answer_on}</span>
                  <input className="input" type="date" value={answerOn} onChange={(e) => setAnswerOn(e.target.value)} />
                </label>
              </div>
              <label className="field">
                <span className="field-label">{T.step_interview_notes}</span>
                <span className="field-hint">{T.step_interview_notes_hint}</span>
                <textarea className="input textarea" rows={4} placeholder={T.step_interview_notes_placeholder} value={interviewNotes} onChange={(e) => setInterviewNotes(e.target.value)} />
              </label>
            </div>
            <div className="jobs-step-section jobs-step-section-tasks">
              <div className="jobs-step-section-head">
                <h3 className="jobs-step-section-title">{T.step_tasks}</h3>
                <p className="field-hint">{T.step_tasks_hint}</p>
              </div>
              <ul className="jobs-step-tasks">
                {tasks.map((task) => (
                  <li key={task.id} className={`jobs-step-task${task.done ? " is-done" : ""}`}>
                    <label className="jobs-step-task-check" title="Done">
                      <input type="checkbox" checked={task.done} onChange={(e) => patchTask(task.id, { done: e.target.checked })} />
                    </label>
                    <input className="input" data-task-title maxLength={200} placeholder={T.step_task_placeholder} value={task.title} onChange={(e) => patchTask(task.id, { title: e.target.value })} />
                    <button type="button" className="icon-btn" data-task-delete aria-label={T.delete} onClick={() => setTasks((ts) => ts.filter((t) => t.id !== task.id))}>
                      ×
                    </button>
                    <div className="jobs-step-task-meta">
                      <input className="input input-sm" type="date" aria-label={T.step_task_due} value={task.due_on ?? ""} onChange={(e) => patchTask(task.id, { due_on: e.target.value || null })} />
                      <label className="checkbox-field jobs-step-task-remind">
                        <input type="checkbox" checked={task.remind} onChange={(e) => patchTask(task.id, { remind: e.target.checked, due_on: task.due_on ?? (e.target.checked ? todayIso() : null) })} />
                        <span>{T.step_task_remind}</span>
                      </label>
                      {task.remind && <input className="input input-sm jobs-step-task-time" type="time" value={task.remind_at} onChange={(e) => patchTask(task.id, { remind_at: e.target.value })} />}
                    </div>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTasks((ts) => [...ts, { id: newId(), title: T.step_task_default, due_on: todayIso(), remind: false, remind_at: "09:00", done: false, sort_order: ts.length + 1 }])}
              >
                {T.step_task_add}
              </button>
            </div>
          </form>
        </div>
        <footer className="jobs-step-modal-foot">
          <span className="form-status">{msg}</span>
          <button type="submit" form="step-form" className="btn btn-primary" id="step-done-btn">
            {T.step_done}
          </button>
        </footer>
      </section>
    </div>
  );
}
