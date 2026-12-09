import { hashString } from "../text.ts";
import type { Job } from "../types.ts";
import type { JobSource, ParseInput } from "./types.ts";

/** A job the user brought in by hand (pasted link/text, or "Analyze this page"). Nothing is fetched. */
export function jobFromUserInput(source: JobSource, input: ParseInput, now = Date.now()): Job {
  const parsed = source.parseJob(input);
  const text = input.text ?? "";
  const firstLine = text
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  const url = input.url ?? "";
  return {
    id: `${source.id}-${parsed.externalId ?? hashString(url || text)}`.replace(/[^\w-]/g, "_"),
    sourceId: source.id,
    title: parsed.title || firstLine?.slice(0, 140) || "Untitled role",
    company: parsed.company || "",
    location: parsed.location || "",
    url,
    applyUrl: parsed.applyUrl || url,
    description: parsed.description || text,
    postedAt: now,
    postedBy: "user",
    hrContact: parsed.hrContact ?? null,
  };
}
