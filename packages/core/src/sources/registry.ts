import { FEED_SOURCES } from "./feeds.ts";
import { customSource, employerSource, genericSource, PLATFORM_SOURCES } from "./platforms.ts";
import type { CustomSourceDef, JobSource } from "./types.ts";

/**
 * Plugin registry. UI code resolves icons, names and parsers exclusively through here,
 * so registering a new source never requires changes to the feed, card or tracker.
 */
export class SourceRegistry {
  private sources = new Map<string, JobSource>();

  constructor(initial: JobSource[] = []) {
    initial.forEach((s) => this.register(s));
  }

  register(source: JobSource): void {
    this.sources.set(source.id, source);
  }

  registerCustom(def: CustomSourceDef): JobSource {
    const s = customSource(def);
    this.register(s);
    return s;
  }

  unregister(id: string): void {
    this.sources.delete(id);
  }

  get(id: string | undefined): JobSource {
    return (id && this.sources.get(id)) || genericSource;
  }

  all(): JobSource[] {
    return [...this.sources.values()];
  }

  platforms(): JobSource[] {
    return this.all().filter((s) => s.kind === "platform" && s.id !== "employer");
  }

  /** Which platform a URL belongs to; falls back to the generic "career page" source. */
  forUrl(url: string): JobSource {
    return this.all().find((s) => s.matches(url)) ?? genericSource;
  }
}

export function createDefaultRegistry(custom: CustomSourceDef[] = []): SourceRegistry {
  const r = new SourceRegistry([...PLATFORM_SOURCES, ...FEED_SOURCES, employerSource, genericSource]);
  custom.forEach((c) => r.registerCustom(c));
  return r;
}
