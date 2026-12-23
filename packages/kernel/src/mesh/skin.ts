import type { BodyMesh } from "../mesh";

/**
 * A mesh body held as triangles (#854): what the view draws and what Properties reads, worked out from the file's
 * triangles with plain arithmetic. No OpenCascade, so a 500,000 triangle STL is ready in about a second where sewing
 * it into faces took minutes.
 *
 * The steps: corners in the same place become one corner; triangles with no area and repeats are left out; windings
 * are made to agree across each skin and to face outwards where it is closed; flat runs of triangles become one face
 * each, so a printed cube reads as six faces. The faces, edges and corners are numbered in a fixed order (faces by
 * their first triangle; edges and corners as each face's rims are walked), which the OpenCascade body built from the
 * same skin has to follow.
 */
export interface Skin {
  mesh: BodyMesh;
  measure: SkinMeasure;
  /** Every edge is shared by exactly two triangles. */
  closed: boolean;
  /** Separate skins: sets of triangles joined edge to edge. */
  shells: number;
  /** Per skin, 1 where it is a hollow inside another skin: it faces inwards and takes from the volume. */
  hollow: Uint8Array;
  /** What was put right on the way: triangles turned over, turned inside out, with no area, or given twice. */
  tidied: { flipped: number; insideOut: number; flat: number; repeated: number };
  /** x, y, z per welded corner. */
  corners: Float64Array;
  /** Three corner numbers per kept triangle, wound outwards. */
  tris: Uint32Array;
  /** The face each kept triangle belongs to. */
  face: Uint32Array;
  /** The skin each face is part of. A skin's faces are numbered together. */
  faceShell: Uint32Array;
  /** The outward unit normal of each face. */
  normals: Float64Array;
  /**
   * Each face's rim as loops of edges, the outside loop first and then its holes, each in the order it runs with the
   * face on its left seen from outside. An edge the face runs backwards is written as minus its number, less one.
   */
  rims: number[][][];
  /** The corner each edge starts and ends at, as it was first walked. */
  edgeEnds: Uint32Array;
  /** The welded corner each numbered corner of the body is. */
  vertexCorners: Uint32Array;
}

/** The numbers Properties shows, in the kernel's `Measure` shape. */
export interface SkinMeasure {
  volume: number;
  area: number;
  centroid: [number, number, number];
  inertia: [number, number, number, number, number, number];
  bbox: { min: [number, number, number]; max: [number, number, number] };
  solids: number;
  faces: number;
  edges: number;
  vertices: number;
}

/** Corners closer than this, in mm, are one corner: the tolerance imports have always been sewn at. */
const WELD = 1e-4;
/** Triangles within this angle of a face's first triangle, in radians, and in its plane, are part of the face. */
const FLAT = 1e-3;
/** How far off the face's plane, in mm, a triangle's corners may be. */
const PLANE = 1e-3;

const OPEN = -1;
const SHARED = -2;

/**
 * Half-edges of a set of triangles. Half-edge `3 * t + k` runs from corner k of triangle t to corner k + 1. `twin`
 * holds the half-edge across the edge, OPEN where there is none, SHARED where more than two triangles meet.
 */
function twins(tris: Uint32Array, corners: number): Int32Array {
  const twin = new Int32Array(tris.length).fill(OPEN);
  const first = new Map<number, number>();
  for (let h = 0; h < tris.length; h++) {
    const t = h - (h % 3);
    const a = tris[h]!;
    const b = tris[t + ((h + 1) % 3)]!;
    const key = a < b ? a * corners + b : b * corners + a;
    const other = first.get(key);
    if (other === undefined) first.set(key, h);
    else if (twin[other] === OPEN) {
      twin[other] = h;
      twin[h] = other;
    } else {
      // A third triangle on this edge: none of them has one neighbour across it.
      const was = twin[other]!;
      if (was >= 0) twin[was] = SHARED;
      twin[other] = SHARED;
      twin[h] = SHARED;
    }
  }
  return twin;
}

/** `progress` hears how far the reading has got, 0 to 1. */
export function skinOf(file: Float32Array, progress?: (done: number) => void): Skin {
  // 1. Weld corners, and leave out triangles with no area and repeats.
  const at = new Map<string, number>();
  const xyz: number[] = [];
  const corner = (i: number): number => {
    const key = `${Math.round(file[i]! / WELD)},${Math.round(file[i + 1]! / WELD)},${Math.round(file[i + 2]! / WELD)}`;
    let n = at.get(key);
    if (n === undefined) {
      n = xyz.length / 3;
      xyz.push(file[i]!, file[i + 1]!, file[i + 2]!);
      at.set(key, n);
    }
    return n;
  };
  const kept: number[] = [];
  const seen = new Set<string>();
  let flat = 0;
  let repeated = 0;
  for (let i = 0; i + 8 < file.length; i += 9) {
    if (progress && (i / 9) % 2000 === 0) progress((0.5 * i) / file.length);
    const a = corner(i);
    const b = corner(i + 3);
    const c = corner(i + 6);
    if (a === b || b === c || c === a) {
      flat++;
      continue;
    }
    const ux = xyz[b * 3]! - xyz[a * 3]!;
    const uy = xyz[b * 3 + 1]! - xyz[a * 3 + 1]!;
    const uz = xyz[b * 3 + 2]! - xyz[a * 3 + 2]!;
    const vx = xyz[c * 3]! - xyz[a * 3]!;
    const vy = xyz[c * 3 + 1]! - xyz[a * 3 + 1]!;
    const vz = xyz[c * 3 + 2]! - xyz[a * 3 + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const longest = Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz);
    if (nx * nx + ny * ny + nz * nz <= longest * longest * 1e-14) {
      flat++;
      continue;
    }
    const lo = Math.min(a, b, c);
    const hi = Math.max(a, b, c);
    const key = `${lo},${a + b + c - lo - hi},${hi}`;
    if (seen.has(key)) {
      repeated++;
      continue;
    }
    seen.add(key);
    kept.push(a, b, c);
  }
  const corners = Float64Array.from(xyz);
  const tris = Uint32Array.from(kept);
  const count = tris.length / 3;
  const nc = corners.length / 3;

  // 2. Make windings agree across each skin, by walking from triangle to triangle over the edges two of them share.
  let twin = twins(tris, nc);
  const shell = new Int32Array(count).fill(-1);
  const turn = new Uint8Array(count);
  let shells = 0;
  const queue = new Uint32Array(count);
  for (let seed = 0; seed < count; seed++) {
    if (shell[seed] !== -1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = seed;
    shell[seed] = shells;
    while (head < tail) {
      const t = queue[head++]!;
      for (let k = 0; k < 3; k++) {
        const h = t * 3 + k;
        const o = twin[h]!;
        if (o < 0) continue;
        const n = (o - (o % 3)) / 3;
        if (shell[n] !== -1) continue;
        // Neighbours that agree run their shared edge opposite ways.
        const same = tris[h] === tris[o];
        shell[n] = shells;
        turn[n] = (same ? 1 : 0) ^ turn[t]!;
        queue[tail++] = n;
      }
    }
    shells++;
  }
  const swap = (t: number) => {
    const b = tris[t * 3 + 1]!;
    tris[t * 3 + 1] = tris[t * 3 + 2]!;
    tris[t * 3 + 2] = b;
  };
  for (let t = 0; t < count; t++) if (turn[t]) swap(t);

  progress?.(0.6);

  // 3. A closed skin faces outwards when its signed volume is positive. Windings now agree, so one sum tells.
  twin = twins(tris, nc);
  const openShell = new Uint8Array(shells);
  let closed = count > 0;
  for (let h = 0; h < twin.length; h++)
    if (twin[h]! < 0) {
      closed = false;
      openShell[shell[(h - (h % 3)) / 3]!] = 1;
    }
  const six = new Float64Array(shells);
  const det = (t: number) => {
    const a = tris[t * 3]! * 3;
    const b = tris[t * 3 + 1]! * 3;
    const c = tris[t * 3 + 2]! * 3;
    return (
      corners[a]! * (corners[b + 1]! * corners[c + 2]! - corners[b + 2]! * corners[c + 1]!) -
      corners[a + 1]! * (corners[b]! * corners[c + 2]! - corners[b + 2]! * corners[c]!) +
      corners[a + 2]! * (corners[b]! * corners[c + 1]! - corners[b + 1]! * corners[c]!)
    );
  };
  for (let t = 0; t < count; t++) six[shell[t]!]! += det(t);
  const inside = new Uint8Array(shells);
  // An open skin has no outside to tell by: it keeps the way most of its triangles came.
  const walked = new Uint32Array(shells);
  const all = new Uint32Array(shells);
  for (let t = 0; t < count; t++) {
    all[shell[t]!]!++;
    if (turn[t]) walked[shell[t]!]!++;
  }
  for (let s = 0; s < shells; s++) if (openShell[s] ? walked[s]! * 2 > all[s]! : six[s]! < 0) inside[s] = 1;
  // A hollow: a closed skin that faced inwards in the file and sits within one that faced outwards. It is left facing
  // inwards, so the body's volume is less by what it holds.
  const hollow = new Uint8Array(shells);
  {
    const lo = new Float64Array(shells * 3).fill(Infinity);
    const hi = new Float64Array(shells * 3).fill(-Infinity);
    for (let t = 0; t < count; t++)
      for (let k = 0; k < 3; k++) {
        const v = tris[t * 3 + k]! * 3;
        for (let d = 0; d < 3; d++) {
          const at = shell[t]! * 3 + d;
          if (corners[v + d]! < lo[at]!) lo[at] = corners[v + d]!;
          if (corners[v + d]! > hi[at]!) hi[at] = corners[v + d]!;
        }
      }
    // As the file had it: the sum is of the windings made to agree, which the walk turned over for some skins.
    const inwards = (s: number) => !openShell[s] && six[s]! < 0 !== walked[s]! * 2 > all[s]!;
    const within = (a: number, b: number) => [0, 1, 2].every((d) => lo[a * 3 + d]! >= lo[b * 3 + d]! && hi[a * 3 + d]! <= hi[b * 3 + d]!);
    // Boxes only say it may be: a corner of the one must be inside the other, told by how often a ray from it crosses
    // that skin. The ray leans a little on every axis so it does not run along an edge or through a corner.
    const enclosed = (a: number, b: number) => {
      let from = -1;
      for (let t = 0; t < count && from < 0; t++) if (shell[t] === a) from = tris[t * 3]! * 3;
      const [px, py, pz] = [corners[from]!, corners[from + 1]!, corners[from + 2]!];
      const [dx, dy, dz] = [1, 0.3718281828, 0.2141592653];
      let crossings = 0;
      for (let t = 0; t < count; t++) {
        if (shell[t] !== b) continue;
        const [i, j, k] = [tris[t * 3]! * 3, tris[t * 3 + 1]! * 3, tris[t * 3 + 2]! * 3];
        // Möller and Trumbore: where the ray meets the triangle's plane, and whether that is within the triangle.
        const [e1x, e1y, e1z] = [corners[j]! - corners[i]!, corners[j + 1]! - corners[i + 1]!, corners[j + 2]! - corners[i + 2]!];
        const [e2x, e2y, e2z] = [corners[k]! - corners[i]!, corners[k + 1]! - corners[i + 1]!, corners[k + 2]! - corners[i + 2]!];
        const [hx, hy, hz] = [dy * e2z - dz * e2y, dz * e2x - dx * e2z, dx * e2y - dy * e2x];
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-18) continue;
        const [sx, sy, sz] = [px - corners[i]!, py - corners[i + 1]!, pz - corners[i + 2]!];
        const u = (sx * hx + sy * hy + sz * hz) / det;
        if (u < 0 || u > 1) continue;
        const [qx, qy, qz] = [sy * e1z - sz * e1y, sz * e1x - sx * e1z, sx * e1y - sy * e1x];
        const v = (dx * qx + dy * qy + dz * qz) / det;
        if (v < 0 || u + v > 1) continue;
        if ((e2x * qx + e2y * qy + e2z * qz) / det > 0) crossings++;
      }
      return crossings % 2 === 1;
    };
    for (let s = 0; s < shells; s++) {
      if (!inwards(s)) continue;
      for (let o = 0; o < shells; o++)
        if (o !== s && !openShell[o] && !inwards(o) && within(s, o) && enclosed(s, o)) {
          hollow[s] = 1;
          // Facing inwards is a sum below zero: turn it over only if it is not so already.
          inside[s] = six[s]! > 0 ? 1 : 0;
          break;
        }
    }
  }
  const hollows = hollow.reduce((n, h) => n + h, 0);
  // What was put right: a skin with most of its triangles turned was inside out, and the rest of it were the odd ones.
  const size = new Uint32Array(shells);
  const changed = new Uint32Array(shells);
  for (let t = 0; t < count; t++) {
    size[shell[t]!]!++;
    if (turn[t]! ^ inside[shell[t]!]!) changed[shell[t]!]!++;
  }
  let flipped = 0;
  let insideOut = 0;
  for (let s = 0; s < shells; s++) {
    if (changed[s]! * 2 > size[s]!) {
      insideOut += size[s]!;
      flipped += size[s]! - changed[s]!;
    } else flipped += changed[s]!;
  }
  let any = false;
  for (let t = 0; t < count; t++)
    if (inside[shell[t]!]) {
      swap(t);
      any = true;
    }
  if (any) twin = twins(tris, nc);

  // 4. Triangle normals and areas.
  const normal = new Float64Array(count * 3);
  let area = 0;
  for (let t = 0; t < count; t++) {
    const a = tris[t * 3]! * 3;
    const b = tris[t * 3 + 1]! * 3;
    const c = tris[t * 3 + 2]! * 3;
    const ux = corners[b]! - corners[a]!;
    const uy = corners[b + 1]! - corners[a + 1]!;
    const uz = corners[b + 2]! - corners[a + 2]!;
    const vx = corners[c]! - corners[a]!;
    const vy = corners[c + 1]! - corners[a + 1]!;
    const vz = corners[c + 2]! - corners[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    normal[t * 3] = nx / len;
    normal[t * 3 + 1] = ny / len;
    normal[t * 3 + 2] = nz / len;
    area += len / 2;
  }

  progress?.(0.7);

  // 5. Faces: a flat run grows from its first triangle over shared edges, to triangles that face the same way and lie
  // in its plane. Measured against the first triangle, not the neighbour, so a gentle curve can't creep into a face.
  const face = new Uint32Array(count).fill(0xffffffff);
  const firstOf: number[] = [];
  const cosFlat = Math.cos(FLAT);
  // Skin by skin, so each skin's faces sit together: the body built from this has a shell for each.
  const bySkin = new Uint32Array(count);
  {
    const start = new Uint32Array(shells + 1);
    for (let t = 0; t < count; t++) start[shell[t]! + 1]!++;
    for (let s = 0; s < shells; s++) start[s + 1]! += start[s]!;
    for (let t = 0; t < count; t++) bySkin[start[shell[t]!]!++] = t;
  }
  for (let n = 0; n < count; n++) {
    const seed = bySkin[n]!;
    if (face[seed] !== 0xffffffff) continue;
    const f = firstOf.length;
    firstOf.push(seed);
    const nx = normal[seed * 3]!;
    const ny = normal[seed * 3 + 1]!;
    const nz = normal[seed * 3 + 2]!;
    const p = tris[seed * 3]! * 3;
    const d = nx * corners[p]! + ny * corners[p + 1]! + nz * corners[p + 2]!;
    let head = 0;
    let tail = 0;
    queue[tail++] = seed;
    face[seed] = f;
    while (head < tail) {
      const t = queue[head++]!;
      for (let k = 0; k < 3; k++) {
        const o = twin[t * 3 + k]!;
        if (o < 0) continue;
        const n = (o - (o % 3)) / 3;
        if (face[n] !== 0xffffffff) continue;
        if (nx * normal[n * 3]! + ny * normal[n * 3 + 1]! + nz * normal[n * 3 + 2]! < cosFlat) continue;
        // The corner of the neighbour that is not on the shared edge.
        const far = tris[n * 3 + (((o % 3) + 2) % 3)]! * 3;
        if (Math.abs(nx * corners[far]! + ny * corners[far + 1]! + nz * corners[far + 2]! - d) > PLANE) continue;
        face[n] = f;
        queue[tail++] = n;
      }
    }
  }
  const faces = firstOf.length;

  // 6. The drawn mesh: each face owns its corners, and its triangles sit together.
  const faceTris = new Uint32Array(faces + 1);
  for (let t = 0; t < count; t++) faceTris[face[t]! + 1]!++;
  for (let f = 0; f < faces; f++) faceTris[f + 1]! += faceTris[f]!;
  const slot = faceTris.slice(0, faces);
  const order = new Uint32Array(count);
  for (let t = 0; t < count; t++) order[slot[face[t]!]!++] = t;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices = new Uint32Array(count * 3);
  const faceVerts = new Uint32Array(faces + 1);
  const local = new Int32Array(nc).fill(-1);
  const stamp = new Int32Array(nc).fill(-1);
  for (let f = 0; f < faces; f++) {
    const seed = firstOf[f]!;
    for (let i = faceTris[f]!; i < faceTris[f + 1]!; i++) {
      const t = order[i]!;
      for (let k = 0; k < 3; k++) {
        const c = tris[t * 3 + k]!;
        if (stamp[c] !== f) {
          stamp[c] = f;
          local[c] = positions.length / 3;
          positions.push(corners[c * 3]!, corners[c * 3 + 1]!, corners[c * 3 + 2]!);
          normals.push(normal[seed * 3]!, normal[seed * 3 + 1]!, normal[seed * 3 + 2]!);
        }
        indices[i * 3 + k] = local[c]!;
      }
    }
    faceVerts[f + 1] = positions.length / 3;
  }

  progress?.(0.8);

  // 7. Edges and corners, by walking each face's rims. A rim half-edge has no triangle of the same face across it.
  // A run of rim half-edges in one straight line, with the same face across them, is one edge.
  const across = (h: number): number => {
    const o = twin[h]!;
    return o < 0 ? o : face[(o - (o % 3)) / 3]!;
  };
  const from = (h: number) => tris[h]!;
  const to = (h: number) => tris[h - (h % 3) + ((h + 1) % 3)]!;
  const straight = (h1: number, h2: number): boolean => {
    const a = from(h1) * 3;
    const b = to(h1) * 3;
    const c = to(h2) * 3;
    const ux = corners[b]! - corners[a]!;
    const uy = corners[b + 1]! - corners[a + 1]!;
    const uz = corners[b + 2]! - corners[a + 2]!;
    const vx = corners[c]! - corners[b]!;
    const vy = corners[c + 1]! - corners[b + 1]!;
    const vz = corners[c + 2]! - corners[b + 2]!;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const dot = ux * vx + uy * vy + uz * vz;
    return dot > 0 && cx * cx + cy * cy + cz * cz <= 1e-12 * (ux * ux + uy * uy + uz * uz) * (vx * vx + vy * vy + vz * vz);
  };
  const edgeOf = new Map<number, number>();
  const edgeKey = (h: number) => {
    const a = from(h);
    const b = to(h);
    return a < b ? a * nc + b : b * nc + a;
  };
  const edgePositions: number[] = [];
  const edgeSegs: number[] = [0];
  const vertexOf = new Map<number, number>();
  const vertices: number[] = [];
  const faceEdgeList: number[] = [];
  const faceEdgeStart = new Uint32Array(faces + 1);
  const used = new Uint8Array(tris.length);
  const edgeEnds: number[] = [];
  const rims: number[][][] = [];
  const vertexAt = (c: number) => {
    if (vertexOf.has(c)) return;
    vertexOf.set(c, vertices.length / 3);
    vertices.push(corners[c * 3]!, corners[c * 3 + 1]!, corners[c * 3 + 2]!);
  };
  for (let f = 0; f < faces; f++) {
    // This face's rim half-edges, by the corner they leave from.
    const leaving = new Map<number, number[]>();
    const rim: number[] = [];
    for (let i = faceTris[f]!; i < faceTris[f + 1]!; i++) {
      const t = order[i]!;
      for (let k = 0; k < 3; k++) {
        const h = t * 3 + k;
        if (across(h) === f) continue;
        rim.push(h);
        const list = leaving.get(from(h));
        if (list) list.push(h);
        else leaving.set(from(h), [h]);
      }
    }
    // The loops of the rim, each in the order it runs.
    const loops: number[][] = [];
    for (const start of rim) {
      if (used[start]) continue;
      const loop: number[] = [];
      let h = start;
      while (!used[h]) {
        used[h] = 1;
        loop.push(h);
        const next = leaving.get(to(h))?.find((x) => !used[x]);
        if (next === undefined) break;
        h = next;
      }
      loops.push(loop);
    }
    // The outside loop first, then the holes: the one that goes round the most area, seen from outside the body.
    if (loops.length > 1) {
      const seed = firstOf[f]! * 3;
      const round = (loop: number[]) => {
        let sum = 0;
        for (const h of loop) {
          const a = from(h) * 3;
          const b = to(h) * 3;
          sum +=
            normal[seed]! * (corners[a + 1]! * corners[b + 2]! - corners[a + 2]! * corners[b + 1]!) +
            normal[seed + 1]! * (corners[a + 2]! * corners[b]! - corners[a]! * corners[b + 2]!) +
            normal[seed + 2]! * (corners[a]! * corners[b + 1]! - corners[a + 1]! * corners[b]!);
        }
        return sum;
      };
      const areas = loops.map(round);
      const outer = areas.indexOf(Math.max(...areas));
      if (outer > 0) loops.unshift(...loops.splice(outer, 1));
    }
    const faceRims: number[][] = [];
    for (const loop of loops) {
      const out: number[] = [];
      // Start the loop where an edge starts, so both faces along an edge cut it into the same runs.
      const breaks = (i: number) => {
        const a = loop[(i + loop.length - 1) % loop.length]!;
        const b = loop[i]!;
        return to(a) !== from(b) || across(a) !== across(b) || !straight(a, b);
      };
      let first = 0;
      while (first < loop.length && !breaks(first)) first++;
      if (first === loop.length) first = 0;
      for (let i = 0; i < loop.length;) {
        let j = i + 1;
        while (j < loop.length && !breaks((first + j) % loop.length)) j++;
        const run = [];
        for (let k = i; k < j; k++) run.push(loop[(first + k) % loop.length]!);
        const start = from(run[0]!);
        const end = to(run[run.length - 1]!);
        let e = edgeOf.get(edgeKey(run[0]!));
        if (e === undefined) {
          e = edgeSegs.length - 1;
          for (const s of run) {
            edgeOf.set(edgeKey(s), e);
            const a = from(s) * 3;
            const b = to(s) * 3;
            edgePositions.push(corners[a]!, corners[a + 1]!, corners[a + 2]!, corners[b]!, corners[b + 1]!, corners[b + 2]!);
          }
          edgeSegs.push(edgePositions.length / 6);
          edgeEnds.push(start, end);
          vertexAt(start);
          vertexAt(end);
        }
        faceEdgeList.push(e);
        // Minus one less than the edge's number when this face runs it backwards.
        out.push(edgeEnds[e * 2] === start && edgeEnds[e * 2 + 1] === end ? e : -e - 1);
        i = j;
      }
      faceRims.push(out);
    }
    rims.push(faceRims);
    faceEdgeStart[f + 1] = faceEdgeList.length;
  }

  progress?.(0.95);

  // 8. Volume, centre and inertia from the tetrahedra each triangle makes with the origin. Only a closed skin has them.
  const bbox: SkinMeasure["bbox"] = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let t = 0; t < tris.length; t++) {
    const c = tris[t]! * 3;
    for (let k = 0; k < 3; k++) {
      const v = corners[c + k]!;
      if (v < bbox.min[k]!) bbox.min[k] = v;
      if (v > bbox.max[k]!) bbox.max[k] = v;
    }
  }
  if (!count) {
    bbox.min = [0, 0, 0];
    bbox.max = [0, 0, 0];
  }
  let volume = 0;
  const centroid: [number, number, number] = [0, 0, 0];
  const inertia: SkinMeasure["inertia"] = [0, 0, 0, 0, 0, 0];
  // One skin, or one skin with hollows in it.
  const solid = closed && shells - hollows === 1;
  if (closed) {
    // Second moments ∫ x_i x_j dV, as xx, yy, zz, xy, xz, yz.
    const m = [0, 0, 0, 0, 0, 0];
    const pairs = [
      [0, 0],
      [1, 1],
      [2, 2],
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const;
    for (let t = 0; t < count; t++) {
      const d = det(t);
      const a = tris[t * 3]! * 3;
      const b = tris[t * 3 + 1]! * 3;
      const c = tris[t * 3 + 2]! * 3;
      volume += d / 6;
      for (let k = 0; k < 3; k++) centroid[k]! += (d / 24) * (corners[a + k]! + corners[b + k]! + corners[c + k]!);
      pairs.forEach(([i, j], n) => {
        const s = corners[a + i]! * corners[a + j]! + corners[b + i]! * corners[b + j]! + corners[c + i]! * corners[c + j]!;
        const si = corners[a + i]! + corners[b + i]! + corners[c + i]!;
        const sj = corners[a + j]! + corners[b + j]! + corners[c + j]!;
        m[n]! += (d / 120) * (s + si * sj);
      });
    }
    if (Math.abs(volume) > 1e-12) {
      for (let k = 0; k < 3; k++) centroid[k]! /= volume;
      // About the centre: C_ij = ∫ x_i x_j − V c_i c_j. The tensor is I_xx = C_yy + C_zz, I_xy = −C_xy.
      const c = pairs.map(([i, j], n) => m[n]! - volume * centroid[i]! * centroid[j]!);
      inertia[0] = c[1]! + c[2]!;
      inertia[1] = c[0]! + c[2]!;
      inertia[2] = c[0]! + c[1]!;
      inertia[3] = -c[3]!;
      inertia[4] = -c[4]!;
      inertia[5] = -c[5]!;
    }
  }
  if (!closed || Math.abs(volume) <= 1e-12) for (let k = 0; k < 3; k++) centroid[k] = count ? (bbox.min[k]! + bbox.max[k]!) / 2 : 0;

  const mesh: BodyMesh = {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices,
    faceTris,
    faceVerts,
    edgePositions: Float32Array.from(edgePositions),
    edgeSegs: Uint32Array.from(edgeSegs),
    vertices: Float32Array.from(vertices),
    faceEdgeList: Uint32Array.from(faceEdgeList),
    faceEdgeStart,
    ...(solid ? {} : { open: true as const }),
  };
  return {
    mesh,
    measure: {
      volume: closed ? volume : 0,
      area,
      centroid,
      inertia,
      bbox,
      solids: solid ? 1 : 0,
      faces,
      edges: edgeSegs.length - 1,
      vertices: vertices.length / 3,
    },
    closed,
    shells,
    tidied: { flipped, insideOut, flat, repeated },
    hollow,
    corners,
    tris,
    face,
    faceShell: Uint32Array.from(firstOf.map((t) => shell[t]!)),
    normals: Float64Array.from(firstOf.flatMap((t) => [normal[t * 3]!, normal[t * 3 + 1]!, normal[t * 3 + 2]!])),
    rims,
    edgeEnds: Uint32Array.from(edgeEnds),
    vertexCorners: Uint32Array.from(vertexOf.keys()),
  };
}
