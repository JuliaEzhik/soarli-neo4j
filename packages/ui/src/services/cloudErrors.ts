/** Map cloud/SDK failures to plain user-facing sentences (log details to the console only). */

export class CloudUnavailable extends Error {
  constructor(message = "Cloud AI isn't set up here.") {
    super(message);
    this.name = "CloudUnavailable";
  }
}

export function plainCloudError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (typeof console !== "undefined") console.warn("[soarli] cloud error:", raw);
  if (err instanceof CloudUnavailable || /CloudUnavailable/i.test(raw)) {
    return "Cloud AI isn't set up here, so I wrote it on this device.";
  }
  if (/api key|API_KEY|api-key|400|firebasevertexai|PERMISSION_DENIED|invalid.*key/i.test(raw)) {
    return "Cloud AI isn't set up here, so I wrote it on this device.";
  }
  if (/offline|Failed to fetch|network|NETWORK/i.test(raw)) {
    return "You're offline — I wrote it on this device instead.";
  }
  if (/429|quota|RESOURCE_EXHAUSTED|rate limit/i.test(raw)) {
    return "Cloud is busy right now — I wrote it on this device instead.";
  }
  return "Cloud draft didn't work, so I wrote it on this device.";
}
