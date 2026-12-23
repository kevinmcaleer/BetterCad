import { smoothFill } from "./smoothfill";
import { KernelError, mm } from "../errors";
import { cornerMesh, type CornerMesh, type MeshCombine } from "./combine";
import { skinOf, type Skin } from "./skin";

/**
 * Repairs on a mesh held as triangles (#854, #864, #865): Close holes and Remove loose bits worked out with plain
 * arithmetic, so they run on a mesh far bigger than OpenCascade can hold. Each takes triangles (nine numbers each)
 * and gives triangles back; the rules and the messages are those of the solid route in `occt/surfaces.ts`.
 */

/** How far off its plane, in mm, a rim's corners may be for the hole to be filled flat. */
const PLANE = 1e-3;
/** Rims with more corners than this are filled with a fan, which takes no searching. */
const EAR_LIMIT = 3000;

type P2 = [number, number];

/** The triangles of a mesh as loose corners again, with `more` coordinates after them. */
function soup(skin: Skin, keep: (t: number) => boolean, more: number[] = []): Float32Array {
  const { corners, tris } = skin;
  let n = 0;
  for (let t = 0; t < tris.length / 3; t++) if (keep(t)) n++;
  const out = new Float32Array(n * 9 + more.length);
  let at = 0;
  for (let t = 0; t < tris.length / 3; t++) {
    if (!keep(t)) continue;
    for (let k = 0; k < 3; k++) {
      const c = tris[t * 3 + k]! * 3;
      out[at++] = corners[c]!;
      out[at++] = corners[c + 1]!;
      out[at++] = corners[c + 2]!;
    }
  }
  out.set(more, at);
  return out;
}

/** The open edges of a mesh as the closed loops they make, each a run of corners the way its triangles run. */
function rims(skin: Skin): { loops: number[][]; stray: number } {
  const { tris } = skin;
  const corners = skin.corners.length / 3;
  const seen = new Map<number, number>();
  for (let h = 0; h < tris.length; h++) {
    const a = tris[h]!;
    const b = tris[h - (h % 3) + ((h + 1) % 3)]!;
    const key = a < b ? a * corners + b : b * corners + a;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const from = new Map<number, number[]>();
  const starts: number[] = [];
  for (let h = 0; h < tris.length; h++) {
    const a = tris[h]!;
    const b = tris[h - (h % 3) + ((h + 1) % 3)]!;
    if (seen.get(a < b ? a * corners + b : b * corners + a) !== 1) continue;
    const list = from.get(a);
    if (list) list.push(b);
    else from.set(a, [b]);
    starts.push(a);
  }
  const loops: number[][] = [];
  let stray = 0;
  for (const start of starts) {
    const first = from.get(start)!;
    if (!first.length) continue;
    // Where the walk comes back to a corner it has passed, that stretch is a rim of its own: two holes that touch at
    // a corner are filled one by one, not as a figure of eight.
    const loop = [start];
    const where = new Map([[start, 0]]);
    let tip = first.pop()!;
    let ended = false;
    for (;;) {
      const back = where.get(tip);
      if (back !== undefined) {
        const cut = loop.splice(back);
        for (const c of cut) where.delete(c);
        loops.push(cut);
        if (!loop.length) {
          ended = true;
          break;
        }
        loop.push(tip);
        where.set(tip, loop.length - 1);
      } else {
        where.set(tip, loop.length);
        loop.push(tip);
      }
      const next = from.get(tip);
      if (!next?.length) break;
      tip = next.pop()!;
    }
    if (!ended) stray++;
  }
  return { loops, stray };
}

/** A flat polygon, anticlockwise, cut into triangles by its ears. Null when it can't be: it crosses itself. */
function ears(p: P2[]): number[] | null {
  const left = p.map((_v, i) => i);
  const out: number[] = [];
  const turn = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  while (left.length > 3) {
    let cut = false;
    for (let i = 0; i < left.length && !cut; i++) {
      const ia = left[(i + left.length - 1) % left.length]!;
      const ib = left[i]!;
      const ic = left[(i + 1) % left.length]!;
      const a = p[ia]!;
      const b = p[ib]!;
      const c = p[ic]!;
      const area = turn(a, b, c);
      if (area <= 1e-12) continue;
      // Anything else in or on the ear blocks it: a cut through a corner would leave that corner stranded.
      const eps = -1e-9 * area;
      let clear = true;
      for (const j of left) {
        if (j === ia || j === ib || j === ic) continue;
        const q = p[j]!;
        if ((q[0] === a[0] && q[1] === a[1]) || (q[0] === b[0] && q[1] === b[1]) || (q[0] === c[0] && q[1] === c[1])) continue;
        if (turn(a, b, q) >= eps && turn(b, c, q) >= eps && turn(c, a, q) >= eps) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      out.push(ia, ib, ic);
      left.splice(i, 1);
      cut = true;
    }
    if (!cut) return null;
  }
  const [a, b, c] = left as [number, number, number];
  if (turn(p[a]!, p[b]!, p[c]!) <= 1e-12) return null;
  out.push(a, b, c);
  return out;
}

/**
 * Fills one rim, adding its triangles to `more`: a smooth patch when asked for and one comes of it, a flat face cut
 * into triangles where the rim lies in a plane, else a fan of triangles from its middle.
 */
function fillRim(c: ArrayLike<number>, tris: ArrayLike<number>, loop: number[], smooth: boolean | undefined, more: number[]): void {
  const put = (...xyz: number[]) => more.push(...xyz);
  // The fill runs the other way round the rim, so each of its edges pairs with the open one beside it.
  const q = [...loop].reverse();
  const n = q.length;
  const at = (i: number) => [c[q[i]! * 3]!, c[q[i]! * 3 + 1]!, c[q[i]! * 3 + 2]!] as const;
  const mid = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mid[k] = mid[k]! + at(i)[k]! / n;
  // Newell's normal: the way the rim faces as a whole.
  const nrm = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const a = at(i);
    const b = at((i + 1) % n);
    nrm[0] = nrm[0]! + (a[1] - b[1]) * (a[2] + b[2]);
    nrm[1] = nrm[1]! + (a[2] - b[2]) * (a[0] + b[0]);
    nrm[2] = nrm[2]! + (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len = Math.hypot(nrm[0]!, nrm[1]!, nrm[2]!);
  // Smooth: a patch that carries on the curve of the mesh round the hole, where one comes of it.
  const patch = smooth && n > 3 ? smoothFill(q, c, tris) : null;
  if (patch) {
    for (const v of patch) more.push(v);
    return;
  }
  let flat: number[] | null = null;
  if (n === 3) flat = [0, 1, 2];
  else if (len > 1e-12 && n <= EAR_LIMIT) {
    const z = nrm.map((v) => v / len);
    let level = true;
    for (let i = 0; i < n && level; i++) {
      const p = at(i);
      level = Math.abs((p[0] - mid[0]!) * z[0]! + (p[1] - mid[1]!) * z[1]! + (p[2] - mid[2]!) * z[2]!) <= PLANE;
    }
    if (level) {
      // Two directions in the plane with the normal towards the eye, so the rim runs anticlockwise.
      const k = Math.abs(z[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      let u = [k[1]! * z[2]! - k[2]! * z[1]!, k[2]! * z[0]! - k[0]! * z[2]!, k[0]! * z[1]! - k[1]! * z[0]!];
      const ul = Math.hypot(u[0]!, u[1]!, u[2]!);
      u = u.map((v) => v / ul);
      const v = [z[1]! * u[2]! - z[2]! * u[1]!, z[2]! * u[0]! - z[0]! * u[2]!, z[0]! * u[1]! - z[1]! * u[0]!];
      const flatPts: P2[] = [];
      for (let i = 0; i < n; i++) {
        const p = at(i);
        const d = [p[0] - mid[0]!, p[1] - mid[1]!, p[2] - mid[2]!];
        flatPts.push([d[0]! * u[0]! + d[1]! * u[1]! + d[2]! * u[2]!, d[0]! * v[0]! + d[1]! * v[1]! + d[2]! * v[2]!]);
      }
      flat = ears(flatPts);
    }
  }
  if (flat) for (const i of flat) put(...at(i));
  else
    for (let i = 0; i < n; i++) {
      put(...at(i));
      put(...at((i + 1) % n));
      put(mid[0]!, mid[1]!, mid[2]!);
    }
}

export interface MeshClosed {
  triangles: Float32Array;
  /** Holes filled, and holes left: bigger than `under`, or a run of open edges that is not a closed loop. */
  filled: number;
  left: number;
}

/**
 * Close holes (#864) on triangles: every hole filled, or every hole no more than `under` mm across. A hole whose rim
 * lies in a plane is filled flat; any other with a fan of triangles from its middle. Throws when there is nothing to
 * close.
 */
export function closeMeshHoles(t: Float32Array, under?: number, smooth?: boolean): MeshClosed {
  if (under !== undefined && !(under > 0)) throw new KernelError("invalid-size", "The hole size needs to be above 0 mm.");
  const skin = skinOf(t);
  if (skin.closed) throw new KernelError("failed", "This body has no holes: it is already a closed solid.");
  const c = skin.corners;
  const found = rims(skin);
  const size = (loop: number[]) => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const i of loop)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k]!, c[i * 3 + k]!);
        hi[k] = Math.max(hi[k]!, c[i * 3 + k]!);
      }
    return Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
  };
  // A triangle with nothing on any side has a rim too, but filling it would only lay the same triangle on its back.
  const own = new Set<string>();
  const name = (a: number, b: number, d: number) => [a, b, d].sort((x, y) => x - y).join(",");
  if (found.loops.some((l) => l.length === 3)) for (let k = 0; k < skin.tris.length; k += 3) own.add(name(skin.tris[k]!, skin.tris[k + 1]!, skin.tris[k + 2]!));
  const lone = found.loops.filter((l) => l.length === 3 && own.has(name(l[0]!, l[1]!, l[2]!))).length;
  found.loops = found.loops.filter((l) => !(l.length === 3 && own.has(name(l[0]!, l[1]!, l[2]!))));
  found.stray += lone;
  const sizes = found.loops.map(size);
  const take = found.loops.filter((_l, i) => under === undefined || sizes[i]! <= under);
  if (!take.length) {
    if (found.loops.length) throw new KernelError("failed", `No hole here is ${mm(under!)} across or less. The smallest is ${mm(Math.min(...sizes))}.`);
    throw new KernelError("failed", "This body has no closed rim to fill. Its open edges don't make loops.");
  }
  const more: number[] = [];
  for (const loop of take) fillRim(c, skin.tris, loop, smooth, more);
  return { triangles: soup(skin, () => true, more), filled: take.length, left: found.loops.length - take.length + found.stray };
}

/**
 * Erase and fill (#891) on triangles: the picked faces taken off a mesh, numbered as its skin numbers them. With
 * `fill`, the gaps they leave are filled as Close holes fills them, and holes the mesh already had stay open; a gap
 * that runs into an old hole is filled with it. Without, the mesh is left open where the faces were.
 */
export function eraseMeshFaces(t: Float32Array, faces: number[], fill: boolean, smooth?: boolean): MeshClosed {
  const skin = skinOf(t);
  const count = skin.faceShell.length;
  const gone = new Set(faces.filter((i) => i >= 0 && i < count));
  if (!gone.size) throw new KernelError("failed", "Pick at least one face to erase.");
  if (gone.size >= count) throw new KernelError("failed", "That would erase every face. Leave some of the body.");
  const kept = (tri: number) => !gone.has(skin.face[tri]!);
  if (!fill) return { triangles: soup(skin, kept, []), filled: 0, left: 0 };
  const corners = skin.corners.length / 3;
  const key = (a: number, b: number) => (a < b ? a * corners + b : b * corners + a);
  // The open edges there were before: a rim made only of those is a hole the mesh already had.
  const old = new Set<number>();
  if (!skin.closed) for (const loop of rims(skin).loops) loop.forEach((a, i) => old.add(key(a, loop[(i + 1) % loop.length]!)));
  const left: number[] = [];
  for (let tri = 0; tri < skin.tris.length / 3; tri++) if (kept(tri)) left.push(skin.tris[tri * 3]!, skin.tris[tri * 3 + 1]!, skin.tris[tri * 3 + 2]!);
  const after = rims({ ...skin, tris: Uint32Array.from(left) });
  const fresh = after.loops.filter((loop) => loop.some((a, i) => !old.has(key(a, loop[(i + 1) % loop.length]!))));
  const more: number[] = [];
  for (const loop of fresh) fillRim(skin.corners, left, loop, smooth, more);
  return { triangles: soup(skin, kept, more), filled: fresh.length, left: after.loops.length - fresh.length + after.stray };
}

/** Which of a mesh's separate skins are loose bits: under `under` mm across (left out: 2% of the body) and not the biggest. */
function looseSkins(skin: Skin, under?: number): { gone: boolean[]; small: number; shellOf: (tri: number) => number } {
  const { corners: c, tris } = skin;
  const shellOf = (tri: number) => skin.faceShell[skin.face[tri]!]!;
  const lo = Array.from({ length: skin.shells }, () => [Infinity, Infinity, Infinity]);
  const hi = Array.from({ length: skin.shells }, () => [-Infinity, -Infinity, -Infinity]);
  for (let tri = 0; tri < tris.length / 3; tri++) {
    const s = shellOf(tri);
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) {
        const v = c[tris[tri * 3 + j]! * 3 + k]!;
        if (v < lo[s]![k]!) lo[s]![k] = v;
        if (v > hi[s]![k]!) hi[s]![k] = v;
      }
  }
  const across = (a: number[], b: number[]) => Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
  const sizes = lo.map((a, i) => across(a, hi[i]!));
  const biggest = Math.max(0, ...sizes);
  const all = [0, 1, 2].map((k) => [Math.min(...lo.map((a) => a[k]!)), Math.max(...hi.map((a) => a[k]!))]);
  const small = under ?? across([all[0]![0]!, all[1]![0]!, all[2]![0]!], [all[0]![1]!, all[1]![1]!, all[2]![1]!]) * 0.02;
  const gone = sizes.map((s) => s < biggest && s < small);
  return { gone, small, shellOf };
}

/**
 * What import can say about a mesh at once (#869): how many holes it has (closed rims of open edges, and runs that
 * don't close) and how many loose bits, counted as Close holes and Remove loose bits count them.
 */
export function meshFaults(skin: Skin): { holes: number; loose: number } {
  const found = skin.closed ? { loops: [], stray: 0 } : rims(skin);
  return { holes: found.loops.length + found.stray, loose: skin.shells > 1 ? looseSkins(skin).gone.filter(Boolean).length : 0 };
}

/**
 * Remove loose bits (#865) on triangles: the separate skins of a mesh that are much smaller than it, taken away. A
 * skin is loose when it is under `under` mm across (left out: 2% of the body's size) and is not the biggest. Throws
 * when there is nothing to remove.
 */
export function removeMeshLoose(t: Float32Array, under?: number): { triangles: Float32Array; removed: number } {
  if (under !== undefined && !(under > 0)) throw new KernelError("invalid-size", "The size needs to be above 0 mm.");
  const skin = skinOf(t);
  const { gone, small, shellOf } = looseSkins(skin, under);
  const removed = gone.filter(Boolean).length;
  if (!removed) {
    const why = skin.shells > 1 ? `No separate piece here is under ${mm(small)} across.` : "This body is one piece, so it has no loose bits.";
    throw new KernelError("failed", why);
  }
  return { triangles: soup(skin, (tri) => !gone[shellOf(tri)]), removed };
}

/** Six times the volume a closed corner mesh holds. */
function sixVolume(m: CornerMesh): number {
  const p = m.positions;
  let six = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = [m.indices[i]! * 3, m.indices[i + 1]! * 3, m.indices[i + 2]! * 3];
    six +=
      p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) -
      p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) +
      p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return six;
}
const boxOf = (m: CornerMesh): number[] => {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i++) {
    b[i % 3] = Math.min(b[i % 3]!, m.positions[i]!);
    b[3 + (i % 3)] = Math.max(b[3 + (i % 3)]!, m.positions[i]!);
  }
  return b;
};
const loose = (m: CornerMesh): number[] => Array.from(m.indices, (v) => [m.positions[v * 3]!, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]!]).flat();

/**
 * Join overlapping pieces (#866): a mesh made of closed skins that run through each other becomes one closed skin, the
 * way a slicer would read it. A skin that lies wholly inside another is left as it is, since a file can give a hollow facing
 * outwards, which can't be told from a piece that was put there. Throws when the
 * mesh is one skin, a piece has gaps, or no two pieces run into each other.
 */
export function uniteMesh(combine: MeshCombine, t: Float32Array): { triangles: Float32Array; joined: number } {
  const skin = skinOf(t);
  if (skin.shells < 2) throw new KernelError("failed", "This body is one piece already, so there is nothing to join.");
  const count = skin.tris.length / 3;
  const shellOf = (tri: number) => skin.faceShell[skin.face[tri]!]!;
  const sizes = new Uint32Array(skin.shells);
  for (let i = 0; i < count; i++) sizes[shellOf(i)]!++;
  // Each skin by itself, with its own corners.
  const pieces: CornerMesh[] = [];
  for (let k = 0; k < skin.shells; k++) {
    const renumber = new Map<number, number>();
    const positions: number[] = [];
    const indices = new Uint32Array(sizes[k]! * 3);
    let at = 0;
    for (let i = 0; i < count; i++) {
      if (shellOf(i) !== k) continue;
      for (let j = 0; j < 3; j++) {
        const v = skin.tris[i * 3 + j]!;
        let n = renumber.get(v);
        if (n === undefined) {
          n = positions.length / 3;
          renumber.set(v, n);
          positions.push(skin.corners[v * 3]!, skin.corners[v * 3 + 1]!, skin.corners[v * 3 + 2]!);
        }
        indices[at++] = n;
      }
    }
    pieces.push({ positions: Float64Array.from(positions), indices });
  }
  // A piece whose box sits inside another's may be wholly inside it: it is when what they share is all of it.
  const boxes = pieces.map(boxOf);
  const within = (a: number[], b: number[]) => a[0]! >= b[0]! && a[1]! >= b[1]! && a[2]! >= b[2]! && a[3]! <= b[3]! && a[4]! <= b[4]! && a[5]! <= b[5]!;
  const inner = pieces.map(
    (piece, i) =>
      // A hollow is known already, and faces inwards, so it is no solid to try.
      !!skin.hollow[i] ||
      pieces.some((other, j) => {
        if (i === j || skin.hollow[j] || !within(boxes[i]!, boxes[j]!)) return false;
        const own = sixVolume(piece);
        try {
          return Math.abs(sixVolume(cornerMesh(combine("intersect", piece, [other]))) - own) <= Math.abs(own) * 1e-6;
        } catch (e) {
          // Nothing shared: it is outside. A piece with gaps is said by the join below.
          if (e instanceof KernelError && /overlap/.test(e.message)) return false;
          throw e;
        }
      }),
  );
  const outer = pieces.filter((_, i) => !inner[i]);
  if (outer.length < 2) throw new KernelError("failed", "No two pieces here run into each other. A piece inside another is left as it is.");
  const sum = combine("join", outer[0]!, outer.slice(1));
  const left = skinOf(sum).shells;
  if (left >= outer.length) throw new KernelError("failed", "These pieces don't touch, so there is nothing to join. Separate makes each one a body.");
  const kept = pieces.filter((_, i) => inner[i]).flatMap(loose);
  const triangles = new Float32Array(sum.length + kept.length);
  triangles.set(sum);
  triangles.set(kept, sum.length);
  return { triangles, joined: outer.length - left + 1 };
}
