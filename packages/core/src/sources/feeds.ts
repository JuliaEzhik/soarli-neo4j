import { detectContractType } from "../parseLocal.ts";
import { decodeEntities, hashString, htmlToText } from "../text.ts";
import type { Job } from "../types.ts";
import type { FeedConfig, FetchText, JobSource, ParseInput } from "./types.ts";
import { xmlAttr, xmlBlocks, xmlText } from "./xml.ts";

const MAX_DESCRIPTION = 20000;

/** A date-only value, update, or fetch time can order the feed, but isn't a publication instant. */
function publicationDate(raw: string | undefined): Pick<Job, "publishedAt"> {
  if (!raw || !/\d{1,2}:\d{2}/.test(raw) || !/(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(raw.trim())) return {};
  const publishedAt = Date.parse(raw);
  return Number.isFinite(publishedAt) ? { publishedAt } : {};
}

function feedJobId(feed: FeedConfig, externalId: string): string {
  return `${feed.type}-${(feed.token ?? hashString(feed.url ?? "")).toLowerCase()}-${externalId}`.replace(/[^\w-]/g, "_");
}

/** Keep LinkedIn profile links that HTML→text would drop; they're the only legit HR-contact URLs. */
function profileLinks(html: string): string {
  const links = [...new Set(html.match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[\w\-%]+\/?/gi) ?? [])];
  return links.length ? `\n\nContact links: ${links.join(" ")}` : "";
}

function hostMatcher(domains: string[]) {
  return (url: string) => {
    try {
      const h = new URL(url).hostname.toLowerCase();
      return domains.some((d) => h === d || h.endsWith(`.${d}`));
    } catch {
      return false;
    }
  };
}

function genericParse(sourceId: string) {
  return (input: ParseInput): Partial<Job> => ({ sourceId, url: input.url ?? "", description: input.text ?? "" });
}

interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  content?: string;
  first_published?: string;
  updated_at?: string;
  company_name?: string;
}

export const greenhouseSource: JobSource = {
  id: "greenhouse",
  name: "Greenhouse",
  icon: "🌱",
  kind: "feed",
  domains: ["greenhouse.io"],
  matches: hostMatcher(["greenhouse.io"]),
  async fetchNewJobs(feed, fetchText: FetchText) {
    const raw = await fetchText(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(feed.token ?? "")}/jobs?content=true`);
    const data = JSON.parse(raw) as { jobs?: GreenhouseJob[] };
    return (data.jobs ?? []).map((j) => {
      const html = j.content ?? "";
      const description = (htmlToText(html) + profileLinks(decodeEntities(html))).slice(0, MAX_DESCRIPTION);
      return {
        id: feedJobId(feed, String(j.id)),
        sourceId: "greenhouse",
        feedId: feed.id,
        externalId: String(j.id),
        title: j.title,
        company: j.company_name || feed.company,
        location: j.location?.name ?? "",
        url: j.absolute_url,
        applyUrl: j.absolute_url,
        description,
        postedAt: Date.parse(j.first_published ?? j.updated_at ?? "") || Date.now(),
        ...publicationDate(j.first_published),
        contractType: detectContractType(description),
        postedBy: "ingest" as const,
      };
    });
  },
  parseJob: genericParse("greenhouse"),
};

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  categories?: { location?: string; commitment?: string };
  descriptionPlain?: string;
  description?: string;
  lists?: Array<{ text: string; content: string }>;
  additionalPlain?: string;
  additional?: string;
}

export const leverSource: JobSource = {
  id: "lever",
  name: "Lever",
  icon: "⚙️",
  kind: "feed",
  domains: ["lever.co"],
  matches: hostMatcher(["lever.co"]),
  async fetchNewJobs(feed, fetchText) {
    const raw = await fetchText(`https://api.lever.co/v0/postings/${encodeURIComponent(feed.token ?? "")}?mode=json`);
    const data = JSON.parse(raw) as LeverPosting[];
    return (Array.isArray(data) ? data : []).map((p) => {
      const lists = (p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n\n");
      const commitment = p.categories?.commitment ?? "";
      const description = [p.descriptionPlain ?? htmlToText(p.description ?? ""), lists, p.additionalPlain ?? "", commitment ? `Commitment: ${commitment}` : ""]
        .filter(Boolean)
        .join("\n\n")
        .concat(profileLinks(`${p.additional ?? ""}${p.description ?? ""}`))
        .slice(0, MAX_DESCRIPTION);
      return {
        id: feedJobId(feed, p.id),
        sourceId: "lever",
        feedId: feed.id,
        externalId: p.id,
        title: p.text,
        company: feed.company,
        location: p.categories?.location ?? "",
        url: p.hostedUrl,
        applyUrl: p.applyUrl ?? p.hostedUrl,
        description,
        postedAt: p.createdAt ?? Date.now(),
        contractType: detectContractType(`${commitment}\n${description}`),
        postedBy: "ingest" as const,
      };
    });
  },
  parseJob: genericParse("lever"),
};

export const personioSource: JobSource = {
  id: "personio",
  name: "Personio",
  icon: "🟣",
  kind: "feed",
  domains: ["jobs.personio.de", "jobs.personio.com"],
  matches: hostMatcher(["jobs.personio.de", "jobs.personio.com"]),
  async fetchNewJobs(feed, fetchText) {
    const token = feed.token ?? "";
    const xml = await fetchText(`https://${encodeURIComponent(token)}.jobs.personio.de/xml`);
    return xmlBlocks(xml, "position").map((pos) => {
      const id = xmlText(pos, "id");
      const parts = xmlBlocks(pos, "jobDescription").map((d) => `${xmlText(d, "name")}\n${htmlToText(xmlText(d, "value"))}`);
      const employment = xmlText(pos, "employmentType");
      const salary = xmlBlocks(pos, "salaryInformation")[0];
      const salaryText = salary ? `${xmlText(salary, "min")}–${xmlText(salary, "max")} ${xmlText(salary, "currencyCode")}`.replace(/–\s/, " ") : "";
      const rawHtml = xmlBlocks(pos, "value").join("");
      const description = [parts.join("\n\n"), employment ? `Employment type: ${employment}` : "", salaryText ? `Salary: ${salaryText}` : ""]
        .filter(Boolean)
        .join("\n\n")
        .concat(profileLinks(rawHtml))
        .slice(0, MAX_DESCRIPTION);
      const url = `https://${token}.jobs.personio.de/job/${id}`;
      return {
        id: feedJobId(feed, id),
        sourceId: "personio",
        feedId: feed.id,
        externalId: id,
        title: xmlText(pos, "name"),
        company: xmlText(pos, "subcompany") || feed.company,
        location: xmlText(pos, "office"),
        url,
        applyUrl: `${url}#apply`,
        description,
        postedAt: Date.parse(xmlText(pos, "createdAt")) || Date.now(),
        contractType: employment === "permanent" ? "permanent" : detectContractType(`${employment}\n${description}`),
        salaryText: salaryText || undefined,
        postedBy: "ingest" as const,
      };
    });
  },
  parseJob: genericParse("personio"),
};

export const rssSource: JobSource = {
  id: "rss",
  name: "Career page RSS/Atom",
  icon: "📡",
  kind: "feed",
  domains: [],
  matches: () => false,
  async fetchNewJobs(feed, fetchText) {
    const xml = await fetchText(feed.url ?? "");
    const items = xmlBlocks(xml, "item");
    const entries = items.length ? items : xmlBlocks(xml, "entry");
    return entries.map((it) => {
      const link = xmlText(it, "link") || xmlAttr(it, "link", "href");
      const guid = xmlText(it, "guid") || xmlText(it, "id") || link;
      const html = xmlText(it, "content:encoded") || xmlText(it, "description") || xmlText(it, "content") || xmlText(it, "summary");
      const description = (htmlToText(html) + profileLinks(html)).slice(0, MAX_DESCRIPTION);
      return {
        id: feedJobId(feed, hashString(guid)),
        sourceId: "rss",
        feedId: feed.id,
        externalId: guid,
        title: htmlToText(xmlText(it, "title")),
        company: feed.company,
        location: xmlText(it, "location") || xmlText(it, "job:location") || feed.city || "",
        url: link,
        applyUrl: link,
        description,
        postedAt: Date.parse(xmlText(it, "pubDate") || xmlText(it, "updated") || xmlText(it, "published")) || Date.now(),
        ...publicationDate(xmlText(it, "pubDate") || xmlText(it, "published")),
        contractType: detectContractType(description),
        postedBy: "ingest" as const,
      };
    });
  },
  parseJob: genericParse("rss"),
};

export const FEED_SOURCES = [greenhouseSource, leverSource, personioSource, rssSource];
