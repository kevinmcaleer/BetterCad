/**
 * Mesh checks (#859): what is wrong with a triangle mesh, found from the triangles alone. Plain TypeScript with no DOM
 * and no OpenCascade, so it runs in a worker, in the app and in tests. Corners that share a place are welded first, so
 * a mesh whose faces each carry their own corners (an STL, or a body's display mesh) reads as one skin.
 *
 * The three quick answers come first: is it closed, do its faces agree which way is out, and does it hold a real
 * volume. Then each problem found, with a count and its groups, each group with a box to look at and the triangles or
 * edge segments to draw. The same mesh always gives the same list in the same order.
 */

export type V3 = [number, number, number];
export interface Box {
  min: V3;
  max: V3;
}

/** The kinds of problem, in the order they are listed. */
export type MeshProblemKind = "hole" | "flipped" | "insideOut" | "manyEdge" | "pinch" | "sliver" | "duplicate" | "loose";

/** One place a problem shows: a hole, a patch of flipped faces, a loose shell. */
export interface MeshProblemGroup {
  box: Box;
  /** How many triangles, edges or corners are in it. */
  count: number;
  /** A hole's rim or a run of edges, mm. */
  length?: number;
  /** The triangles involved, numbered as in the mesh's indices. */
  tris?: number[];
  /** Edge segments to draw: x, y, z of each end, six numbers a segment. */
  segs?: number[];
  /** Corners to mark, three numbers each. */
  points?: number[];
  /** The triangles' corners, nine numbers each, for drawing them; left off the far end of a very long list. */
  mesh?: number[];
}

export interface MeshProblem {
  kind: MeshProblemKind;
  /** Holes, shells, or the triangles, edges or corners at fault, as the kind counts them. */
  count: number;
  groups: MeshProblemGroup[];
}

export interface MeshReport {
  triangles: number;
  /** Separate skins, joined nowhere by an edge. */
  shells: number;
  /** How many of those are hollows: closed skins facing inwards within another. */
  hollows: number;
  /** No open edges: the skin has no holes. */
  closed: boolean;
  /** Every triangle agrees with its neighbours about which side is out. */
  oriented: boolean;
  /** Closed, and its faces point outwards: it holds a real volume. */
  outward: boolean;
  /** The volume the skin encloses, mm³ (0 when it is open). */
  volume: number;
  problems: MeshProblem[];
}

export interface MeshCheckOptions {
  /** Corners closer than this are one corner, mm. Left out: a millionth of the mesh's size. */
  weld?: number;
  /** A separate shell smaller than this across is a loose bit, mm. Left out: 2% of the mesh's size. */
  loose?: number;
  /**
   * The mesh was drawn from exact faces (a body's display mesh), not read from a file: triangles with no area are how
   * a sphere's pole or a cone's tip is drawn, so they are passed over and not listed as slivers.
   */
  drawn?: boolean;
}

/** How many groups a problem keeps its triangles and segments for; the count is always whole. */
const MAX_GROUPS = 200;
/** How many triangles of one problem come back as positions to draw. */
const MAX_DRAWN = 20000;

class Finder {
  private parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(i: number): number {
    const p = this.parent;
    while (p[i] !== i) {
      p[i] = p[p[i]!]!;
      i = p[i]!;
    }
    return i;
  }
  join(a: number, b: number): void {
    const x = this.find(a);
    const y = this.find(b);
    // The lower number leads, so groups come out in the mesh's own order.
    if (x < y) this.parent[y] = x;
    else if (y < x) this.parent[x] = y;
  }
}

const emptyBox = (): Box => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });

/** Checks a mesh: `positions` is x, y, z per corner, `indices` three corners per triangle (left out: every three corners in turn). */
export function checkMesh(positions: ArrayLike<number>, indices?: ArrayLike<number>, options: MeshCheckOptions = {}): MeshReport {
  const nt = Math.floor((indices ? indices.length : positions.length / 3) / 3);
  const cornerOf = indices ? (i: number) => indices[i]! : (i: number) => i;
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nt * 3; i++) {
    const o = cornerOf(i) * 3;
    for (let k = 0; k < 3; k++) {
      const v = positions[o + k]!;
      if (v < lo[k]!) lo[k] = v;
      if (v > hi[k]!) hi[k] = v;
    }
  }
  const size = nt ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) : 0;
  const q = options.weld ?? Math.max(size * 1e-6, 1e-9);

  // ---- weld: corners in the same cell of a grid `q` wide are one corner.
  let cap = 16;
  while (cap < nt * 6) cap *= 2;
  const table = new Int32Array(cap).fill(-1);
  const cells = new Float64Array(nt * 9);
  const pos = new Float64Array(nt * 9);
  const tris = new Uint32Array(nt * 3);
  let nv = 0;
  for (let i = 0; i < nt * 3; i++) {
    const o = cornerOf(i) * 3;
    const x = Math.round((positions[o]! - lo[0]) / q);
    const y = Math.round((positions[o + 1]! - lo[1]) / q);
    const z = Math.round((positions[o + 2]! - lo[2]) / q);
    let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & (cap - 1);
    for (;;) {
      const at = table[h]!;
      if (at < 0) {
        table[h] = nv;
        cells[nv * 3] = x;
        cells[nv * 3 + 1] = y;
        cells[nv * 3 + 2] = z;
        pos[nv * 3] = positions[o]!;
        pos[nv * 3 + 1] = positions[o + 1]!;
        pos[nv * 3 + 2] = positions[o + 2]!;
        tris[i] = nv++;
        break;
      }
      if (cells[at * 3] === x && cells[at * 3 + 1] === y && cells[at * 3 + 2] === z) {
        tris[i] = at;
        break;
      }
      h = (h + 1) & (cap - 1);
    }
  }
  const P = (v: number): V3 => [pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!];
  const grow = (b: Box, v: number) => {
    for (let k = 0; k < 3; k++) {
      const c = pos[v * 3 + k]!;
      if (c < b.min[k]!) b.min[k] = c;
      if (c > b.max[k]!) b.max[k] = c;
    }
  };
  const triBox = (list: number[]): Box => {
    const b = emptyBox();
    for (const t of list) for (let k = 0; k < 3; k++) grow(b, tris[t * 3 + k]!);
    return b;
  };

  // ---- slivers (no area, or two corners in one place) and duplicates (the same three corners again) sit out the rest.
  const skip = new Uint8Array(nt);
  const slivers: number[] = [];
  const duplicates: number[] = [];
  const cross = (t: number): V3 => {
    const a = tris[t * 3]! * 3;
    const b = tris[t * 3 + 1]! * 3;
    const c = tris[t * 3 + 2]! * 3;
    const ux = pos[b]! - pos[a]!;
    const uy = pos[b + 1]! - pos[a + 1]!;
    const uz = pos[b + 2]! - pos[a + 2]!;
    const vx = pos[c]! - pos[a]!;
    const vy = pos[c + 1]! - pos[a + 1]!;
    const vz = pos[c + 2]! - pos[a + 2]!;
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  };
  const seen = new Map<number, number[]>();
  for (let t = 0; t < nt; t++) {
    const a = tris[t * 3]!;
    const b = tris[t * 3 + 1]!;
    const c = tris[t * 3 + 2]!;
    const n = cross(t);
    const longest = Math.max(
      Math.hypot(pos[b * 3]! - pos[a * 3]!, pos[b * 3 + 1]! - pos[a * 3 + 1]!, pos[b * 3 + 2]! - pos[a * 3 + 2]!),
      Math.hypot(pos[c * 3]! - pos[b * 3]!, pos[c * 3 + 1]! - pos[b * 3 + 1]!, pos[c * 3 + 2]! - pos[b * 3 + 2]!),
      Math.hypot(pos[a * 3]! - pos[c * 3]!, pos[a * 3 + 1]! - pos[c * 3 + 1]!, pos[a * 3 + 2]! - pos[c * 3 + 2]!),
    );
    // Twice the area over the longest side is the triangle's height: under the weld distance, it has no real area.
    if (a === b || b === c || c === a || Math.hypot(n[0], n[1], n[2]) <= longest * q) {
      skip[t] = 1;
      if (!options.drawn) slivers.push(t);
      continue;
    }
    const s0 = Math.min(a, b, c);
    const s2 = Math.max(a, b, c);
    const s1 = a + b + c - s0 - s2;
    const key = (Math.imul(s0, 73856093) ^ Math.imul(s1, 19349663) ^ Math.imul(s2, 83492791)) >>> 0;
    const same = seen.get(key);
    if (!same) seen.set(key, [t]);
    else if (
      same.some((u) => {
        const x = tris[u * 3]!;
        const y = tris[u * 3 + 1]!;
        const z = tris[u * 3 + 2]!;
        return Math.min(x, y, z) === s0 && Math.max(x, y, z) === s2 && x + y + z - s0 - s2 === s1;
      })
    ) {
      skip[t] = 1;
      duplicates.push(t);
    } else same.push(t);
  }
  seen.clear();

  // ---- edges: every side of every triangle, by its two corners.
  const edgeAt = new Map<number, number>();
  const ea: number[] = [];
  const eb: number[] = [];
  const count: number[] = [];
  /** The first two triangles on each edge, each as triangle × 2 + (1 when it runs the edge from high corner to low). */
  const first: number[] = [];
  const second: number[] = [];
  const shells = new Finder(nt);
  for (let t = 0; t < nt; t++) {
    if (skip[t]) continue;
    for (let k = 0; k < 3; k++) {
      const a = tris[t * 3 + k]!;
      const b = tris[t * 3 + ((k + 1) % 3)]!;
      const key = a < b ? a * nv + b : b * nv + a;
      const side = t * 2 + (a < b ? 0 : 1);
      let e = edgeAt.get(key);
      if (e === undefined) {
        e = ea.length;
        edgeAt.set(key, e);
        ea.push(Math.min(a, b));
        eb.push(Math.max(a, b));
        count.push(1);
        first.push(side);
        second.push(-1);
      } else {
        if (count[e] === 1) second[e] = side;
        count[e]!++;
        shells.join(first[e]! >> 1, t);
      }
    }
  }
  edgeAt.clear();
  const ne = ea.length;

  // ---- which way round: walk each skin across its two-triangle edges; neighbours must run a shared edge opposite ways.
  const turn = new Int8Array(nt).fill(-1);
  const next: number[][] = [];
  {
    const starts = new Int32Array(nt + 1);
    for (let e = 0; e < ne; e++)
      if (count[e] === 2) {
        starts[(first[e]! >> 1) + 1]!++;
        starts[(second[e]! >> 1) + 1]!++;
      }
    for (let t = 0; t < nt; t++) starts[t + 1]! += starts[t]!;
    const fill = starts.slice(0, nt);
    const list = new Int32Array(starts[nt]!);
    for (let e = 0; e < ne; e++)
      if (count[e] === 2) {
        const s = first[e]!;
        const u = second[e]!;
        // Stored as the other triangle × 2 + (1 when the two disagree, which is when they run the edge the same way).
        const differ = (s & 1) === (u & 1) ? 1 : 0;
        list[fill[s >> 1]!++] = (u >> 1) * 2 + differ;
        list[fill[u >> 1]!++] = (s >> 1) * 2 + differ;
      }
    const queue = new Int32Array(nt);
    const patch = new Int32Array(nt).fill(-1);
    for (let t0 = 0; t0 < nt; t0++) {
      if (skip[t0] || turn[t0]! >= 0) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = t0;
      turn[t0] = 0;
      const sides: number[][] = [[], []];
      while (head < tail) {
        const t = queue[head++]!;
        sides[turn[t]!]!.push(t);
        for (let i = starts[t]!; i < starts[t + 1]!; i++) {
          const u = list[i]! >> 1;
          if (turn[u]! >= 0) continue;
          turn[u] = (turn[t]! ^ (list[i]! & 1)) as 0 | 1;
          queue[tail++] = u;
        }
      }
      // The fewer are the flipped ones; a tie leaves the first triangle's side as right.
      const wrong = sides[1]!.length < sides[0]!.length ? 1 : sides[0]!.length < sides[1]!.length ? 0 : 1;
      if (sides[wrong]!.length) {
        const flipped = sides[wrong]!.sort((a, b) => a - b);
        // Flipped triangles that touch are one patch.
        const mark = new Finder(flipped.length);
        flipped.forEach((t, i) => (patch[t] = i));
        flipped.forEach((t, i) => {
          for (let j = starts[t]!; j < starts[t + 1]!; j++) {
            const u = list[j]! >> 1;
            if (patch[u]! >= 0) mark.join(i, patch[u]!);
          }
        });
        const groups = new Map<number, number[]>();
        flipped.forEach((t, i) => {
          const r = mark.find(i);
          const g = groups.get(r);
          if (g) g.push(t);
          else groups.set(r, [t]);
        });
        for (const g of groups.values()) next.push(g);
        for (const t of flipped) patch[t] = -1;
      }
      if (wrong === 0) for (let i = 0; i < tail; i++) turn[queue[i]!] = (1 - turn[queue[i]!]!) as 0 | 1;
    }
  }
  const flippedGroups = next.sort((a, b) => a[0]! - b[0]!);

  // ---- open edges, gathered into holes: rims that share a corner are one hole.
  const problems: MeshProblem[] = [];
  const edgeGroups = (pick: (e: number) => boolean): MeshProblemGroup[] => {
    const chosen: number[] = [];
    for (let e = 0; e < ne; e++) if (pick(e)) chosen.push(e);
    if (!chosen.length) return [];
    const at = new Map<number, number>();
    const rims = new Finder(chosen.length);
    chosen.forEach((e, i) => {
      for (const v of [ea[e]!, eb[e]!]) {
        const j = at.get(v);
        if (j === undefined) at.set(v, i);
        else rims.join(i, j);
      }
    });
    const groups = new Map<number, MeshProblemGroup>();
    chosen.forEach((e, i) => {
      const r = rims.find(i);
      let g = groups.get(r);
      if (!g) groups.set(r, (g = { box: emptyBox(), count: 0, length: 0, segs: [] }));
      const a = P(ea[e]!);
      const b = P(eb[e]!);
      g.count++;
      g.length! += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      g.segs!.push(...a, ...b);
      grow(g.box, ea[e]!);
      grow(g.box, eb[e]!);
    });
    return [...groups.values()];
  };
  const trim = (groups: MeshProblemGroup[]) =>
    groups.map((g, i) => (i < MAX_GROUPS ? g : { box: g.box, count: g.count, ...(g.length === undefined ? {} : { length: g.length }) }));
  const holes = edgeGroups((e) => count[e] === 1);
  if (holes.length) problems.push({ kind: "hole", count: holes.length, groups: trim(holes) });

  if (flippedGroups.length)
    problems.push({
      kind: "flipped",
      count: flippedGroups.reduce((n, g) => n + g.length, 0),
      groups: trim(flippedGroups.map((g) => ({ box: triBox(g), count: g.length, tris: g }))),
    });

  // ---- shells: their volumes, with every triangle read the way its skin's majority runs.
  const shellOf = new Map<number, { tris: number[]; volume: number; open: boolean; box: Box }>();
  for (let t = 0; t < nt; t++) {
    if (skip[t]) continue;
    const r = shells.find(t);
    let s = shellOf.get(r);
    if (!s) shellOf.set(r, (s = { tris: [], volume: 0, open: false, box: emptyBox() }));
    s.tris.push(t);
    const a = P(tris[t * 3]!);
    const b = P(tris[t * 3 + 1]!);
    const c = P(tris[t * 3 + 2]!);
    // Measured from the mesh's low corner, so a part far from the origin loses no precision.
    const v =
      ((a[0] - lo[0]) * ((b[1] - lo[1]) * (c[2] - lo[2]) - (b[2] - lo[2]) * (c[1] - lo[1])) +
        (a[1] - lo[1]) * ((b[2] - lo[2]) * (c[0] - lo[0]) - (b[0] - lo[0]) * (c[2] - lo[2])) +
        (a[2] - lo[2]) * ((b[0] - lo[0]) * (c[1] - lo[1]) - (b[1] - lo[1]) * (c[0] - lo[0]))) /
      6;
    s.volume += turn[t] === 1 ? -v : v;
    for (let k = 0; k < 3; k++) grow(s.box, tris[t * 3 + k]!);
  }
  for (let e = 0; e < ne; e++) if (count[e] !== 2) shellOf.get(shells.find(first[e]! >> 1))!.open = true;
  const all = [...shellOf.values()];
  const inside = (a: Box, b: Box) => [0, 1, 2].every((k) => a.min[k]! >= b.min[k]! && a.max[k]! <= b.max[k]!);
  // A closed skin with its faces pointing inwards is inside out, unless it sits within another: then it is a hollow.
  const hollows = all.filter((s) => !s.open && s.volume < 0 && all.some((o) => o !== s && !o.open && o.volume > 0 && inside(s.box, o.box))).length;
  const insideOut = all.filter((s) => !s.open && s.volume < 0 && !all.some((o) => o !== s && !o.open && o.volume > 0 && inside(s.box, o.box)));
  if (insideOut.length)
    problems.push({ kind: "insideOut", count: insideOut.length, groups: trim(insideOut.map((s) => ({ box: s.box, count: s.tris.length, tris: s.tris }))) });

  const many = edgeGroups((e) => count[e]! > 2);
  if (many.length) problems.push({ kind: "manyEdge", count: many.reduce((n, g) => n + g.count, 0), groups: trim(many) });

  // ---- pinched corners: a corner whose triangles make more than one fan, touching only at the point.
  {
    const fans = new Finder(nt * 3);
    const cornerIn = (t: number, v: number) => t * 3 + (tris[t * 3] === v ? 0 : tris[t * 3 + 1] === v ? 1 : 2);
    const onMany = new Uint8Array(nv);
    for (let e = 0; e < ne; e++) {
      if (count[e]! > 2) {
        onMany[ea[e]!] = 1;
        onMany[eb[e]!] = 1;
      } else if (count[e] === 2) {
        const t = first[e]! >> 1;
        const u = second[e]! >> 1;
        fans.join(cornerIn(t, ea[e]!), cornerIn(u, ea[e]!));
        fans.join(cornerIn(t, eb[e]!), cornerIn(u, eb[e]!));
      }
    }
    const root = new Int32Array(nv).fill(-1);
    const pinched = new Uint8Array(nv);
    for (let t = 0; t < nt; t++) {
      if (skip[t]) continue;
      for (let k = 0; k < 3; k++) {
        const v = tris[t * 3 + k]!;
        const r = fans.find(t * 3 + k);
        if (root[v]! < 0) root[v] = r;
        else if (root[v] !== r && !onMany[v]) pinched[v] = 1;
      }
    }
    const groups: MeshProblemGroup[] = [];
    for (let v = 0; v < nv; v++)
      if (pinched[v]) {
        const p = P(v);
        groups.push({ box: { min: [...p], max: [...p] }, count: 1, points: [...p] });
      }
    if (groups.length) problems.push({ kind: "pinch", count: groups.length, groups: trim(groups) });
  }

  const each = (list: number[]): MeshProblemGroup[] => list.map((t) => ({ box: triBox([t]), count: 1, tris: [t] }));
  if (slivers.length) problems.push({ kind: "sliver", count: slivers.length, groups: trim(each(slivers)) });
  if (duplicates.length) problems.push({ kind: "duplicate", count: duplicates.length, groups: trim(each(duplicates)) });

  // ---- loose bits: separate shells much smaller than the part.
  if (all.length > 1) {
    const small = options.loose ?? size * 0.02;
    const across = (s: { box: Box }) => Math.hypot(s.box.max[0] - s.box.min[0], s.box.max[1] - s.box.min[1], s.box.max[2] - s.box.min[2]);
    const biggest = Math.max(...all.map(across));
    const loose = all.filter((s) => across(s) < biggest && across(s) < small);
    if (loose.length)
      problems.push({ kind: "loose", count: loose.length, groups: trim(loose.map((s) => ({ box: s.box, count: s.tris.length, tris: s.tris }))) });
  }

  // The triangles to draw, as positions: the first MAX_DRAWN of each problem.
  for (const p of problems) {
    let room = MAX_DRAWN;
    for (const g of p.groups) {
      if (!g.tris || room <= 0) continue;
      const list = g.tris.length > room ? g.tris.slice(0, room) : g.tris;
      room -= list.length;
      g.mesh = [];
      for (const t of list) for (let k = 0; k < 3; k++) g.mesh.push(...P(tris[t * 3 + k]!));
    }
  }

  const closed = nt > 0 && !holes.length && !many.length;
  const volume = closed ? all.reduce((n, s) => n + s.volume, 0) : 0;
  return {
    triangles: nt,
    shells: all.length,
    hollows,
    closed,
    oriented: !flippedGroups.length,
    outward: closed && !insideOut.length && volume > 0,
    volume,
    problems,
  };
}
