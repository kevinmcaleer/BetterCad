import type { Box } from "./geom";

/** A thing to set out: its size, and how strongly it is tied to each of the others (by index). */
export interface Piece {
  w: number;
  h: number;
  /** Ties to other pieces: how many nets they share. */
  ties: Map<number, number>;
  /** It holds a socket a cable plugs into, so it belongs on the outside of the lot, where the board's edge will be. */
  edge?: boolean;
}

const overlaps = (a: Box, b: Box) => a.x1 < b.x2 - 1e-6 && b.x1 < a.x2 - 1e-6 && a.y1 < b.y2 - 1e-6 && b.y1 < a.y2 - 1e-6;

/**
 * Sets pieces out close together with tied ones side by side (#933). The most tied piece goes down first; each one
 * after it is tried against every side of those already down, and takes the spot that keeps its ties short and the
 * whole lot compact and no wider than `aspect` times its height. Returns each piece's box, in the order given.
 */
export function arrange(pieces: Piece[], gap = 2, aspect = 1.25): Box[] {
  if (pieces.length > MANY) return rows(pieces, gap, aspect);
  const out: (Box | undefined)[] = pieces.map(() => undefined);
  const down: number[] = [];
  const weight = (i: number) => [...pieces[i]!.ties.values()].reduce((a, n) => a + n, 0);
  const left = new Set(pieces.map((_, i) => i));
  const span = { x1: 0, y1: 0, x2: 0, y2: 0 };
  while (left.size) {
    // Next: the one most tied to what is down, then the most tied of all, then the biggest.
    let next = -1;
    let best = [-1, -1, -1];
    // Pieces for the edge wait until the rest are down, so the outside they take is the real outside.
    const inner = [...left].some((i) => !pieces[i]!.edge);
    for (const i of left) {
      const p = pieces[i]!;
      if (inner && p.edge) continue;
      const score = [down.reduce((a, j) => a + (p.ties.get(j) ?? 0), 0), weight(i), p.w * p.h];
      if (score[0]! > best[0]! || (score[0] === best[0] && (score[1]! > best[1]! || (score[1] === best[1] && score[2]! > best[2]!)))) {
        best = score;
        next = i;
      }
    }
    left.delete(next);
    const p = pieces[next]!;
    if (!down.length) {
      out[next] = { x1: 0, y1: 0, x2: p.w, y2: p.h };
      Object.assign(span, out[next]);
      down.push(next);
      continue;
    }
    let spot: Box | undefined;
    let cost = Infinity;
    for (const j of down) {
      const b = out[j]!;
      const xs = [b.x1, (b.x1 + b.x2 - p.w) / 2, b.x2 - p.w];
      const ys = [b.y1, (b.y1 + b.y2 - p.h) / 2, b.y2 - p.h];
      const tries: [number, number][] = [
        ...ys.flatMap((y): [number, number][] => [
          [b.x2 + gap, y],
          [b.x1 - gap - p.w, y],
        ]),
        ...xs.flatMap((x): [number, number][] => [
          [x, b.y2 + gap],
          [x, b.y1 - gap - p.h],
        ]),
      ];
      for (const [x, y] of tries) {
        const box = { x1: x, y1: y, x2: x + p.w, y2: y + p.h };
        const roomy = { x1: x - gap + 1e-6, y1: y - gap + 1e-6, x2: x + p.w + gap - 1e-6, y2: y + p.h + gap - 1e-6 };
        if (down.some((k) => overlaps(roomy, out[k]!))) continue;
        let c = 0;
        for (const [k, n] of p.ties) {
          const o = out[k];
          if (o) c += n * (Math.abs((o.x1 + o.x2) / 2 - (x + p.w / 2)) + Math.abs((o.y1 + o.y2) / 2 - (y + p.h / 2)));
        }
        const w = Math.max(span.x2, box.x2) - Math.min(span.x1, box.x1);
        const h = Math.max(span.y2, box.y2) - Math.min(span.y1, box.y1);
        // Compact, and near the shape asked for: what the longer side is over costs double.
        c += 2 * (w + h) + 4 * Math.max(0, w - aspect * h, h - w);
        // A socket's piece pays for every millimetre it sits in from the outside of the lot.
        if (p.edge)
          c +=
            EDGE_PULL *
            Math.max(
              0,
              Math.min(
                box.x1 - Math.min(span.x1, box.x1),
                Math.max(span.x2, box.x2) - box.x2,
                box.y1 - Math.min(span.y1, box.y1),
                Math.max(span.y2, box.y2) - box.y2,
              ),
            );
        if (c < cost - 1e-9) {
          cost = c;
          spot = box;
        }
      }
    }
    out[next] = spot!;
    span.x1 = Math.min(span.x1, spot!.x1);
    span.y1 = Math.min(span.y1, spot!.y1);
    span.x2 = Math.max(span.x2, spot!.x2);
    span.y2 = Math.max(span.y2, spot!.y2);
    down.push(next);
  }
  return out as Box[];
}

/** How much a socket's piece is drawn to the outside: more than any tie pulls it in. */
const EDGE_PULL = 40;

/** More pieces than this are set out in plain rows: trying every side of every piece would take too long. */
const MANY = 150;

/** Rows in the order given, about `aspect` times as wide as they are tall. */
function rows(pieces: Piece[], gap: number, aspect: number): Box[] {
  const area = pieces.reduce((a, p) => a + (p.w + gap) * (p.h + gap), 0);
  const wide = Math.max(Math.sqrt(area * aspect), ...pieces.map((p) => p.w));
  let x = 0;
  let y = 0;
  let tall = 0;
  return pieces.map((p) => {
    if (x > 0 && x + p.w > wide) {
      x = 0;
      y -= tall + gap;
      tall = 0;
    }
    const box = { x1: x, y1: y - p.h, x2: x + p.w, y2: y };
    x += p.w + gap;
    tall = Math.max(tall, p.h);
    return box;
  });
}
