import type { AgentRun } from "@soarli/core";

const MAX_RUNS = 50;
let runs: AgentRun[] = [];
const listeners = new Set<() => void>();

/** Session trace of Manager runs (newest first). Also persisted to users/{uid}/agentRuns by the Manager. */
export function appendRun(run: AgentRun): void {
  runs = [run, ...runs.filter((r) => r.id !== run.id)].slice(0, MAX_RUNS);
  listeners.forEach((l) => l());
}

export function getRuns(): AgentRun[] {
  return runs;
}

export function clearRuns(): void {
  runs = [];
  listeners.forEach((l) => l());
}

export function onRuns(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
