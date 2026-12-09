import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { inline, SimpleMarkdown } from "./SimpleMarkdown.tsx";

function html(text: string): string {
  return renderToStaticMarkup(createElement(SimpleMarkdown, { text }));
}

describe("SimpleMarkdown", () => {
  it("renders [text](https://…) with the label, not Open host", () => {
    const out = html("See [MIT CAPD: Resumes](https://capd.mit.edu/resources/resumes/) today.");
    expect(out).toContain('href="https://capd.mit.edu/resources/resumes/"');
    expect(out).toContain("MIT CAPD: Resumes");
    expect(out).not.toContain("Open capd.mit.edu");
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it("rejects non-http markdown links as clickable hrefs", () => {
    const out = html("[x](javascript:alert(1))");
    expect(out).not.toContain('href="javascript:');
    expect(out).toContain("[x](javascript:alert(1))");
  });

  it("supports *italic* and _italic_, and both inside **bold**", () => {
    const out = html("**Helps with: *Tailoring*. _Why: notes._**");
    expect(out).toContain("<strong>");
    expect(out).toContain("<em>");
    expect(out).toMatch(/Tailoring/);
  });

  it("renders --- as a horizontal rule", () => {
    const out = html("Above\n---\nBelow");
    expect(out).toContain("<hr");
    expect(out).toContain("jw-md-hr");
  });

  it("keeps an indented continuation under a bullet inside the same <li>", () => {
    const out = html(
      [
        "- [Title](https://example.com/a) — Provider · article · free",
        "  Helps with: Tailoring. Why: ended at CV screening.",
      ].join("\n"),
    );
    expect(out).toMatch(/<li>[\s\S]*Helps with: Tailoring/);
    expect(out).toContain("jw-md-cont");
    expect(out).toContain("Title");
    expect(out).toContain('href="https://example.com/a"');
  });

  it("still auto-links bare https URLs", () => {
    const out = html("Open https://sqlbolt.com/ please.");
    expect(out).toContain('href="https://sqlbolt.com/"');
    expect(out).toContain("Open sqlbolt.com");
  });

  it("inline() returns nodes without crashing on empty", () => {
    expect(inline("")).toEqual([]);
  });
});
