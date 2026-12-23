import type { Decoded, Feature } from "./cadir";

/**
 * Fusion keeps each component's sketches and steps in that component's own coordinates, and places the component
 * with an occurrence (#1051). Before anything else reads the design, this moves every sketch plane and every point or
 * direction a step names (fillet edges, pattern axes) into the design's coordinates, so a component's sketch sits
 * where its body does.
 */

type M = number[][];
const IDENTITY: M = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
];

const mul = (a: M, b: M): M =>
  [0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => a[r]![0]! * b[0]![c]! + a[r]![1]! * b[1]![c]! + a[r]![2]! * b[2]![c]! + (c === 3 ? a[r]![3]! : 0)));

export interface Placed {
  decoded: Decoded;
  /** Components placed more than once: their steps can't be rebuilt once for each copy yet. */
  repeated: Set<string>;
  /** Each component's own prefix for its body ids ("f3d:brep/….smbh/brep:entity#"). */
  bodyPrefix: Map<string, string>;
}

export function placeComponents(d: Decoded): Placed {
  const products = d.products ?? [];
  const occurrences = d.occurrences ?? [];
  const parentOf = new Map<string, string>();
  for (const p of products) for (const o of p.occurrences ?? []) parentOf.set(o, p.id);
  const byProto = new Map<string, typeof occurrences>();
  for (const o of occurrences) byProto.set(o.prototype, [...(byProto.get(o.prototype) ?? []), o]);
  const repeated = new Set([...byProto].filter(([, os]) => os.length > 1).map(([id]) => id));

  // Where a component sits in the design: its occurrence's move, after its parent's.
  const world = new Map<string, M>();
  const place = (component: string, seen = new Set<string>()): M => {
    const known = world.get(component);
    if (known) return known;
    const o = byProto.get(component)?.[0];
    let m = IDENTITY;
    if (o && !seen.has(component)) {
      seen.add(component);
      const parent = parentOf.get(o.id);
      m = mul(parent ? place(parent, seen) : IDENTITY, o.transform.length === 3 ? o.transform : IDENTITY);
    }
    world.set(component, m);
    return m;
  };

  const bodyPrefix = new Map<string, string>();
  for (const p of products) {
    const b = p.bodies?.[0];
    if (b) bodyPrefix.set(p.id, b.slice(0, b.lastIndexOf("#") + 1));
  }

  const moved = (m: M) => m.some((row, r) => row.some((v, c) => Math.abs(v - IDENTITY[r]![c]!) > 1e-12));
  const owner = new Map((d.design.features ?? []).map((f) => [f.id, f]));
  const sketches = (d.design.sketches ?? []).map((s) => {
    const c = owner.get(s.owner)?.component;
    const m = c ? place(c) : IDENTITY;
    const r = s.plane.resolved;
    if (!r || !moved(m)) return s;
    return {
      ...s,
      plane: { ...s.plane, resolved: { origin: point(m, r.origin), x_axis: vector(m, r.x_axis), y_axis: vector(m, r.y_axis), z_axis: vector(m, r.z_axis) } },
    };
  });
  const features = (d.design.features ?? []).map((f): Feature => {
    const m = f.component ? place(f.component) : IDENTITY;
    return moved(m) ? { ...f, definition: walk(f.definition, m) as Feature["definition"] } : f;
  });
  return { decoded: { ...d, design: { ...d.design, sketches, features } }, repeated, bodyPrefix };
}

type P3 = { x: number; y: number; z: number };
const isP3 = (v: unknown): v is P3 =>
  !!v && typeof v === "object" && typeof (v as P3).x === "number" && typeof (v as P3).y === "number" && typeof (v as P3).z === "number";
const point = (m: M, p: P3): P3 => ({
  x: m[0]![0]! * p.x + m[0]![1]! * p.y + m[0]![2]! * p.z + m[0]![3]!,
  y: m[1]![0]! * p.x + m[1]![1]! * p.y + m[1]![2]! * p.z + m[1]![3]!,
  z: m[2]![0]! * p.x + m[2]![1]! * p.y + m[2]![2]! * p.z + m[2]![3]!,
});
const vector = (m: M, p: P3): P3 => ({
  x: m[0]![0]! * p.x + m[0]![1]! * p.y + m[0]![2]! * p.z,
  y: m[1]![0]! * p.x + m[1]![1]! * p.y + m[1]![2]! * p.z,
  z: m[2]![0]! * p.x + m[2]![1]! * p.y + m[2]![2]! * p.z,
});

/** Points (point, endpoints, origin) and directions (direction, and a lone resolved one) a step names, moved by `m`. */
function walk(v: unknown, m: M, key = ""): unknown {
  if (Array.isArray(v)) return v.map((x) => walk(x, m, key));
  if (isP3(v)) {
    if (key === "point" || key === "endpoints" || key === "origin") return point(m, v);
    if (key === "direction" || key === "resolved") return vector(m, v);
    return v;
  }
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, m, k)]));
  return v;
}
