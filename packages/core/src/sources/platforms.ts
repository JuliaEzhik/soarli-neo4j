import { hashString } from "../text.ts";
import type { Job } from "../types.ts";
import type { CustomSourceDef, JobSource, ParseInput } from "./types.ts";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Split a page title like "Title | Company | LinkedIn" or "Title - Company - City | StepStone". */
function titleParts(pageTitle: string, platformWords: RegExp): string[] {
  return pageTitle
    .split(/\s[|–—-]\s|\s·\s/)
    .map((p) => p.trim())
    .filter((p) => p && !platformWords.test(p));
}

interface PlatformSpec {
  id: string;
  name: string;
  icon: string;
  domains: string[];
  /** Pull an id out of the URL so the same post isn't added twice. */
  externalId?: (url: URL) => string | null;
  /** Custom page-title parsing; default is [title, company, location]. */
  fromTitle?: (title: string) => Partial<Job>;
}

export function definePlatform(spec: PlatformSpec): JobSource {
  const platformWords = new RegExp(`^(${spec.name}|${spec.domains.map((d) => d.replace(/\./g, "\\.")).join("|")}|jobs?|jobsuche)$`, "i");
  return {
    id: spec.id,
    name: spec.name,
    icon: spec.icon,
    kind: "platform",
    domains: spec.domains,
    matches(url) {
      const h = hostOf(url);
      return !!h && spec.domains.some((d) => h === d || h.endsWith(`.${d}`));
    },
    parseJob(input: ParseInput): Partial<Job> {
      const out: Partial<Job> = { sourceId: spec.id, url: input.url ?? "", description: input.text?.trim() ?? "", postedBy: "user" };
      if (input.url) {
        try {
          const u = new URL(input.url);
          out.externalId = spec.externalId?.(u) ?? hashString(u.origin + u.pathname);
        } catch {
          /* pasted text without URL */
        }
      }
      if (input.pageTitle) {
        const fromTitle = spec.fromTitle?.(input.pageTitle);
        if (fromTitle) Object.assign(out, fromTitle);
        else {
          const [title, company, location] = titleParts(input.pageTitle, platformWords);
          Object.assign(out, { title: title ?? "", company: company ?? "", location: location ?? "" });
        }
      }
      return out;
    },
  };
}

export const linkedinSource = definePlatform({
  id: "linkedin",
  name: "LinkedIn",
  icon: "💼",
  domains: ["linkedin.com"],
  externalId: (u) => u.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)/)?.[1] ?? u.searchParams.get("currentJobId"),
  fromTitle: (t) => {
    // "Delivery Hero hiring Senior Product Analyst in Berlin, Germany | LinkedIn"
    const hiring = t.match(/^(?:\(\d+\)\s*)?(.+?) hiring (.+?)(?: in (.+?))? \| LinkedIn/i);
    if (hiring) return { company: hiring[1], title: hiring[2], location: hiring[3] ?? "" };
    const parts = titleParts(t.replace(/^\(\d+\)\s*/, ""), /^linkedin$/i);
    return { title: parts[0] ?? "", company: parts[1] ?? "", location: parts[2] ?? "" };
  },
});

export const xingSource = definePlatform({
  id: "xing",
  name: "XING",
  icon: "🟢",
  domains: ["xing.com"],
  externalId: (u) => u.pathname.match(/\/jobs\/[^/]*?-(\d+)/)?.[1] ?? null,
});

export const PLATFORM_SOURCES: JobSource[] = [
  linkedinSource,
  xingSource,
  definePlatform({ id: "stepstone", name: "StepStone", icon: "🟠", domains: ["stepstone.de", "stepstone.com"] }),
  definePlatform({ id: "indeed", name: "Indeed", icon: "🔵", domains: ["indeed.com", "indeed.de", "de.indeed.com"] }),
  definePlatform({ id: "glassdoor", name: "Glassdoor", icon: "🟩", domains: ["glassdoor.com", "glassdoor.de"] }),
  definePlatform({ id: "arbeitsagentur", name: "Arbeitsagentur", icon: "🏛️", domains: ["arbeitsagentur.de"] }),
];

/** Employer posts made through our own employer form. */
export const employerSource = definePlatform({ id: "employer", name: "Direct from employer", icon: "🏢", domains: [] });

/** Anything else: a company career page or arbitrary URL. */
export const genericSource = definePlatform({ id: "web", name: "Career page / other", icon: "🔗", domains: [] });

export function customSource(def: CustomSourceDef): JobSource {
  return definePlatform({ id: def.id, name: def.name, icon: def.icon || "🔗", domains: def.domains.map((d) => d.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "").toLowerCase()) });
}
