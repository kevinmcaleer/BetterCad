import type { Vec2 } from "@bettercad/sketch";
import type { ProfileSeg, ProfileShape } from "./extrude";

/**
 * Extrude's Thin option (#1061): a wall of a set thickness along each picked shape's outline, instead of the filled
 * shape. Worked out in the sketch's plane, without OCCT: each outline is offset curve by curve (lines stay lines,
 * arcs and circles keep their centres) and the offset curves meet at sharp corners, as Fusion's do.
 */

export type ThinSide = "inside" | "outside" | "centre";

export interface Thin {
  /** The wall's thickness, mm; may be a parameter. */
  thickness: number;
  /** Which side of the outline the wall goes: into the shape, out of it, or half each way. */
  side: ThinSide;
}

export const THIN_TOO_THICK = "The wall is too thick for this shape. Try a thinner wall or the Outside side.";
export const THIN_CURVES = "Thin works on lines, arcs and circles for now. Draw the shape with those.";

/** The walls for these shapes, as shapes with holes, or why it can't. */
export function thinProfiles(shapes: ProfileShape[], thin: Thin): ProfileShape[] | string {
  const t = Math.abs(thin.thickness);
  if (!(t > 1e-6)) return "Give the wall a thickness other than 0 mm";
  // How far the outline moves out of the shape for the wall's outer side, and in for its inner side.
  const out = thin.side === "inside" ? 0 : thin.side === "outside" ? t : t / 2;
  const inn = t - out;
  const walls: ProfileShape[] = [];
  for (const s of shapes) {
    const loops = [s.outer, ...s.holes];
    if (loops.some((l) => l.some((g) => g.kind === "ellipse" || g.kind === "spline"))) return THIN_CURVES;
    // Outward is away from the shape's material: out of the outline, into each hole.
    const grown: ProfileSeg[][] = [];
    const shrunk: ProfileSeg[][] = [];
    for (const [k, loop] of loops.entries()) {
      const away = k === 0 ? 1 : -1;
      const a = out ? offsetLoop(loop, away * out) : loop;
      const b = inn ? offsetLoop(loop, -away * inn) : loop;
      if (typeof a === "string" || typeof b === "string") return THIN_TOO_THICK;
      grown.push(a);
      shrunk.push(b);
    }
    // The outline's wall, then one round each hole: from the hole moved into the material out to the hole moved into
    // itself. The walls must not reach one another.
    const inner = shrunk[0]!;
    const innerPoly = polygon(inner);
    for (const h of shrunk.slice(1)) if (!polygon(h).every((p) => inside(innerPoly, p))) return THIN_TOO_THICK;
    walls.push(shapeOf(grown[0]!, [inner]));
    for (let k = 1; k < loops.length; k++) walls.push(shapeOf(shrunk[k]!, [grown[k]!]));
  }
  return walls;
}

/**
 * The wall along an open run of lines and arcs: on its left as it runs from its first end ("inside"), on its right
 * ("outside"), or half each way ("centre"), with square ends.
 */
export function thinLines(run: ProfileSeg[], thin: Thin): ProfileShape[] | string {
  const t = Math.abs(thin.thickness);
  if (!(t > 1e-6)) return "Give the wall a thickness other than 0 mm";
  if (run.some((g) => g.kind !== "line" && g.kind !== "arc")) return THIN_CURVES;
  const left = thin.side === "inside" ? t : thin.side === "outside" ? 0 : t / 2;
  const right = t - left;
  const a = left ? offsetOpen(run, left) : run;
  const b = right ? offsetOpen(run, -right) : run;
  if (typeof a === "string" || typeof b === "string") return THIN_TOO_THICK;
  // Round the wall: along one side, across the far end, back along the other, across the near end.
  const back = [...a].reverse().map(reversed);
  const first = b[0]!;
  const last = b[b.length - 1]!;
  const outer: ProfileSeg[] = [
    ...b,
    { kind: "line", a: endOf(last), b: startOf(back[0]!) },
    ...back,
    { kind: "line", a: endOf(back[back.length - 1]!), b: startOf(first) },
  ];
  const shape = shapeOf(outer, []);
  if (!(shape.area > 1e-9)) return THIN_TOO_THICK;
  return [shape];
}

const startOf = (g: ProfileSeg): Vec2 => (g.kind === "line" || g.kind === "arc" ? g.a : [0, 0]);
const endOf = (g: ProfileSeg): Vec2 => (g.kind === "line" || g.kind === "arc" ? g.b : [0, 0]);
function reversed(g: ProfileSeg): ProfileSeg {
  if (g.kind === "line") return { ...g, a: g.b, b: g.a };
  if (g.kind === "arc") return { ...g, a: g.b, b: g.a };
  return g;
}

function shapeOf(outer: ProfileSeg[], holes: ProfileSeg[][]): ProfileShape {
  return { outer, holes, area: Math.abs(signedArea(polygon(outer))) - holes.reduce((a, h) => a + Math.abs(signedArea(polygon(h))), 0) };
}

const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const len = (a: Vec2) => Math.hypot(a[0], a[1]);
const unit = (a: Vec2): Vec2 => mul(a, 1 / (len(a) || 1));
const near = (a: Vec2, b: Vec2) => len(sub(a, b)) < 1e-7;

/** The circle through three points, or null when they lie in a line. */
function circleOf(a: Vec2, m: Vec2, b: Vec2): { c: Vec2; r: number } | null {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-12) return null;
  const sq = (p: Vec2) => p[0] * p[0] + p[1] * p[1];
  const c: Vec2 = [
    (sq(a) * (m[1] - b[1]) + sq(m) * (b[1] - a[1]) + sq(b) * (a[1] - m[1])) / d,
    (sq(a) * (b[0] - m[0]) + sq(m) * (a[0] - b[0]) + sq(b) * (m[0] - a[0])) / d,
  ];
  return { c, r: len(sub(a, c)) };
}

/** Points round a loop, in order, for areas and inside tests. */
function polygon(loop: ProfileSeg[]): Vec2[] {
  const out: Vec2[] = [];
  for (const g of loop) {
    if (g.kind === "line") out.push(g.a);
    else if (g.kind === "circle") for (let i = 0; i < 64; i++) out.push(add(g.c, [g.r * Math.cos((i * Math.PI) / 32), g.r * Math.sin((i * Math.PI) / 32)]));
    else if (g.kind === "arc") {
      const k = circleOf(g.a, g.m, g.b);
      if (!k) {
        out.push(g.a, g.m);
        continue;
      }
      const ccw = cross(sub(g.m, g.a), sub(g.b, g.m)) > 0;
      const a0 = Math.atan2(g.a[1] - k.c[1], g.a[0] - k.c[0]);
      let sweep = Math.atan2(g.b[1] - k.c[1], g.b[0] - k.c[0]) - a0;
      if (ccw && sweep <= 0) sweep += 2 * Math.PI;
      if (!ccw && sweep >= 0) sweep -= 2 * Math.PI;
      for (let i = 0; i < 16; i++) out.push(add(k.c, mul([Math.cos(a0 + (sweep * i) / 16), Math.sin(a0 + (sweep * i) / 16)], k.r)));
    }
  }
  return out;
}

function signedArea(p: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) a += cross(p[i]!, p[(i + 1) % p.length]!);
  return a / 2;
}

function inside(poly: Vec2[], p: Vec2): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** A curve of an offset loop, while its corners are worked out: a line, or an arc round `c` of radius `r`. */
type Piece = { kind: "line"; a: Vec2; b: Vec2; id?: string } | { kind: "arc"; c: Vec2; r: number; a: Vec2; b: Vec2; ccw: boolean; id?: string };

/**
 * A closed loop moved `d` mm outward (away from what it encloses; negative moves it in). Curves that shrink to nothing
 * or turn round on themselves mean the wall is too thick, and it says so.
 */
export function offsetLoop(loop: ProfileSeg[], d: number): ProfileSeg[] | string {
  if (loop.length === 1 && loop[0]!.kind === "circle") {
    const g = loop[0]!;
    const r = g.r + d;
    if (!(r > 1e-6)) return THIN_TOO_THICK;
    return [{ ...g, r }];
  }
  // Outward of a tangent: to its right going round anticlockwise, to its left clockwise.
  return offsetRun(loop, d, true, signedArea(polygon(loop)) > 0);
}

/**
 * An open run of lines and arcs moved `d` mm to its left as it runs from its first end (negative: to its right). Its
 * ends move straight across, so a wall built on it has square ends.
 */
export function offsetOpen(run: ProfileSeg[], d: number): ProfileSeg[] | string {
  return offsetRun(run, d, false, false);
}

/** Moves each curve across by `d` (to the right when `ccwLoop`, else to the left) and meets them at sharp corners. */
function offsetRun(loop: ProfileSeg[], d: number, closed: boolean, ccwLoop: boolean): ProfileSeg[] | string {
  const outward = (t: Vec2): Vec2 => (ccwLoop ? [t[1], -t[0]] : [-t[1], t[0]]);
  const pieces: Piece[] = [];
  for (const g of loop) {
    if (g.kind === "line") {
      const n = mul(outward(unit(sub(g.b, g.a))), d);
      pieces.push({ kind: "line", a: add(g.a, n), b: add(g.b, n), ...(g.id ? { id: g.id } : {}) });
    } else if (g.kind === "arc") {
      const k = circleOf(g.a, g.m, g.b);
      if (!k) {
        const n = mul(outward(unit(sub(g.b, g.a))), d);
        pieces.push({ kind: "line", a: add(g.a, n), b: add(g.b, n), ...(g.id ? { id: g.id } : {}) });
        continue;
      }
      const ccw = cross(sub(g.m, g.a), sub(g.b, g.m)) > 0;
      // An arc turning the way the loop goes bulges out of it, so moving out makes it bigger.
      const r = k.r + (ccw === ccwLoop ? d : -d);
      if (!(r > 1e-6)) return THIN_TOO_THICK;
      const at = (p: Vec2) => add(k.c, mul(unit(sub(p, k.c)), r));
      pieces.push({ kind: "arc", c: k.c, r, a: at(g.a), b: at(g.b), ccw, ...(g.id ? { id: g.id } : {}) });
    } else return THIN_CURVES;
  }
  // Each corner: where the two offset curves meet, nearest the corner they came from.
  const n = pieces.length;
  const ends: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p = pieces[i]!;
    const q = pieces[(i + 1) % n]!;
    // An open run's last curve ends where it ends; its first starts where it starts (below).
    if (!closed && i === n - 1) {
      ends.push(p.b);
      continue;
    }
    if (near(p.b, q.a)) {
      ends.push(p.b);
      continue;
    }
    const mid = mul(add(p.b, q.a), 0.5);
    const hits = meet(p, q);
    if (!hits.length) return THIN_TOO_THICK;
    ends.push(hits.reduce((best, h) => (len(sub(h, mid)) < len(sub(best, mid)) ? h : best)));
  }
  const out: ProfileSeg[] = [];
  for (let i = 0; i < n; i++) {
    const p = pieces[i]!;
    const a = !closed && i === 0 ? p.a : ends[(i + n - 1) % n]!;
    const b = ends[i]!;
    const id = p.id ? { id: `${p.id}~thin` } : {};
    if (p.kind === "line") {
      // A line that comes out shorter than nothing, or turned round, means the corners crossed.
      if (dot(sub(b, a), sub(p.b, p.a)) <= 1e-9) return THIN_TOO_THICK;
      out.push({ kind: "line", a, b, ...id });
    } else {
      const a0 = Math.atan2(a[1] - p.c[1], a[0] - p.c[0]);
      const was0 = Math.atan2(p.a[1] - p.c[1], p.a[0] - p.c[0]);
      const was = sweepOf(was0, Math.atan2(p.b[1] - p.c[1], p.b[0] - p.c[0]), p.ccw);
      let sweep = sweepOf(a0, Math.atan2(b[1] - p.c[1], b[0] - p.c[0]), p.ccw);
      // A trimmed arc that would now go the long way round has crossed itself.
      if (Math.abs(sweep) > Math.abs(was) + Math.PI) return THIN_TOO_THICK;
      if (Math.abs(sweep) < 1e-9) return THIN_TOO_THICK;
      sweep = sweep / 2;
      out.push({ kind: "arc", a, m: add(p.c, mul([Math.cos(a0 + sweep), Math.sin(a0 + sweep)], p.r)), b, ...id });
    }
  }
  return out;
}

/** Radians from `a0` to `a1` going anticlockwise (`ccw`) or clockwise: between 0 and ±2π. */
function sweepOf(a0: number, a1: number, ccw: boolean): number {
  let s = a1 - a0;
  if (ccw && s <= 1e-12) s += 2 * Math.PI;
  if (!ccw && s >= -1e-12) s -= 2 * Math.PI;
  return s;
}

/** Where two offset curves cross, taken as whole lines and circles. */
function meet(p: Piece, q: Piece): Vec2[] {
  if (p.kind === "line" && q.kind === "line") {
    const r = sub(p.b, p.a);
    const s = sub(q.b, q.a);
    const den = cross(r, s);
    if (Math.abs(den) < 1e-12) return [];
    return [add(p.a, mul(r, cross(sub(q.a, p.a), s) / den))];
  }
  if (p.kind === "line" && q.kind === "arc") return lineCircle(p.a, p.b, q.c, q.r);
  if (p.kind === "arc" && q.kind === "line") return lineCircle(q.a, q.b, p.c, p.r);
  if (p.kind === "arc" && q.kind === "arc") return circles(p.c, p.r, q.c, q.r);
  return [];
}

function lineCircle(a: Vec2, b: Vec2, c: Vec2, r: number): Vec2[] {
  const d = unit(sub(b, a));
  const f = sub(a, c);
  const B = dot(f, d);
  const C = dot(f, f) - r * r;
  const disc = B * B - C;
  if (disc < -1e-9) return [];
  const s = Math.sqrt(Math.max(0, disc));
  return [add(a, mul(d, -B - s)), add(a, mul(d, -B + s))];
}

function circles(c1: Vec2, r1: number, c2: Vec2, r2: number): Vec2[] {
  const dv = sub(c2, c1);
  const d = len(dv);
  if (d < 1e-12 || d > r1 + r2 + 1e-9 || d < Math.abs(r1 - r2) - 1e-9) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const m = add(c1, mul(dv, a / d));
  const perp: Vec2 = [-dv[1] / d, dv[0] / d];
  return [add(m, mul(perp, h)), add(m, mul(perp, -h))];
}
