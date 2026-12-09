import {
  applicationsToday,
  buildCardSnapshot,
  createApplication,
  dismissalsToday,
  duplicateLine,
  findDuplicates,
  isFreshJob,
  type DuplicateHit,
  type Analysis,
  type Application,
  type Job,
} from "@soarli/core";
import { useEffect, useMemo, useState } from "react";
import { createApplicationDoc } from "../services/data.ts";
import { isJobAlreadyApplied, isSeedJobAppliedById } from "../services/assistant/matchers.ts";
import { useSoarli } from "../state/SoarliProvider.tsx";
import { useAnalyses } from "../state/useAnalyses.ts";
import { WhereBadge } from "./Badge.tsx";
import { JobCard } from "./JobCard.tsx";
import { MotivationPanel } from "./MotivationPanel.tsx";
import { ResearchModal } from "./ResearchModal.tsx";

/** New posts join the board; seed/employer/user posts always can. Once on the board they stay until Applied / Not for me. */
function shouldAdmitToBoard(job: Job): boolean {
  if (job.postedBy === "user" || job.postedBy === "employer" || job.postedBy === "seed") return true;
  return isFreshJob(job);
}

export function FeedView({
  jobs,
  applications,
  newIds,
  onSeed,
  onOpenSettings,
}: {
  jobs: Job[];
  applications: Application[];
  newIds: Set<string>;
  onSeed?: () => void;
  onOpenSettings?: () => void;
}) {
  const ctx = useSoarli();
  const { profile, registry, user, services, updateProfile, toast } = ctx;
  const [showFiltered, setShowFiltered] = useState(false);
  const [research, setResearch] = useState<{ company: string; role: string } | null>(null);

  const freshJobs = useMemo(() => jobs.filter((j) => isFreshJob(j)), [jobs]);
  const dismissed = useMemo(() => new Set(profile.dismissals.map((d) => d.jobId)), [profile.dismissals]);
  const boardIds = useMemo(() => new Set(profile.boardJobIds ?? []), [profile.boardJobIds]);

  // Admit newly arrived roles onto the sticky board (local only).
  useEffect(() => {
    const admit = jobs
      .filter((j) => {
        if (!shouldAdmitToBoard(j) || dismissed.has(j.id) || boardIds.has(j.id)) return false;
        // Don't auto-bring back seed ads the user already Applied — daily/manual refresh does that.
        if (isSeedJobAppliedById(j, applications)) return false;
        return !isJobAlreadyApplied(j, applications);
      })
      .map((j) => j.id);
    if (!admit.length) return;
    void updateProfile((p) => ({
      ...p,
      boardJobIds: [...new Set([...(p.boardJobIds ?? []), ...admit])].slice(-500),
    }));
  }, [jobs, applications, dismissed, boardIds, updateProfile]);

  // Drop board cards that already match a tracker application (including apps without jobId).
  // Keep demo seed ads on the board so the feed stays useful for demos every day.
  useEffect(() => {
    const stale = [...boardIds].filter((id) => {
      const job = jobs.find((j) => j.id === id);
      if (!job || job.postedBy === "seed") return false;
      return isJobAlreadyApplied(job, applications);
    });
    if (!stale.length) return;
    const staleIds = new Set(stale);
    void updateProfile((p) => ({
      ...p,
      boardJobIds: (p.boardJobIds ?? []).filter((id) => !staleIds.has(id)),
    }));
  }, [jobs, applications, boardIds, updateProfile]);

  const candidates = useMemo(
    () =>
      jobs
        .filter((j) => boardIds.has(j.id) && !dismissed.has(j.id) && !isJobAlreadyApplied(j, applications))
        .sort((a, b) => b.postedAt - a.postedAt),
    [jobs, boardIds, dismissed, applications],
  );
  const { analyses, pending, running, paused, stop, run } = useAnalyses(candidates);

  const matches = candidates.filter((j) => analyses[j.id]?.passes);
  const filtered = candidates.filter((j) => analyses[j.id] && !analyses[j.id].passes);
  const unscored = candidates.filter((j) => !analyses[j.id]);
  const noCv = profile.cvText.trim().length < 50;
  const showCvHint = noCv && !profile.hideCvHint;

  // Day overview "I sent you N" = cards on the main board today (not dealbreaker rejects).
  const sentToday = useMemo(() => {
    const appliedN = applicationsToday(applications).length;
    const dismissedN = dismissalsToday(profile.dismissals).length;
    return matches.length + appliedN + dismissedN;
  }, [matches.length, applications, profile.dismissals]);

  const duplicates = useMemo(() => {
    const out = new Map<string, DuplicateHit>();
    for (const j of candidates) {
      const hit = findDuplicates({ company: j.company, title: j.title, jobId: j.id, url: j.url }, applications)[0];
      if (hit) out.set(j.id, hit);
    }
    return out;
  }, [candidates, applications]);

  async function markApplied(job: Job, analysis?: Analysis) {
    if (!user) return;
    const dup = duplicates.get(job.id);
    if (dup && !confirm(`${duplicateLine(dup)}\n\nAdd it to My applications anyway?`)) return;
    const card = buildCardSnapshot(job, analysis ?? null);
    const app = createApplication({
      company_name: card.company,
      vacancy_title: card.title,
      linkedin_url: job.sourceId === "linkedin" ? job.url : "",
      position_url: card.applyUrl,
      job_description: job.description,
      required_skills: analysis?.parsed.skills ?? [],
      status: "applied",
      appliedNow: true,
      card,
      jobId: job.id,
    });
    await createApplicationDoc(services.db, user.uid, app, job.id);
    await updateProfile((p) => ({
      ...p,
      boardJobIds: (p.boardJobIds ?? []).filter((id) => id !== job.id),
    }));
    toast(`Moved “${card.title}” to My applications`, "success");
  }

  async function dismiss(job: Job, reason: string) {
    await updateProfile((p) => ({
      ...p,
      dismissals: [...p.dismissals, { jobId: job.id, title: job.title, company: job.company, reason, at: Date.now() }].slice(-300),
      boardJobIds: (p.boardJobIds ?? []).filter((id) => id !== job.id),
    }));
  }

  const renderCard = (job: Job) => {
    const a = analyses[job.id];
    return (
      <JobCard
        key={job.id}
        card={buildCardSnapshot(job, a ?? null)}
        source={registry.get(job.sourceId)}
        analysis={a}
        isNew={newIds.has(job.id)}
        duplicateWarning={duplicates.has(job.id) ? duplicateLine(duplicates.get(job.id)!) : undefined}
        onApplied={() => markApplied(job, a)}
        onDismiss={(r) => dismiss(job, r)}
        onCompany={() => setResearch({ company: job.company || a?.parsed.company || "", role: job.title || a?.parsed.title || "" })}
      />
    );
  };

  return (
    <section className="jw-feed" aria-label="New positions">
      <MotivationPanel
        applications={applications}
        matches={matches.length}
        sentToday={sentToday}
        onOpenSettings={onOpenSettings}
        scoring={{ running, paused, pending, unscored: unscored.length, onStop: stop, onRun: run }}
      />

      {showCvHint && (
        <aside className="panel jw-hint" role="status">
          <span className="jw-hint-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
              <path d="M12 11v5.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="12" cy="8" r="1.1" fill="currentColor" />
            </svg>
          </span>
          <p className="jw-hint-text">
            Import your CV in <strong>Settings</strong> to get match scores, gaps and CV tips. It stays on this device.
          </p>
          <button type="button" className="icon-btn jw-hint-close" aria-label="Dismiss" onClick={() => updateProfile((p) => ({ ...p, hideCvHint: true }))}>
            ×
          </button>
        </aside>
      )}

      <div className="jw-feed-list">
        {matches.map(renderCard)}
        {!matches.length && (
          <div className="panel empty-state">
            <h2 className="empty-title">
              {running || (!paused && pending > 0)
                ? "Scoring jobs on your device…"
                : paused && pending > 0
                  ? "Scoring paused"
                  : "Board is clear"}
            </h2>
            <p className="empty-text">
              {paused && pending > 0
                ? "Hit Score to continue matching on this device. Roles stay here until you mark Applied or Not for me."
                : "New roles stay on this board until you press Applied or Not for me."}
            </p>
            {paused && unscored.length > 0 && (
              <button type="button" className="btn btn-primary btn-sm" onClick={run}>
                Score {unscored.length} jobs
              </button>
            )}
            {onSeed && (!candidates.length || (!matches.length && !running && pending === 0)) && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onSeed}>
                {candidates.length ? "Refresh demo jobs" : "Load demo jobs"}
              </button>
            )}
          </div>
        )}
      </div>

      {filtered.length > 0 && (
        <div className="jw-filtered">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowFiltered((v) => !v)}>
            {showFiltered ? "Hide" : "Show"} {filtered.length} filtered out on-device <WhereBadge where="LOCAL" engine="rules" />
          </button>
          {showFiltered && <div className="jw-feed-list is-filtered">{filtered.map(renderCard)}</div>}
        </div>
      )}

      {research && <ResearchModal company={research.company} role={research.role} onClose={() => setResearch(null)} />}
    </section>
  );
}
