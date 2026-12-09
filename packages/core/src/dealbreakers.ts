import { locationAllowed } from "./geo.ts";
import { canonicalCity, germanLevelRank } from "./parseLocal.ts";
import type { CompanySize, DealbreakerHit, ParsedJob, Preferences, RemotePreference } from "./types.ts";

export const DEFAULT_PREFERENCES: Preferences = {
  salaryFloor: 0,
  salaryCeiling: 0,
  permanentOnly: false,
  needsVisaSponsorship: false,
  germanLevel: "none",
  languages: [],
  countries: ["DE"],
  cities: [],
  companiesInclude: [],
  companiesExclude: [],
  companySizes: [],
  remotePreference: "ok",
  remoteOk: true,
  gender: "unspecified",
};

export function normalizePreferences(raw: Partial<Preferences> | undefined): Preferences {
  const incoming = raw ?? {};
  const p = { ...DEFAULT_PREFERENCES, ...incoming };
  if (!p.countries?.length) p.countries = ["DE"];
  // Older profiles only had remoteOk; honour an explicit false when remotePreference wasn't set.
  if (incoming.remotePreference == null && incoming.remoteOk === false) p.remotePreference = "no";
  if (!p.remotePreference) p.remotePreference = "ok";
  p.remoteOk = p.remotePreference !== "no";
  p.companiesInclude = p.companiesInclude ?? [];
  p.companiesExclude = p.companiesExclude ?? [];
  p.companySizes = p.companySizes ?? [];
  p.salaryCeiling = p.salaryCeiling ?? 0;
  p.languages = Array.isArray(incoming.languages) ? incoming.languages.filter((l) => l?.code) : p.languages ?? [];
  // Migrate older profiles that only had germanLevel.
  if (!p.languages.length && p.germanLevel && p.germanLevel !== "none") {
    p.languages = [{ code: "de", level: p.germanLevel }];
  }
  const de = p.languages.find((l) => l.code.toLowerCase() === "de");
  p.germanLevel = de?.level ?? (p.languages.length ? "none" : p.germanLevel || "none");
  return p;
}

function companyMatch(name: string, needles: string[]): boolean {
  const n = name.toLowerCase().trim();
  if (!n) return false;
  return needles.some((x) => {
    const t = x.toLowerCase().trim();
    return t.length >= 2 && (n.includes(t) || t.includes(n));
  });
}

/** Cheap heuristics from JD text / company blurb. */
export function detectCompanySize(text: string): CompanySize | "unknown" {
  const t = text.toLowerCase();
  if (/fortune\s*500|dax\s*40|dax\s*30|multinational|global enterprise|10[,.]?000\+?\s*employees|enterprise[- ]scale/.test(t)) return "large";
  if (/\b(500|1[,.]?000|5[,.]?000)\+?\s*employees|scale-?up|series\s*[cdef]\b|mittelstand/.test(t)) return "mid";
  if (/series\s*[ab]\b|seed[- ]stage|early[- ]stage|startup|start-up|y combinat|10-50\s*people|small team/.test(t)) return "startup";
  if (/\b(smb|sme|small business|family[- ]owned|boutique)\b/.test(t)) return "smb";
  if (/\b([1-9]\d?|1\d{2})\s*employees\b/.test(t)) return "smb";
  return "unknown";
}

function remoteAllowed(job: ParsedJob, pref: RemotePreference): DealbreakerHit | null {
  const locRemote = /remote/i.test(job.location);
  const isRemote = job.remote === "remote" || locRemote;
  if (pref === "only" && !isRemote) {
    return { rule: "remote", reason: "You asked for remote-only roles" };
  }
  if (pref === "no" && job.remote === "remote") {
    return { rule: "remote", reason: "Remote-only role (you prefer on-site / hybrid)" };
  }
  return null;
}

/**
 * Dealbreaker filter. Runs on-device only: salary, visa, language, geography,
 * company lists and size meet the job here, so it never touches the network.
 */
export function checkDealbreakers(job: ParsedJob, prefs: Preferences, jdText = ""): DealbreakerHit[] {
  const p = normalizePreferences(prefs);
  const hits: DealbreakerHit[] = [];

  if (p.salaryFloor > 0) {
    const top = job.salaryMax || job.salaryMin;
    if (top > 0 && top < p.salaryFloor) {
      hits.push({ rule: "salary", reason: `Salary up to ${Math.round(top / 1000)}k is below your floor` });
    }
  }
  if (p.salaryCeiling > 0) {
    const bottom = job.salaryMin || job.salaryMax;
    if (bottom > 0 && bottom > p.salaryCeiling) {
      hits.push({ rule: "salary", reason: `Salary from ${Math.round(bottom / 1000)}k is above your ceiling` });
    }
  }

  if (p.permanentOnly && job.contractType !== "permanent" && job.contractType !== "unknown") {
    const label = job.contractType.replace("_", "-");
    hits.push({ rule: "contract", reason: `${label[0].toUpperCase()}${label.slice(1)} contract` });
  }

  if (p.needsVisaSponsorship && job.visaSponsorship === "no") {
    hits.push({ rule: "visa", reason: "No visa sponsorship" });
  }

  const need = germanLevelRank(job.germanLevel);
  const have = germanLevelRank(p.germanLevel);
  if (need > have && need >= germanLevelRank("B1")) {
    hits.push({ rule: "german", reason: `Requires German ${job.germanLevel}` });
  }

  const remoteHit = remoteAllowed(job, p.remotePreference);
  if (remoteHit) hits.push(remoteHit);

  if (!locationAllowed(job.location, p.countries, p.remotePreference !== "no")) {
    hits.push({ rule: "country", reason: `Location ${job.location || "(empty)"} is outside your countries` });
  }

  if (p.cities.length) {
    const wanted = p.cities.map((c) => canonicalCity(c).toLowerCase());
    const loc = job.location.toLowerCase();
    const cityOk = wanted.some((c) => loc.includes(c)) || (loc && wanted.some((c) => canonicalCity(job.location).toLowerCase().includes(c)));
    const countryWide = detectCountryWide(job.location);
    const remoteOk = p.remotePreference !== "no" && (job.remote === "remote" || countryWide);
    if (!cityOk && !remoteOk && loc) {
      hits.push({ rule: "city", reason: `Location ${job.location} is not in your cities` });
    }
  }

  if (p.companiesExclude.length && companyMatch(job.company, p.companiesExclude)) {
    hits.push({ rule: "company", reason: `Excluded company: ${job.company}` });
  }
  if (p.companiesInclude.length && job.company && !companyMatch(job.company, p.companiesInclude)) {
    hits.push({ rule: "company", reason: `${job.company || "Unknown company"} is not on your include list` });
  }

  if (p.companySizes.length) {
    const size = detectCompanySize(`${job.company}\n${jdText}\n${job.title}`);
    if (size !== "unknown" && !p.companySizes.includes(size)) {
      hits.push({ rule: "company_size", reason: `Company looks ${size}; you asked for ${p.companySizes.join("/")}` });
    }
  }

  return hits;
}

function detectCountryWide(location: string): boolean {
  return /^\s*(germany|deutschland|austria|switzerland|netherlands|france|spain|europe|eu|eea|remote[^a-z]*)\s*$/i.test(location.trim());
}

/** Short prefs blurb for on-device fit prompts (no PII). */
export function prefsPromptBlock(prefs: Preferences): string {
  const p = normalizePreferences(prefs);
  const bits = [
    p.countries.length ? `Countries: ${p.countries.join(", ")}` : "",
    p.cities.length ? `Cities: ${p.cities.join(", ")}` : "",
    p.remotePreference === "only" ? "Remote only" : p.remotePreference === "no" ? "On-site/hybrid preferred" : "Remote OK",
    p.salaryFloor > 0 ? `Salary floor €${p.salaryFloor}` : "",
    p.salaryCeiling > 0 ? `Salary ceiling €${p.salaryCeiling}` : "",
    p.companySizes.length ? `Company size: ${p.companySizes.join(", ")}` : "",
    p.companiesInclude.length ? `Only companies: ${p.companiesInclude.join(", ")}` : "",
    p.companiesExclude.length ? `Exclude companies: ${p.companiesExclude.join(", ")}` : "",
    p.permanentOnly ? "Permanent only" : "",
  ].filter(Boolean);
  return bits.length ? `Candidate search prefs: ${bits.join("; ")}.` : "";
}
