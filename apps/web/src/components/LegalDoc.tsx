/** Minimal Markdown renderer for the v1.0 legal texts (headings, lists, paragraphs, **bold**, [links](/x), "[ ]" checkbox). */
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { publicIdentity } from "../utils/business";

/** Renders inline markdown (bold, italics, links) as React nodes. */
function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Groups: 1 = **bold**, 2/3 = [text](href), 4 = bare https URL, 5 = bare "/terminos" mention.
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)]+)\)|(https:\/\/[^\s)<>]*[^\s).,;:<>])|(?<![\w/])(\/terminos)\b/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1]) out.push(<strong key={m.index}>{m[1]}</strong>);
    else if (m[4]) out.push(<a key={m.index} href={m[4]} target="_blank" rel="noopener noreferrer">{m[4]}</a>);
    else if (m[5]) out.push(<Link key={m.index} to={m[5]} target="_blank" rel="noopener">{m[5]}</Link>);
    else if (m[3].startsWith("/")) out.push(<Link key={m.index} to={m[3]} target="_blank" rel="noopener">{m[2]}</Link>);
    else out.push(<a key={m.index} href={m[3]}>{m[2]}</a>);
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

type LegalCheckbox = { checked: boolean; onChange: (v: boolean) => void };

/** `checkbox` binds the "[ ] ..." line to a real, required, unchecked-by-default checkbox; without it the box is shown disabled. */
export function LegalDoc({ md, checkbox, skipTitle }: { md: string; checkbox?: LegalCheckbox; skipTitle?: boolean }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[]; start: number } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i}>{inline(it)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length} start={list.start > 1 ? list.start : undefined}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = null;
  };
  for (const raw of publicIdentity(md).split("\n")) {
    const line = raw.trim();
    const ol = /^\d+\.\s+(.*)$/.exec(line);
    const ul = /^[-*]\s+(.*)$/.exec(line);
    if (ol || ul) {
      const ordered = !!ol;
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [], start: ordered ? Number(ol![0].split(".")[0]) : 1 };
      }
      list.items.push((ol ?? ul)![1]);
      continue;
    }
    flush();
    if (!line) continue;
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const k = blocks.length;
    if (h) {
      if (h[1].length === 1 && skipTitle) continue;
      const lvl = Math.min(h[1].length + (skipTitle ? 1 : 0), 4);
      const Tag = (`h${lvl}`) as "h1" | "h2" | "h3" | "h4";
      blocks.push(<Tag key={k}>{inline(h[2])}</Tag>);
    } else if (line.startsWith("[ ]")) {
      blocks.push(
        <label key={k} className="terms-checkbox" data-testid="legal-checkbox">
          {checkbox ? (
            <input type="checkbox" required checked={checkbox.checked} onChange={(e) => checkbox.onChange(e.target.checked)} />
          ) : (
            <input type="checkbox" disabled checked={false} readOnly />
          )}
          <span>{inline(line.slice(3).trim())}</span>
        </label>
      );
    } else blocks.push(<p key={k}>{inline(line)}</p>);
  }
  flush();
  return <Fragment>{blocks}</Fragment>;
}

/** Full legal page from markdown. */
export function LegalPage({ md }: { md: string }) {
  return (
    <article className="card legal-page">
      <LegalDoc md={md} />
    </article>
  );
}
