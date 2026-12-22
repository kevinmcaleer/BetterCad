import type { PathCommand } from "@bettercad/sketch";
import { curvePath } from "../views";
import type { Fill, Layer, Scene, Stroke } from "./scene";

const n = (v: number) => String(Math.round(v * 1000) / 1000);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Layers in the order they are drawn: hidden lines under the edges you see. */
export const LAYERS: Layer[] = ["border", "title", "section", "hidden", "visible", "centre", "dimension"];

/** Strokes that share a layer, width, dash and colour, so each kind is written once. */
export function grouped(strokes: Stroke[]): { layer: Layer; width: number; dash?: readonly number[]; colour?: string; strokes: Stroke[] }[] {
  const by = new Map<string, { layer: Layer; width: number; dash?: readonly number[]; colour?: string; strokes: Stroke[] }>();
  for (const s of strokes) {
    const key = `${s.layer}|${s.width}|${s.dash?.join(" ") ?? ""}|${s.colour ?? ""}`;
    let g = by.get(key);
    if (!g) by.set(key, (g = { layer: s.layer, width: s.width, dash: s.dash, ...(s.colour ? { colour: s.colour } : {}), strokes: [] }));
    g.strokes.push(s);
  }
  return [...by.values()].sort((a, b) => LAYERS.indexOf(a.layer) - LAYERS.indexOf(b.layer));
}

/** Fills by colour, those painted under the lines first. */
export function fillGroups(fills: Fill[]): { colour?: string; under: boolean; fills: Fill[] }[] {
  const by = new Map<string, { colour?: string; under: boolean; fills: Fill[] }>();
  for (const f of fills) {
    const key = `${f.under ? 0 : 1}|${f.colour ?? ""}`;
    let g = by.get(key);
    if (!g) by.set(key, (g = { ...(f.colour ? { colour: f.colour } : {}), under: !!f.under, fills: [] }));
    g.fills.push(f);
  }
  return [...by.values()].sort((a, b) => Number(b.under) - Number(a.under));
}

export interface SvgOptions {
  /** The text as outlines (see `outline.ts`); left out, it is written as text in the app's font. */
  outlines?: PathCommand[];
  /** Size in pixels for a picture; left out, the SVG is its page size in millimetres. */
  pixels?: { w: number; h: number };
}

/**
 * A scene as an SVG file: one unit is one millimetre, and the page is its true size. Black on white whatever the
 * theme, because this is the drawing as it prints; a schematic in colour names its colours on its lines and letters.
 */
export function sceneSvg(scene: Scene, o: SvgOptions = {}): string {
  const { w, h } = scene;
  const out: string[] = [];
  const size = o.pixels ? `width="${o.pixels.w}" height="${o.pixels.h}"` : `width="${n(w)}mm" height="${n(h)}mm"`;
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 ${n(w)} ${n(h)}">`);
  out.push(`<rect width="${n(w)}" height="${n(h)}" fill="white"/>`);
  for (const i of scene.images ?? [])
    out.push(`<image href="${esc(i.data)}" x="${n(i.at[0])}" y="${n(h - i.at[1] - i.h)}" width="${n(i.w)}" height="${n(i.h)}"/>`);
  const fills = fillGroups(scene.fills ?? []);
  const fillPath = (g: (typeof fills)[number]) =>
    `<path class="${g.under ? "fills" : "arrows"}" fill="${g.colour ?? "black"}" d="${g.fills.map((f) => f.pts.map((q, i) => `${i ? "L" : "M"}${n(q[0])} ${n(h - q[1])}`).join("") + "Z").join("")}"/>`;
  for (const g of fills.filter((x) => x.under)) out.push(fillPath(g));
  out.push(`<g fill="none" stroke="black" stroke-linejoin="round">`);
  for (const g of grouped(scene.strokes)) {
    const d = g.strokes.map((s) => curvePath(s.curve, 1, [0, h])).join("");
    const dash = g.dash ? ` stroke-dasharray="${g.dash.join(" ")}"` : ` stroke-linecap="round"`;
    out.push(`<path class="${g.layer}"${g.colour ? ` stroke="${g.colour}"` : ""} stroke-width="${g.width}"${dash} d="${d}"/>`);
  }
  out.push(`</g>`);
  for (const g of fills.filter((x) => !x.under)) out.push(fillPath(g));
  if (o.outlines) {
    const d = o.outlines
      .map((c) =>
        c.type === "Z"
          ? "Z"
          : c.type === "Q"
            ? `Q${n(c.x1)} ${n(h - c.y1)} ${n(c.x)} ${n(h - c.y)}`
            : c.type === "C"
              ? `C${n(c.x1)} ${n(h - c.y1)} ${n(c.x2)} ${n(h - c.y2)} ${n(c.x)} ${n(h - c.y)}`
              : `${c.type}${n(c.x)} ${n(h - c.y)}`,
      )
      .join("");
    if (d) out.push(`<path class="text" fill="black" d="${d}"/>`);
  } else if (scene.labels.length) {
    out.push(`<g fill="black" font-family="Inter, Helvetica, Arial, sans-serif">`);
    for (const l of scene.labels) {
      const anchor = l.anchor === "start" ? "" : ` text-anchor="${l.anchor}"`;
      const base = l.baseline === "central" ? ` dominant-baseline="central"` : "";
      // The page counts y down, so anticlockwise on the sheet is a negative turn here.
      const spin = l.turn ? ` transform="rotate(${n((-l.turn * 180) / Math.PI)} ${n(l.at[0])} ${n(h - l.at[1])})"` : "";
      out.push(
        `<text class="${l.layer}"${l.colour ? ` fill="${l.colour}"` : ""} x="${n(l.at[0])}" y="${n(h - l.at[1])}" font-size="${n(l.size)}"${anchor}${base}${spin}>${esc(l.text)}</text>`,
      );
    }
    out.push(`</g>`);
  }
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}
