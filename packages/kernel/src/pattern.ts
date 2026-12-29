import type { Part, PatternFeature, Vec3 } from "./document";
import type { Geo } from "./construct";
import { frameToLocal } from "./extrude";
import { partFrame } from "./catalogue";
import type { Mat4 } from "./pose";
import { MAX_TRACK_PIECES, trackProblem } from "./track";

/**
 * Mirror and patterns (#69): copies that follow the original. A rectangular copy is the part moved, so a box stays a
 * box you can resize. A mirrored or turned copy is a new body made from the original as it stood (`Part.copy`), since a
 * mirror can't be written as a move and a turn about an axis away from the part would need its turns composed.
 */

export type WorldAxis = "x" | "y" | "z";
export type MirrorPlane = "XY" | "XZ" | "YZ";
/** Track: one piece repeated round two or more wheels, joined end to end (a tank tread, a chain). */
export type PatternKind = "mirror" | "rect" | "circle" | "track";
/**
 * What a Mirror or Pattern copies: whole bodies, the cuts, joins and holes of chosen features (onto the same bodies), or
 * every body of a component (Mirror only).
 */
export type MirrorOf = "bodies" | "features" | "component";

/** A plane in the world (or in a part's own coordinates): a point on it and its unit normal. */
export interface Plane {
  origin: Vec3;
  normal: Vec3;
}

/**
 * A flat face picked as the mirror plane: the face, and its plane in its body's own coordinates, so the plane follows
 * the body when an earlier step moves or turns it.
 */
export interface MirrorFace extends Plane {
  body: string;
  face: number;
}

/** How one copy is made from the original: moved, mirrored across a plane, or turned round an axis, in the world. */
export type CopyMove =
  | { move: Vec3 }
  | { mirror: { origin: Vec3; normal: Vec3 } }
  | { turn: { origin: Vec3; axis: Vec3; deg: number } }
  /** Moved and turned at once (a track's piece): a column-major 4 × 4 with no scale. */
  | { place: Mat4 };

/** A body made from another (Mirror and circular patterns): `body` as it stood, transformed, then held at `at`. */
export interface CopySpec {
  body: Part;
  by: Exclude<CopyMove, { move: Vec3 }>;
  /** Where the copy's own coordinates start: its position when it was made, so a later move carries it. */
  at: Vec3;
}

/** More copies than this in one step is almost surely a typing slip, and would take minutes to build. */
export const PATTERN_LIMIT = 100;

export const PATTERN_DEFAULTS: Omit<PatternFeature, "id" | "name" | "type" | "parts" | "kind"> = {
  plane: "YZ",
  offset: 0,
  dir1: "x",
  count1: 3,
  spacing1: 20,
  dir2: "y",
  count2: 1,
  spacing2: 20,
  axis: "z",
  count: 6,
  angle: 360,
  join: false,
};

const AXIS: Record<WorldAxis, Vec3> = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } };
const NORMAL: Record<MirrorPlane, WorldAxis> = { XY: "z", XZ: "y", YZ: "x" };

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scale = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const tidy = (v: Vec3): Vec3 => ({ x: tidyN(v.x), y: tidyN(v.y), z: tidyN(v.z) });
/** Rounds away float dust (1e-12) so a turned copy at 90° sits exactly where a person would type it. */
const tidyN = (n: number) => Math.round(n * 1e9) / 1e9 + 0;

/** What the step copies: a Pattern never copies a component, so one switched from a Mirror of a component copies bodies. */
export function copiesWhat(f: Pick<PatternFeature, "kind" | "of">): MirrorOf {
  const of = f.of ?? "bodies";
  return of === "component" && f.kind !== "mirror" ? "bodies" : of;
}

/** Why the step can't be made as set, or null. */
export function patternProblem(f: PatternFeature): string | null {
  const whole = (n: number) => Number.isInteger(n) && n >= 1;
  const of = copiesWhat(f);
  if (of === "features") {
    if (!f.features?.length) return f.kind === "mirror" ? "Pick the features to mirror" : "Pick the features to copy";
  } else if (of === "component") {
    if (!f.link) return "Pick the component to mirror";
  } else if (!f.parts.length) return "Pick the bodies to copy";
  if (f.kind === "rect") {
    if (!whole(f.count1) || !whole(f.count2)) return "Counts are whole numbers, 1 or more";
    if (f.count1 * f.count2 < 2) return "Give it 2 or more copies in a direction";
    if (f.count1 > 1 && !(Math.abs(f.spacing1) > 1e-9)) return "Give it a spacing other than 0 mm";
    if (f.count2 > 1 && !(Math.abs(f.spacing2) > 1e-9)) return "Give it a spacing other than 0 mm";
    if (f.count2 > 1 && f.dir2 === f.dir1) return "Pick two different directions";
  }
  if (f.kind === "circle") {
    if (!whole(f.count) || f.count < 2) return "Give it a count of 2 or more";
    if (!(f.angle > 0 && f.angle <= 360)) return "Give it an angle from 1° to 360°";
  }
  if (f.kind === "track") {
    if (of !== "bodies") return "A track copies one body: the track piece";
    return trackProblem(f.track, f.parts.length);
  }
  if (f.skip?.length && (f.kind === "rect" || f.kind === "circle") && copiesPer(f) > 0 && keptCopies(f).length === 0) return "Leave at least one copy in";
  if (copiesPer(f) * Math.max(f.parts.length, of === "features" ? (f.features?.length ?? 0) : 0) > PATTERN_LIMIT)
    return `That's more than ${PATTERN_LIMIT} copies. Use fewer.`;
  return null;
}

/** How many copies each original gets (the original is not counted). */
export function copiesPer(f: PatternFeature): number {
  if (f.kind === "mirror") return 1;
  if (f.kind === "rect") return Math.max(0, Math.floor(f.count1) * Math.floor(f.count2) - 1);
  if (f.kind === "track") return Math.max(0, Math.min(MAX_TRACK_PIECES, Math.floor(f.track?.count ?? 0)) - 1);
  return Math.max(0, Math.floor(f.count) - 1);
}

/** The numbers of the copies it makes, 1 up, without those left out (`skip`). */
export function keptCopies(f: PatternFeature): number[] {
  const left = new Set(f.kind === "rect" || f.kind === "circle" ? (f.skip ?? []) : []);
  return Array.from({ length: copiesPer(f) }, (_, k) => k + 1).filter((n) => !left.has(n));
}

/** An axis a circular pattern turns round, in the world: a point on it and its unit direction. */
export interface Axis {
  origin: Vec3;
  dir: Vec3;
}

/**
 * Each copy's move from the original, in order; the original itself is left out. A mirror uses `plane` when given, a
 * circle `axis` (a construction axis) in place of its world axis.
 */
export function patternMoves(f: PatternFeature, plane?: Plane, axis?: Axis): CopyMove[] {
  // A track's moves come from its wheels where they are now (track.ts layTrack), worked out in build.
  if (f.kind === "track") return [];
  if (f.kind === "mirror") {
    if (plane) return [{ mirror: plane }];
    const normal = AXIS[NORMAL[f.plane]];
    return [{ mirror: { origin: scale(normal, f.offset), normal } }];
  }
  if (f.kind === "rect") {
    const out: CopyMove[] = [];
    for (const j of runPlaces(f.count2, f.both2))
      for (const i of runPlaces(f.count1, f.both1))
        if (i || j) out.push({ move: tidy(add(scale(AXIS[f.dir1], i * f.spacing1), scale(AXIS[f.dir2], j * f.spacing2))) });
    return out;
  }
  const n = Math.floor(f.count);
  const round = axis ? { origin: axis.origin, axis: unit(axis.dir) } : { origin: { x: 0, y: 0, z: 0 }, axis: AXIS[f.axis] };
  return runPlaces(n, f.both)
    .filter((k) => k)
    .map((k) => ({ turn: { ...round, deg: k * circleStep(f) } }));
}

/**
 * The places along one run, in order, as steps from the original (0): 0 up to count − 1, or both ways, half the count
 * back (rounded down) and the rest on.
 */
export function runPlaces(count: number, both?: boolean): number[] {
  const n = Math.max(1, Math.floor(count));
  const back = both ? Math.floor((n - 1) / 2) : 0;
  return Array.from({ length: n }, (_, k) => k - back);
}

/**
 * Degrees between a circle's copies. A full circle shares the turn out evenly; a part circle puts the copies at each
 * end of the angle (both ways round, the angle is shared out the same, with the original partway along it).
 */
export function circleStep(f: Pick<PatternFeature, "count" | "angle">): number {
  const n = Math.floor(f.count);
  return f.angle >= 360 ? 360 / n : f.angle / Math.max(1, n - 1);
}

/** What a pattern's places depend on. */
export type PatternRuns = Pick<Partial<PatternFeature>, "count1" | "count2" | "count" | "both1" | "both2" | "both"> & { kind: string };

/**
 * A copy's number (as `skip` counts it) from its place: steps from the original along each run, as Fusion numbers
 * them. 0 is the original, and undefined is a place outside the pattern.
 */
export function placeNumber(f: PatternRuns, i: number, j = 0): number | undefined {
  if (f.kind !== "rect" && f.kind !== "circle") return undefined;
  const one = f.kind === "rect" ? runPlaces(f.count1 ?? 1, f.both1) : runPlaces(f.count ?? 1, f.both);
  const two = f.kind === "rect" ? runPlaces(f.count2 ?? 1, f.both2) : [0];
  const a = one.indexOf(i);
  const b = two.indexOf(j);
  if (a < 0 || b < 0) return undefined;
  const s = b * one.length + a;
  const o = two.indexOf(0) * one.length + one.indexOf(0);
  return s === o ? 0 : s < o ? s + 1 : s;
}

/**
 * The axis a circular pattern turns round, where it is now: a body's edge or round face (`axisRef`, given as `picked`
 * where it is now) or a construction axis (`axisStep`); undefined for a world axis, and a message when the axis is gone.
 */
export function patternAxis(
  f: PatternFeature,
  construct: readonly { id: string; geo: { what: string; origin?: readonly number[]; dir?: readonly number[] } }[] = [],
  picked?: Geo | string,
): Axis | string | undefined {
  if (f.kind !== "circle") return undefined;
  if (f.axisRef) {
    if (typeof picked === "string") return "The edge it turns round is gone";
    if (picked?.t === "circle") return { origin: v3(picked.centre), dir: unit(v3(picked.axis)) };
    if (picked?.t === "line") return { origin: v3(picked.origin), dir: unit(v3(picked.dir)) };
    return "The edge it turns round is gone";
  }
  if (!f.axisStep) return undefined;
  const c = construct.find((x) => x.id === f.axisStep);
  if (c?.geo.what !== "axis" || !c.geo.origin || !c.geo.dir) return "The axis it turns round is gone";
  return { origin: v3(c.geo.origin), dir: unit(v3(c.geo.dir)) };
}

const unit = (v: Vec3): Vec3 => scale(v, 1 / (Math.hypot(v.x, v.y, v.z) || 1));
const v3 = (a: readonly number[]): Vec3 => ({ x: a[0]!, y: a[1]!, z: a[2]! });
const arr = (v: Vec3): [number, number, number] => [v.x, v.y, v.z];
type Placed = Pick<Part, "position" | "rotation">;

/** A direction in a part's own coordinates, turned into the world by the part's turn. */
function turnToWorld(v: Vec3, p: Placed): Vec3 {
  const fr = partFrame(p.position, p.rotation);
  const x = v3(fr.x);
  const z = v3(fr.normal);
  const y = cross(z, x);
  return add(add(scale(x, v.x), scale(y, v.y)), scale(z, v.z));
}

/**
 * A copy's move in a part's own coordinates, as the part stands now: how a feature's cut or join is made again on the
 * same body (Mirror and Pattern of features).
 */
export function moveToLocal(m: CopyMove, p: Placed): CopyMove {
  if ("place" in m) {
    // Seen from the part: where its own origin and axes go, brought back into its own coordinates.
    const back = (w: Vec3) => planeToLocal({ origin: w, normal: AXIS.z }, p).origin;
    const at = (v: Vec3) => back(movePoint(add(turnToWorld(v, p), p.position), m));
    const o = at({ x: 0, y: 0, z: 0 });
    const c = [AXIS.x, AXIS.y, AXIS.z].map((e) => sub(at(e), o));
    return { place: [c[0]!.x, c[0]!.y, c[0]!.z, 0, c[1]!.x, c[1]!.y, c[1]!.z, 0, c[2]!.x, c[2]!.y, c[2]!.z, 0, o.x, o.y, o.z, 1] };
  }
  if ("mirror" in m) return { mirror: planeToLocal(m.mirror, p) };
  if ("turn" in m) {
    const l = planeToLocal({ origin: m.turn.origin, normal: m.turn.axis }, p);
    return { turn: { origin: l.origin, axis: l.normal, deg: m.turn.deg } };
  }
  // A move is a direction: where the part's own origin goes, seen from the part.
  return { move: planeToLocal({ origin: add(p.position, m.move), normal: AXIS.z }, p).origin };
}

/**
 * The moves an op is made with, in the part's own coordinates, first first: `mirror` (older files) then `by`. Each
 * Mirror or Pattern of features adds one to the end.
 */
export function opMoves(o: { mirror?: Plane[]; by?: CopyMove[] }): CopyMove[] {
  return [...(o.mirror ?? []).map((m): CopyMove => ({ mirror: m })), ...(o.by ?? [])];
}

/** The move that undoes a copy's move. */
export function undoMove(m: CopyMove): CopyMove {
  if ("mirror" in m) return m;
  if ("place" in m) {
    // Rᵀ, and −Rᵀ t.
    const e = m.place;
    const t = { x: e[12]!, y: e[13]!, z: e[14]! };
    const r = [0, 1, 2].map((i) => ({ x: e[i * 4]!, y: e[i * 4 + 1]!, z: e[i * 4 + 2]! }));
    const tt = r.map((c) => -dot(c, t));
    return { place: [r[0]!.x, r[1]!.x, r[2]!.x, 0, r[0]!.y, r[1]!.y, r[2]!.y, 0, r[0]!.z, r[1]!.z, r[2]!.z, 0, tt[0]!, tt[1]!, tt[2]!, 1] };
  }
  if ("turn" in m) return { turn: { ...m.turn, deg: -m.turn.deg } };
  return { move: scale(m.move, -1) };
}

/** A world plane in a part's own coordinates, as the part stands now. */
export function planeToLocal(pl: Plane, p: Placed): Plane {
  const fr = frameToLocal({ origin: arr(pl.origin), x: [1, 0, 0], normal: arr(pl.normal) }, p);
  return { origin: tidy(v3(fr.origin)), normal: tidy(unit(v3(fr.normal))) };
}

/** A plane in a part's own coordinates, in the world as the part stands now. */
export function planeToWorld(pl: Plane, p: Placed): Plane {
  return { origin: tidy(add(turnToWorld(pl.origin, p), p.position)), normal: tidy(unit(turnToWorld(pl.normal, p))) };
}

/** A flat face of `part`, picked in the world (its centre and outward normal), as a mirror plane that follows it. */
export function mirrorFace(part: Pick<Part, "id" | "position" | "rotation">, face: number, origin: Vec3, normal: Vec3): MirrorFace {
  return { body: part.id, face, ...planeToLocal({ origin, normal: unit(normal) }, part) };
}

/**
 * The world plane a Mirror step mirrors across, with its offset: an origin plane, or its picked face where that face's
 * body stands now. A message when the face's body is gone.
 */
export function mirrorPlane(
  f: Pick<PatternFeature, "plane" | "offset" | "face" | "step">,
  parts: readonly Part[],
  construct: readonly { id: string; geo: { what: string; frame?: { origin: number[]; normal: number[] } } }[] = [],
): Plane | string {
  if (f.step) {
    const c = construct.find((x) => x.id === f.step);
    if (c?.geo.what !== "plane" || !c.geo.frame) return "The construction plane it mirrors across is gone";
    const n = v3(c.geo.frame.normal);
    return { origin: tidy(add(v3(c.geo.frame.origin), scale(n, f.offset))), normal: tidy(n) };
  }
  if (!f.face) {
    const normal = AXIS[NORMAL[f.plane]];
    return { origin: scale(normal, f.offset), normal };
  }
  const body = parts.find((p) => p.id === f.face!.body);
  if (!body) return "The face it mirrors across is gone";
  const w = planeToWorld(f.face, body);
  return { origin: tidy(add(w.origin, scale(w.normal, f.offset))), normal: w.normal };
}

/**
 * Body steps a Mirror or Pattern of features can copy: joins, cuts, intersections, holes, and finishes that pick edges or
 * faces (#426). A shell can't be: a second shell on the same body would hollow it again.
 */
export const MIRRORED_OPS = new Set(["join", "cut", "intersect", "hole", "fillet", "chamfer", "pushpull", "offsetFace"]);
/** Copyable steps that pick edges or faces, so each copy finds its own where the original's picks were. */
export const FINISH_OPS = new Set(["fillet", "chamfer", "pushpull", "offsetFace"]);

/** Where a point goes under a copy's move. */
export function movePoint(p: Vec3, m: CopyMove): Vec3 {
  if ("move" in m) return tidy(add(p, m.move));
  if ("place" in m) {
    const e = m.place;
    return tidy({
      x: e[0]! * p.x + e[4]! * p.y + e[8]! * p.z + e[12]!,
      y: e[1]! * p.x + e[5]! * p.y + e[9]! * p.z + e[13]!,
      z: e[2]! * p.x + e[6]! * p.y + e[10]! * p.z + e[14]!,
    });
  }
  if ("mirror" in m) {
    const { origin, normal } = m.mirror;
    return tidy(sub(p, scale(normal, 2 * dot(sub(p, origin), normal))));
  }
  const { origin, axis, deg } = m.turn;
  const v = sub(p, origin);
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  // Rodrigues: v cos + (k × v) sin + k (k · v)(1 − cos).
  return tidy(add(origin, add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)))));
}

/** The id of copy `k` of part `from`: fixed by the step, so changing the count keeps the others' ids (and looks). */
export const copyId = (f: { id: string }, from: string, k: number) => `${f.id}.${from}.${k}`;

/** The ids of the parts the step makes (none when the copies are joined to their originals). */
export function patternCopyIds(f: PatternFeature): string[] {
  if (f.join && f.kind !== "track") return [];
  const kept = f.kind === "track" ? Array.from({ length: copiesPer(f) }, (_, k) => k + 1) : keptCopies(f);
  return f.parts.flatMap((from) => kept.map((n) => copyId(f, from, n - 1)));
}

/** A Mirror's plane on its tile: "YZ", "YZ at 5 mm", "a face of Box 2", "Plane 1". `owner` names the face's body or the plane. */
export function mirrorPlaneText(f: Pick<PatternFeature, "offset" | "step" | "face" | "plane">, owner?: string): string {
  const at = f.offset ? ` at ${f.offset} mm` : "";
  if (f.step) return `${owner ?? "a construction plane"}${at}`;
  return f.face ? `a face of ${owner ?? "a body"}${at}` : `${f.plane}${at}`;
}

/** A copy's name: "Box 1 mirrored", "Box 1 copy 2". */
export const copyName = (f: PatternFeature, src: string, k: number) =>
  f.kind === "mirror" ? `${src} mirrored` : f.kind === "track" ? `${src} ${k + 2}` : `${src} copy ${k + 1}`;

/** One copy of a part as it stands. */
export function copyPart(src: Part, m: CopyMove, id: string, name: string): Part {
  if ("move" in m) return { ...src, id, name, hidden: false, position: movePoint(src.position, m), size: { ...src.size } };
  const at = movePoint(src.position, m);
  return {
    id,
    name,
    kind: "solid",
    hidden: false,
    position: at,
    size: { ...src.size },
    copy: { body: { ...src, hidden: false }, by: m, at },
    ...(src.hole ? { hole: true } : {}),
    ...(src.fit ? { fit: src.fit } : {}),
    ...(src.gap !== undefined ? { gap: src.gap } : {}),
    ...(src.reference ? { reference: true } : {}),
    ...(src.link ? { link: src.link } : {}),
  };
}

/** The step's summary on its tile: "Box 1, 3 × 2 at 20 mm". `axisName` names a circle's construction axis. */
export function patternSummary(f: PatternFeature, who: string, faceOwner?: string, axisName?: string): string {
  const joined = f.join ? ", joined" : "";
  if (f.kind === "mirror") return `${who} across ${mirrorPlaneText(f, faceOwner)}${joined}`;
  if (f.kind === "track") {
    const n = f.track?.wheels.length ?? 0;
    return `${who}, ${f.track?.count ?? 0} pieces round ${n === 1 ? "1 wheel" : `${n} wheels`}`;
  }
  const left = f.kind === "rect" || f.kind === "circle" ? (f.skip?.filter((n) => n >= 1 && n <= copiesPer(f)).length ?? 0) : 0;
  const out = left ? `, ${left} left out` : "";
  if (f.kind === "rect") {
    const two = f.count2 > 1 ? ` × ${f.count2} along ${f.dir2.toUpperCase()}${f.both2 ? " both ways" : ""} at ${f.spacing2} mm` : "";
    return `${who}, ${f.count1} along ${f.dir1.toUpperCase()}${f.both1 ? " both ways" : ""} at ${f.spacing1} mm${two}${out}${joined}`;
  }
  const over = (f.angle < 360 ? ` over ${f.angle}°` : "") + (f.both ? " both ways" : "");
  return `${who}, ${f.count} round ${f.axisStep || f.axisRef ? (axisName ?? "an axis") : f.axis.toUpperCase()}${over}${out}${joined}`;
}
