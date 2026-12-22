import type { PathCommand } from "@bettercad/sketch";
import type { V2 } from "@bettercad/kernel/view";
import { cubics, roundOf, type Scene } from "./scene";
import { fillGroups, grouped } from "./svg";
import type { TextRun } from "./outline";

/**
 * A scene as a one-page vector PDF (#569), written by hand: a drawing needs only lines, curves and filled letter
 * outlines, which is a few dozen lines of PDF rather than a library. The page is the sheet's exact size, lines keep
 * their paper widths, and text goes as outlines so it looks the same everywhere. The words are also written as
 * invisible text over their outlines, so a reader can search the page and copy from it.
 */
const PT = 72 / 25.4;
const n = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
};
const p = (q: V2) => `${n(q[0])} ${n(q[1])}`;
/** A PDF text string: brackets and backslashes escaped, anything outside Latin-1 left out. */
const str = (s: string) =>
  `(${[...s]
    .filter((c) => c.charCodeAt(0) < 256)
    .join("")
    .replace(/[\\()]/g, "\\$&")
    // Past ASCII as octal escapes, so the stream stays ASCII and reads as one byte a letter (WinAnsi).
    .replace(/[^\x20-\x7e]/g, (c) => `\\${c.charCodeAt(0).toString(8).padStart(3, "0")}`)})`;

/** A #rrggbb colour as PDF's three numbers from 0 to 1; black when it is not one. */
const rgb = (colour?: string) => {
  const m = colour && /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour);
  return m ? [m[1], m[2], m[3]].map((h) => n(parseInt(h!, 16) / 255)).join(" ") : "0 0 0";
};

/** Text as a page's outlines: one run of letters in black, or runs of letters by colour (`textRuns`). */
export type PageText = PathCommand[] | TextRun[];
const runsOf = (text: PageText): TextRun[] => (text.length && "path" in text[0]! ? (text as TextRun[]) : [{ path: text as PathCommand[] }]);

/** Helvetica's widths, thousandths of its size, for the printable ASCII letters from the space on. */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584,
  556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278,
  469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260,
  334, 584,
];
const helveticaWidth = (text: string) => [...text].reduce((w, c) => w + (HELVETICA[c.charCodeAt(0) - 32] ?? 556), 0) / 1000;

/**
 * The labels as invisible text (render mode 3) over their outlines, in Helvetica, which every reader has: it is found
 * by a search and copied as words, and its box lies about where the letters are.
 */
function hiddenText(scene: Scene): string[] {
  const out: string[] = [];
  for (const l of scene.labels) {
    const text = str(l.text);
    if (text === "()" || !l.text.trim()) continue;
    const w = helveticaWidth(l.text) * l.size;
    const dx = l.anchor === "middle" ? -w / 2 : l.anchor === "end" ? -w : 0;
    // "central" is the middle of the letters: about a third of their size above the baseline.
    const dy = l.baseline === "central" ? -0.35 * l.size : 0;
    const [c, s] = [Math.cos(l.turn ?? 0), Math.sin(l.turn ?? 0)];
    const at: V2 = [l.at[0] + dx * c - dy * s, l.at[1] + dx * s + dy * c];
    out.push(`BT 3 Tr /F1 ${n(l.size)} Tf ${n(c)} ${n(s)} ${n(-s)} ${n(c)} ${p(at)} Tm ${text} Tj ET`);
  }
  return out;
}

/** The page's drawing instructions, in millimetres (the page is scaled once at the start). */
export function pdfContent(scene: Scene, outlines: PageText): string {
  const out: string[] = [`q ${n(PT)} 0 0 ${n(PT)} 0 0 cm`, "0 G 0 g 1 j"];
  // A picture fills the unit square, so it is stretched to its box and named by its place in the scene's list.
  (scene.images ?? []).forEach((i, k) => out.push(`q ${n(i.w)} 0 0 ${n(i.h)} ${p(i.at)} cm /Im${k} Do Q`));
  const fills = fillGroups(scene.fills ?? []);
  const paint = (g: (typeof fills)[number]) =>
    out.push(`${rgb(g.colour)} rg ${g.fills.map((f) => `${f.pts.map((q, i) => `${p(q)} ${i ? "l" : "m"}`).join(" ")} h`).join(" ")} f`);
  fills.filter((g) => g.under).forEach(paint);
  for (const g of grouped(scene.strokes)) {
    // Dashes end square, as hidden lines are drawn on the sheet; solid lines end round.
    out.push(`${rgb(g.colour)} RG ${n(g.width)} w ${g.dash ? `0 J [${g.dash.map(n).join(" ")}] 0 d` : "1 J [] 0 d"}`);
    for (const s of g.strokes) {
      const c = s.curve;
      if (c.kind === "line") out.push(`${p(c.a)} m ${p(c.b)} l S`);
      else if (c.kind === "poly") {
        if (c.pts.length < 2) continue;
        const first = c.pts[0]!;
        const last = c.pts[c.pts.length - 1]!;
        const closed = c.pts.length > 2 && first[0] === last[0] && first[1] === last[1];
        const pts = closed ? c.pts.slice(0, -1) : c.pts;
        out.push(`${pts.map((q, i) => `${p(q)} ${i ? "l" : "m"}`).join(" ")} ${closed ? "s" : "S"}`);
      } else {
        const r = roundOf(c);
        const { start, pieces } = cubics(r);
        out.push(`${p(start)} m ${pieces.map((b) => `${p(b[0])} ${p(b[1])} ${p(b[2])} c`).join(" ")} ${r.sweep >= Math.PI * 2 - 1e-9 ? "s" : "S"}`);
      }
    }
  }
  fills.filter((g) => !g.under).forEach(paint);
  for (const run of runsOf(outlines)) {
    if (!run.path.length) continue;
    let at: V2 = [0, 0];
    const text: string[] = [];
    for (const c of run.path) {
      if (c.type === "Z") text.push("h");
      else if (c.type === "C") text.push(`${n(c.x1)} ${n(c.y1)} ${n(c.x2)} ${n(c.y2)} ${n(c.x)} ${n(c.y)} c`);
      else if (c.type === "Q") {
        // A quadratic curve as the cubic that draws the same line.
        const c1: V2 = [at[0] + (2 / 3) * (c.x1 - at[0]), at[1] + (2 / 3) * (c.y1 - at[1])];
        const c2: V2 = [c.x + (2 / 3) * (c.x1 - c.x), c.y + (2 / 3) * (c.y1 - c.y)];
        text.push(`${p(c1)} ${p(c2)} ${n(c.x)} ${n(c.y)} c`);
      } else text.push(`${n(c.x)} ${n(c.y)} ${c.type === "M" ? "m" : "l"}`);
      if (c.type !== "Z") at = [c.x, c.y];
    }
    out.push(`${rgb(run.colour)} rg ${text.join(" ")} f`);
  }
  out.push(...hiddenText(scene));
  out.push("Q");
  return out.join("\n") + "\n";
}

export interface PdfInfo {
  title?: string;
  author?: string;
}

/**
 * The page's instructions squeezed with deflate, which every PDF reader undoes; a sheet's worth of letter outlines
 * is about a fifth of the size. Nothing comes back where the browser can't do it, and the file is written plain.
 */
export async function deflated(content: string): Promise<Uint8Array | undefined> {
  if (typeof CompressionStream === "undefined") return undefined;
  const squeeze = new CompressionStream("deflate");
  const writer = squeeze.writable.getWriter();
  void writer.write(new TextEncoder().encode(content));
  void writer.close();
  const chunks: Uint8Array[] = [];
  const reader = squeeze.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as Uint8Array);
  }
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** One page of a file: its scene, its text as outlines, and (when the browser can) its instructions squeezed. */
export interface PdfPage {
  scene: Scene;
  outlines: PageText;
  /** `deflated(pdfContent(scene, outlines))`; left out, the stream is written as it is. */
  packed?: Uint8Array;
}

/** One sheet as a one-page file. */
export function scenePdf(scene: Scene, outlines: PageText, info: PdfInfo = {}, packed?: Uint8Array): Uint8Array {
  return pagesPdf([{ scene, outlines, packed }], info);
}

/** A JPEG's bytes out of its data URL; nothing when it is some other kind of picture. */
export function jpegBytes(data: string): Uint8Array | undefined {
  const m = /^data:image\/jpeg;base64,(.+)$/.exec(data);
  if (!m) return undefined;
  try {
    return Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/**
 * The whole file, a page for each scene at its own size (#572). Everything but a squeezed stream and a picture is
 * ASCII, and offsets in the cross-reference table are counted in bytes.
 */
export function pagesPdf(pages: PdfPage[], info: PdfInfo = {}): Uint8Array {
  const enc = new TextEncoder();
  const meta = [`/Producer (BetterCad)`, info.title ? `/Title ${str(info.title)}` : "", info.author ? `/Author ${str(info.author)}` : ""]
    .filter(Boolean)
    .join(" ");
  // Objects: the catalogue, the list of pages, then each page with its instructions after it, and the file's details last.
  const objects: (string | Uint8Array)[][] = [
    [`<< /Type /Catalog /Pages 2 0 R >>`],
    [`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`],
  ];
  // Pictures come after the pages, each written once however many sheets show it. A JPEG goes in as it is.
  const pictures: (string | Uint8Array)[][] = [];
  const numbers = new Map<string, number>();
  // Helvetica, for the invisible words, comes straight after the pages when any page has words; pictures after it.
  const words = pages.some((pg) => pg.scene.labels.length);
  const fontObj = 3 + pages.length * 2;
  const first = fontObj + (words ? 1 : 0);
  pages.forEach(({ scene, outlines, packed }, i) => {
    const stream = packed ?? enc.encode(pdfContent(scene, outlines));
    const box = `[0 0 ${n(scene.w * PT)} ${n(scene.h * PT)}]`;
    const used = (scene.images ?? []).map((im, k) => {
      let at = numbers.get(im.data);
      if (at === undefined) {
        const bytes = jpegBytes(im.data) ?? new Uint8Array();
        numbers.set(im.data, (at = first + pictures.length));
        pictures.push([
          `<< /Type /XObject /Subtype /Image /Width ${im.px.w} /Height ${im.px.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`,
          bytes,
          `\nendstream`,
        ]);
      }
      return `/Im${k} ${at} 0 R`;
    });
    // Helvetica for the invisible words, which every reader has, so nothing is embedded.
    const font = scene.labels.length ? `/Font << /F1 ${fontObj} 0 R >>` : "";
    const inside = [used.length ? `/XObject << ${used.join(" ")} >>` : "", font].filter(Boolean).join(" ");
    const resources = inside ? `<< ${inside} >>` : `<< >>`;
    objects.push(
      [`<< /Type /Page /Parent 2 0 R /MediaBox ${box} /Contents ${4 + i * 2} 0 R /Resources ${resources} >>`],
      [`<< /Length ${stream.length}${packed ? " /Filter /FlateDecode" : ""} >>\nstream\n`, stream, `${packed ? "\n" : ""}endstream`],
    );
  });
  if (words) objects.push([`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`]);
  objects.push(...pictures);
  objects.push([`<< ${meta} >>`]);
  const parts: Uint8Array[] = [];
  let at = 0;
  const put = (piece: string | Uint8Array) => {
    const b = typeof piece === "string" ? enc.encode(piece) : piece;
    parts.push(b);
    at += b.length;
  };
  put("%PDF-1.4\n");
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(at);
    put(`${i + 1} 0 obj\n`);
    body.forEach(put);
    put("\nendobj\n");
  });
  const xref = at;
  put(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  put(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const file = new Uint8Array(at);
  let o = 0;
  for (const b of parts) {
    file.set(b, o);
    o += b.length;
  }
  return file;
}
