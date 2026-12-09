import { analyzeJob, buildCardSnapshot, createApplication, jobFromUserInput, type Analysis, type Job } from "@soarli/core";
import { createApplicationDoc, JobCard, useSoarli } from "@soarli/ui";
import { useState } from "react";

interface PageCapture {
  url: string;
  title: string;
  text: string;
}

/** Runs in the page only when the user clicks "Analyze this page". Reads, returns, keeps nothing. */
function capturePage(): PageCapture {
  const selection = window.getSelection()?.toString().trim() ?? "";
  const root = document.querySelector("main") ?? document.body;
  return { url: location.href, title: document.title, text: (selection.length > 200 ? selection : root.innerText).slice(0, 40000) };
}

export function AnalyzePage() {
  const ctx = useSoarli();
  const { registry, profile, runner, cfg, online, services, user, toast } = ctx;
  const [state, setState] = useState<{ status: "idle" | "busy" | "done" | "error"; job?: Job; analysis?: Analysis; error?: string }>({ status: "idle" });
  const [saved, setSaved] = useState(false);

  async function analyze() {
    setState({ status: "busy" });
    setSaved(false);
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error("No active tab.");
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: capturePage });
      const page = res?.result as PageCapture | undefined;
      if (!page?.text) throw new Error("This page has no readable text.");
      const source = registry.forUrl(page.url) ?? registry.get("web");
      const job = jobFromUserInput(source, { url: page.url, text: page.text, pageTitle: page.title });
      const analysis = await analyzeJob(job, {
        cvText: profile.cvText,
        prefs: profile.prefs,
        runner,
        cfg,
        allowCloudParse: profile.allowCloudParse,
        online,
        dismissReasons: profile.dismissals.map((d) => d.reason).filter(Boolean),
        skipTriage: true,
      });
      setState({ status: "done", job, analysis });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setState({
        status: "error",
        error: /Cannot access|permission|activeTab/i.test(msg)
          ? "Chrome needs you to click the Soarli toolbar icon (or press Alt+Shift+J) on the job page first. Then press Analyze again."
          : msg,
      });
    }
  }

  async function addToTracker() {
    if (!user || !state.job) return;
    const card = buildCardSnapshot(state.job, state.analysis ?? null);
    await createApplicationDoc(
      services.db,
      user.uid,
      createApplication({
        company_name: card.company || "Unknown company",
        vacancy_title: card.title || "Untitled role",
        linkedin_url: state.job.sourceId === "linkedin" ? state.job.url : "",
        position_url: card.applyUrl,
        job_description: state.job.description,
        required_skills: state.analysis?.parsed.skills ?? [],
        status: "pre_applied",
        card,
        jobId: state.job.id,
      }),
      state.job.id,
    );
    setSaved(true);
    toast("Added to My applications", "success");
  }

  return (
    <section className="jw-page-panel">
      <div className="panel">
        <h2 className="panel-title">Analyze this page</h2>
        <p className="panel-desc">Reads the job post in the current tab only when you click, analyses it on this device, and stores nothing unless you add it to your tracker.</p>
        <button type="button" className="btn btn-primary" disabled={state.status === "busy"} onClick={analyze}>
          {state.status === "busy" ? "Analyzing on-device…" : "Analyze this page"}
        </button>
        {state.status === "error" && <p className="form-error">{state.error}</p>}
        {profile.cvText.length < 50 && <p className="field-hint">Tip: import your CV in Settings to get a match score and CV tips.</p>}
      </div>
      {state.status === "done" && state.job && (
        <JobCard
          card={buildCardSnapshot(state.job, state.analysis ?? null)}
          source={registry.get(state.job.sourceId)}
          analysis={state.analysis}
          footer={
            <div className="jw-card-actions">
              <button type="button" className="btn btn-primary btn-sm" disabled={saved} onClick={addToTracker}>
                {saved ? "Added ✓" : "Add to tracker"}
              </button>
            </div>
          }
        />
      )}
    </section>
  );
}
