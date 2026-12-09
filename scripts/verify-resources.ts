/**
 * Checks every Learning Coach resource URL and records the result in resources.verified.json.
 * The app only recommends resources with a recent successful check. Needs network access.
 *
 *   npm run verify:resources
 */
import { readFileSync, writeFileSync } from "node:fs";

interface Resource {
  id: string;
  url: string;
  /** Text that must appear on the page — a 200 alone can be a login wall or a generic landing page. */
  expect: string;
}

interface Check {
  ok: boolean;
  status: number | null;
  finalUrl: string | null;
  pageTitle?: string;
  checkedAt: string;
  error?: string;
}

const CATALOG = new URL("../packages/core/src/agents/resources.json", import.meta.url);
const OUT = new URL("../packages/core/src/agents/resources.verified.json", import.meta.url);
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function check(r: Resource): Promise<Check> {
  const checkedAt = new Date().toISOString();
  try {
    const res = await fetch(r.url, { redirect: "follow", headers: { "user-agent": UA, accept: "text/html,*/*" }, signal: AbortSignal.timeout(20000) });
    const html = await res.text();
    const pageTitle = /<title[^>]*>([^<]*)/i.exec(html)?.[1]?.replace(/\s+/g, " ").trim() || undefined;
    if (!res.ok) return { ok: false, status: res.status, finalUrl: res.url, pageTitle, checkedAt };
    const found = html.toLowerCase().includes(r.expect.toLowerCase());
    return { ok: found, status: res.status, finalUrl: res.url, pageTitle, checkedAt, ...(found ? {} : { error: `"${r.expect}" not on page` }) };
  } catch (e) {
    return { ok: false, status: null, finalUrl: null, checkedAt, error: e instanceof Error ? e.message : String(e) };
  }
}

const resources = JSON.parse(readFileSync(CATALOG, "utf8")) as Resource[];
const results: Record<string, Check> = {};
let ok = 0;
for (let i = 0; i < resources.length; i += 6) {
  const batch = resources.slice(i, i + 6);
  const checks = await Promise.all(batch.map(check));
  batch.forEach((r, j) => {
    results[r.id] = checks[j];
    if (checks[j].ok) ok++;
    const c = checks[j];
    console.log(`${c.ok ? "✔" : "✘"} ${String(c.status ?? "---").padEnd(4)} ${r.id.padEnd(24)} ${c.pageTitle ?? ""}${c.error ? `  (${c.error})` : ""}`);
  });
}
writeFileSync(OUT, `${JSON.stringify(results, null, 2)}\n`);
console.log(`\n${ok}/${resources.length} reachable. Wrote ${OUT.pathname}`);
