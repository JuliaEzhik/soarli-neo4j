import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("Reply footer and choice chip styles", () => {
  const cssPath = join(dirname(fileURLToPath(import.meta.url)), "../../styles/app.css");
  const css = readFileSync(cssPath, "utf8");

  it("never clips long via labels like Learning Coach (wrap, not ellipsis)", () => {
    // Base rule only (not `.jw-assistant.is-focus .jw-reply-foot { … }`).
    const block = css.match(/(?:^|\n)\.jw-reply-foot\s*\{[^}]+\}/)?.[0] ?? "";
    expect(block).toMatch(/white-space:\s*normal/);
    expect(block).toMatch(/overflow-wrap:\s*anywhere/);
    expect(block).not.toMatch(/text-overflow:\s*ellipsis/);
    expect(block).not.toMatch(/overflow:\s*hidden/);
  });

  it("assistant choice chips wrap in a narrow window (feedback labels)", () => {
    const block = css.match(/\.jw-assistant-choice\s*\{[^}]+\}/)?.[0] ?? "";
    expect(block).toMatch(/white-space:\s*normal/);
    expect(block).toMatch(/overflow-wrap:\s*anywhere/);
    expect(block).toMatch(/max-width:\s*100%/);
    expect(block).not.toMatch(/text-overflow:\s*ellipsis/);
    const group = css.match(/\.jw-assistant-choices\s*\{[^}]+\}/)?.[0] ?? "";
    expect(group).toMatch(/flex-wrap:\s*wrap/);
    expect(group).toMatch(/gap:\s*0\.5rem/);
  });

  it("Learn next feedback actions wrap without clipping", () => {
    const block = css.match(/\.jw-learn-feedback\s*\{[^}]+\}/)?.[0] ?? "";
    expect(block).toMatch(/max-width:\s*100%/);
    const actions = css.match(/\.jw-learn-feedback\s+\.jw-match-actions\s*\{[^}]+\}/)?.[0]
      ?? css.match(/\.jw-match-actions\s*\{[^}]+\}/)?.[0]
      ?? "";
    expect(actions).toMatch(/flex-wrap:\s*wrap/);
  });
});
