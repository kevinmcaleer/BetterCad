/**
 * An AI's reply, with the light Markdown AIs write (headings, **bold**, *italic*, `code`, "- " and "1. " lists) shown
 * as formatting instead of raw marks. Anything else stays plain text: no HTML, links or pictures from the reply.
 */
import { Fragment, type ReactNode } from "react";

export type ReplyBlock = { kind: "p"; text: string } | { kind: "h"; text: string } | { kind: "ul" | "ol"; items: string[] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*?)\s*#*\s*$/;
/** A line that is all bold, such as "**What the check found**", reads as a heading. */
const BOLD_LINE = /^\s*\*\*([^*]+?)\*\*:?\s*$/;

/** Splits a reply into paragraphs, headings and lists. Lines in a paragraph join with a line break kept. */
export function replyBlocks(text: string): ReplyBlock[] {
  const out: ReplyBlock[] = [];
  let para: string[] = [];
  const endPara = () => {
    if (para.length) out.push({ kind: "p", text: para.join("\n") });
    para = [];
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      endPara();
      continue;
    }
    const h = HEADING.exec(line) ?? BOLD_LINE.exec(line);
    const ul = BULLET.exec(line);
    const ol = ul ? null : NUMBER.exec(line);
    if (h) {
      endPara();
      out.push({ kind: "h", text: h[1]! });
    } else if (ul || ol) {
      endPara();
      const kind = ul ? "ul" : "ol";
      const last = out[out.length - 1];
      const item = (ul ?? ol)![1]!;
      if (last && last.kind === kind) last.items.push(item);
      else out.push({ kind, items: [item] });
    } else {
      const last = out[out.length - 1];
      // A line straight after a list item, indented or not, carries that item on.
      if (!para.length && last && (last.kind === "ul" || last.kind === "ol") && /^\s+/.test(raw)) last.items[last.items.length - 1] += " " + line.trim();
      else para.push(line.trim());
    }
  }
  endPara();
  return out;
}

/** **bold**, __bold__, *italic*, _italic_ and `code` inside a line. */
export function replyInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g;
  let at = 0;
  let k = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const bold = m[1] ?? m[2];
    if (bold !== undefined) out.push(<strong key={k++}>{replyInline(bold)}</strong>);
    else if (m[3] !== undefined) out.push(<code key={k++}>{m[3]}</code>);
    else out.push(<em key={k++}>{m[4] ?? m[5]}</em>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function Lines({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((l, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {replyInline(l)}
        </Fragment>
      ))}
    </>
  );
}

export function Reply({ text }: { text: string }) {
  return (
    <div className="bc-ai-said">
      {replyBlocks(text).map((b, i) =>
        b.kind === "h" ? (
          <p key={i} className="bc-ai-said-head">
            <strong>
              <Lines text={b.text} />
            </strong>
          </p>
        ) : b.kind === "p" ? (
          <p key={i}>
            <Lines text={b.text} />
          </p>
        ) : b.kind === "ul" ? (
          <ul key={i}>
            {b.items.map((t, j) => (
              <li key={j}>{replyInline(t)}</li>
            ))}
          </ul>
        ) : (
          <ol key={i}>
            {b.items.map((t, j) => (
              <li key={j}>{replyInline(t)}</li>
            ))}
          </ol>
        ),
      )}
    </div>
  );
}
