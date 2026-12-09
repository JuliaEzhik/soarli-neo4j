/** Remote Config parameters (keys match remoteconfig.template.json). */
export interface RoutingConfig {
  /** Longest JD (chars) sent to Gemini Nano; the on-device prompt limit is 9216 tokens incl. the CV. */
  maxOnDeviceJdChars: number;
  /** JD excerpt length used in the fit prompt (CV + excerpt must fit on-device). */
  fitExcerptChars: number;
  /** Jobs below this local match score are hidden from "New positions". */
  minMatchScore: number;
  /** Feed jobs whose local-rules score is below this skip Gemini Nano (saves the on-device model for promising jobs). */
  triageMinScore: number;
  /** Hourly ingest by default; values below 60 are clamped to 60. */
  ingestIntervalMinutes: number;
  /** Cloud fallback model for hybrid calls. */
  cloudModel: string;
  /** Cloud model used with Grounding with Google Search. */
  researchModel: string;
}

export const RC_DEFAULTS: RoutingConfig = {
  maxOnDeviceJdChars: 12000,
  fitExcerptChars: 3500,
  minMatchScore: 55,
  triageMinScore: 40,
  ingestIntervalMinutes: 60,
  cloudModel: "gemini-3.5-flash-lite",
  researchModel: "gemini-3.8-flash",
};

export const MIN_INGEST_INTERVAL_MINUTES = 60;

export function clampIngestInterval(value: number): number {
  return Math.max(MIN_INGEST_INTERVAL_MINUTES, Number.isFinite(value) ? Math.round(value) : MIN_INGEST_INTERVAL_MINUTES);
}

export function readRoutingConfig(get: (key: keyof RoutingConfig) => string | number | undefined): RoutingConfig {
  const num = (k: keyof RoutingConfig) => {
    const v = Number(get(k));
    return Number.isFinite(v) && v > 0 ? v : (RC_DEFAULTS[k] as number);
  };
  const str = (k: keyof RoutingConfig) => {
    const v = get(k);
    return typeof v === "string" && v.trim() ? v.trim() : (RC_DEFAULTS[k] as string);
  };
  return {
    maxOnDeviceJdChars: num("maxOnDeviceJdChars"),
    fitExcerptChars: num("fitExcerptChars"),
    minMatchScore: num("minMatchScore"),
    triageMinScore: num("triageMinScore"),
    ingestIntervalMinutes: clampIngestInterval(num("ingestIntervalMinutes")),
    cloudModel: str("cloudModel"),
    researchModel: str("researchModel"),
  };
}
