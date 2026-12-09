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

function isSafeHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Tokenize one line into React nodes. Recursive so bold can contain links/italics. */
export function inline(text: string, keyPrefix = "i"): ReactNode[] {
  // Bold allows inner single * / _ ; italic uses single * or _.
  const re =
    /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*(?:[\s\S]*?)\*\*|(?<!\*)\*(?!\*)(?:.+?)(?<!\*)\*(?!\*)|_(?:.+?)_)/g;
  const parts = text.split(re);
  const nodes: ReactNode[] = [];

  parts.forEach((part, i) => {
    if (!part) return;
    const k = `${keyPrefix}${i}`;

    const mdLink = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (mdLink) {
      if (isSafeHttpUrl(mdLink[2]!)) {
        nodes.push(
          <a key={k} className="jw-md-link" href={mdLink[2]} target="_blank" rel="noopener noreferrer" title={mdLink[2]}>
            {mdLink[1]}
          </a>,
        );
      } else {
        nodes.push(<Fragment key={k}>{part}</Fragment>);
      }
      return;
    }

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      nodes.push(<strong key={k}>{inline(part.slice(2, -2), `${k}b`)}</strong>);
      return;
    }

    if (part.startsWith("*") && part.endsWith("*") && !part.startsWith("**") && part.length > 2) {
      nodes.push(<em key={k}>{inline(part.slice(1, -1), `${k}e`)}</em>);
      return;
    }

    if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
      nodes.push(<em key={k}>{inline(part.slice(1, -1), `${k}u`)}</em>);
      return;
    }

    const chunks = part.split(URL_RE);
    const urls = part.match(URL_RE) || [];
    chunks.forEach((chunk, j) => {
      if (chunk) nodes.push(<Fragment key={`${k}t${j}`}>{chunk}</Fragment>);
      const raw = urls[j];
      if (!raw || !isSafeHttpUrl(raw)) return;
      const { href, trail } = stripTrailingPunct(raw);
      if (!isSafeHttpUrl(href)) return;
      nodes.push(
        <a key={`${k}a${j}`} className="jw-md-link" href={href} target="_blank" rel="noopener noreferrer" title={href}>
          {linkLabel(href)}
        </a>,
      );
      if (trail) nodes.push(<Fragment key={`${k}p${j}`}>{trail}</Fragment>);
    });
  });

  return nodes;
}

type ListItem = { text: string; cont: string[] };

/** Minimal Markdown for model output. No HTML injection. */
export function SimpleMarkdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: ListItem[] = [];

  const flush = () => {
    if (!list.length) return;
    blocks.push(
      <ul key={blocks.length} className="jw-md-list">
        {list.map((item, i) => (
          <li key={i}>
            {inline(item.text)}
            {item.cont.map((c, j) => (
              <div key={j} className="jw-md-cont">
                {inline(c)}
              </div>
            ))}
          </li>
        ))}
      </ul>,
    );
    list = [];
  };

  const rawLines = text.split("\n");
  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx] ?? "";
    const trimmed = raw.trim();

    // Continuation: indented non-empty line while a list is open (2+ spaces or a tab).
    if (list.length && (/^\s{2,}\S/.test(raw) || /^\t+\S/.test(raw)) && !/^[-*•]\s+/.test(trimmed)) {
      list[list.length - 1]!.cont.push(trimmed);
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      list.push({ text: trimmed.replace(/^[-*•]\s+/, ""), cont: [] });
      continue;
    }

    flush();

    if (!trimmed) continue;

    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={blocks.length} className="jw-md-hr" />);
      continue;
    }

    const h = trimmed.match(/^#{1,4}\s+(.*)/);
    if (h) {
      blocks.push(
        <h4 key={blocks.length} className="jw-md-h">
          {inline(h[1]!)}
        </h4>,
      );
    } else {
      blocks.push(<p key={blocks.length}>{inline(trimmed)}</p>);
    }
  }
  flush();
  return <div className="jw-md">{blocks}</div>;
}
