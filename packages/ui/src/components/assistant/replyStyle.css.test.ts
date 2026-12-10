import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("Soarli reply width CSS", () => {
  const cssPath = join(dirname(fileURLToPath(import.meta.url)), "../../styles/app.css");
  const css = readFileSync(cssPath, "utf8");

  it("uses regular prose for the opening sentence, without extra-bold lead emphasis", () => {
    const lead = css.match(/^\.jw-reply-lead\s*\{([^}]+)\}/m)?.[1];
    expect(lead).toMatch(/font-weight:\s*(normal|400);/);
    expect(css).not.toMatch(/\.jw-reply-lead strong\s*\{[^}]*font-weight:\s*[89]00/);
  });

  it("assistant bubbles use one fixed max width", () => {
    const block =
      css.match(/\.jw-assistant-thread\s*>\s*\.jw-assistant-msg\.is-assistant\s*\{[^}]+\}/)?.[0] ?? "";
    expect(block).toMatch(/width:\s*100%/);
    expect(block).toMatch(/max-width:\s*var\(--soarli-reply-max\)/);
  });

  it("user bubbles shrink to content", () => {
    const block =
      css.match(/\.jw-assistant-thread\s*>\s*\.jw-assistant-msg\.is-user\s*\{[^}]+\}/)?.[0] ?? "";
    expect(block).toMatch(/width:\s*fit-content/);
  });

  it("drops the is-rich max-width rule", () => {
    expect(css).not.toMatch(/\.jw-assistant-msg\.is-rich\s*\{[^}]*max-width/);
  });

  it("uses only token colors inside .jw-reply* rules", () => {
    const replyRules = [...css.matchAll(/\.jw-reply[\w.-]*\s*\{[^}]+\}/g)].map((m) => m[0]);
    expect(replyRules.length).toBeGreaterThan(5);
    for (const rule of replyRules) {
      expect(rule, rule).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });

  it("keeps assistant max-width 100% under 640px", () => {
    const rule =
      css.match(
        /@media\s*\(max-width:\s*640px\)\s*\{[^}]*\.jw-assistant-thread\s*>\s*\.jw-assistant-msg\.is-assistant\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(rule).toMatch(/max-width:\s*100%/);
  });
});
