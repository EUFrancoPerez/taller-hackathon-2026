import { Fragment, type ReactNode } from "react";

/** Tiny, safe markdown renderer (headings, lists, tables, code, bold, links) — no HTML injection. */
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      out.push(
        <pre key={key++} className="my-2 overflow-x-auto rounded-lg bg-zinc-50 p-3 font-mono text-[11.5px] leading-relaxed">
          {buf.map((l, j) => (
            <div key={j} className={l.startsWith("+") ? "text-[#006c10]" : l.startsWith("-") ? "text-[#b42324]" : ""}>
              {l || " "}
            </div>
          ))}
        </pre>,
      );
      continue;
    }
    if (/^\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().slice(1, -1).split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) rows.push(cells);
        i++;
      }
      out.push(
        <div key={key++} className="scroll-thin max-w-full overflow-x-auto">
          <table className="min-w-max">
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) => (ri === 0 ? <th key={ci}>{inline(c)}</th> : <td key={ci}>{inline(c)}</td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      out.push(h[1].length <= 2 ? <h2 key={key++}>{inline(h[2])}</h2> : <h3 key={key++}>{inline(h[2])}</h3>);
      i++;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ""));
      const L = ordered ? "ol" : "ul";
      out.push(
        <L key={key++}>
          {items.map((it, j) => (
            <li key={j}>{inline(it)}</li>
          ))}
        </L>,
      );
      continue;
    }
    if (line.startsWith(">")) {
      out.push(
        <blockquote key={key++} className="my-2 border-l-2 border-line pl-3 text-muted">
          {inline(line.replace(/^>\s?/, ""))}
        </blockquote>,
      );
      i++;
      continue;
    }
    if (line.trim()) out.push(<p key={key++}>{inline(line)}</p>);
    i++;
  }
  return <>{out}</>;
}

function inline(text: string): ReactNode {
  const parts: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|_[^_]+_|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) parts.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("`")) parts.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) parts.push(<strong key={k++} className="font-medium">{t.slice(2, -2)}</strong>);
    else if (t.startsWith("_")) parts.push(<em key={k++}>{t.slice(1, -1)}</em>);
    else {
      const lm = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      const href = /^(https?:\/\/|\/)/.test(lm[2]) ? lm[2] : "#";
      parts.push(
        <a key={k++} href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
          {lm[1]}
        </a>,
      );
    }
    last = m.index! + t.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <Fragment>{parts}</Fragment>;
}
