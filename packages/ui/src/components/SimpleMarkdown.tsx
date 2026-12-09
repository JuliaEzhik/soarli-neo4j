import { Fragment, type ReactNode } from "react";

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;

function linkLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    if (host.includes("teams.microsoft")) return "Join Teams meeting";
    if (host.includes("zoom.us")) return "Join Zoom meeting";
    if (host.includes("meet.google")) return "Join Google Meet";
    if (host.includes("webex")) return "Join Webex meeting";
    return `Open ${host}`;
  } catch {
    return "Open link";
  }
}

function stripTrailingPunct(url: string): { href: string; trail: string } {
  const m = url.match(/^(.*?)([.,;:!?)]*)$/);
  return { href: m?.[1] || url, trail: m?.[2] || "" };
}

function inline(text: string): ReactNode[] {
  // Bold **…** and italic _…_ (non-greedy, no nesting).
  const withMarks = text.split(/(\*\*[^*]+\*\*|_[^_]+_)/g);
  const nodes: ReactNode[] = [];
  withMarks.forEach((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      nodes.push(<strong key={`b${i}`}>{part.slice(2, -2)}</strong>);
      return;
    }
    if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
      nodes.push(<em key={`e${i}`}>{part.slice(1, -1)}</em>);
      return;
    }
    const chunks = part.split(URL_RE);
    const urls = part.match(URL_RE) || [];
    chunks.forEach((chunk, j) => {
      if (chunk) nodes.push(<Fragment key={`t${i}-${j}`}>{chunk}</Fragment>);
      const raw = urls[j];
      if (!raw) return;
      const { href, trail } = stripTrailingPunct(raw);
      nodes.push(
        <a key={`a${i}-${j}`} className="jw-md-link" href={href} target="_blank" rel="noopener noreferrer" title={href}>
          {linkLabel(href)}
        </a>,
      );
      if (trail) nodes.push(<Fragment key={`p${i}-${j}`}>{trail}</Fragment>);
    });
  });
  return nodes;
}

/** Minimal Markdown (headings, bullets, bold, auto-linked URLs) for model output. No HTML is ever injected. */
export function SimpleMarkdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length} className="jw-md-list">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (/^[-*•]\s+/.test(line)) {
      list.push(line.replace(/^[-*•]\s+/, ""));
      continue;
    }
    flush();
    if (!line) continue;
    const h = line.match(/^#{1,4}\s+(.*)/);
    if (h) blocks.push(<h4 key={blocks.length} className="jw-md-h">{inline(h[1])}</h4>);
    else blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="jw-md">{blocks}</div>;
}
