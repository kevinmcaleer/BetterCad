import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "../occt/oc";
import { boolean, boundingBox, box, cylinder, elements, measure, place, sphere, valid } from "../occt/shapes";
import { skinShape } from "../occt/skinshape";
import { triangles } from "../occt/export";
import { meshSolid } from "../occt/imports";
import { skinOf } from "./skin";

/** A 10 mm cube as loose triangles, wound outwards. */
function cube(): number[] {
  const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
}
const turned = (t: number[], i: number) => {
  const out = [...t];
  for (let k = 0; k < 3; k++) [out[i * 9 + 3 + k], out[i * 9 + 6 + k]] = [out[i * 9 + 6 + k]!, out[i * 9 + 3 + k]!];
  return out;
};

describe("skinOf: a mesh body from triangles alone (#854)", () => {
  it("reads a cube as six faces, twelve edges and eight corners, 1,000 mm³", () => {
    const s = skinOf(Float32Array.from(cube()));
    expect(s.closed).toBe(true);
    expect(s.shells).toBe(1);
    expect(s.measure).toMatchObject({ solids: 1, faces: 6, edges: 12, vertices: 8 });
    expect(s.measure.volume).toBeCloseTo(1000, 6);
    expect(s.measure.area).toBeCloseTo(600, 6);
    expect(s.measure.centroid.map((v) => +v.toFixed(6))).toEqual([5, 5, 5]);
    // A cube's inertia about its centre at unit density: m a² / 6 = 1000 × 100 / 6 on each axis, no products.
    expect(s.measure.inertia.map((v) => +v.toFixed(3))).toEqual([16666.667, 16666.667, 16666.667, 0, 0, 0]);
    expect(s.measure.bbox).toEqual({ min: [0, 0, 0], max: [10, 10, 10] });
    expect(s.mesh.open).toBeUndefined();
    expect(s.mesh.indices.length).toBe(36);
    // Each face owns four corners and two triangles, and has four edges round it.
    expect([...s.mesh.faceVerts]).toEqual([0, 4, 8, 12, 16, 20, 24]);
    expect([...s.mesh.faceTris]).toEqual([0, 2, 4, 6, 8, 10, 12]);
    expect([...s.mesh.faceEdgeStart!]).toEqual([0, 4, 8, 12, 16, 20, 24]);
    expect(new Set(s.mesh.faceEdgeList).size).toBe(12);
    expect(s.tidied).toEqual({ flipped: 0, insideOut: 0, flat: 0, repeated: 0 });
  });

  it("turns a flipped triangle back, and a skin that came inside out", () => {
    const one = skinOf(Float32Array.from(turned(cube(), 3)));
    expect(one.tidied).toMatchObject({ flipped: 1, insideOut: 0 });
    expect(one.measure.volume).toBeCloseTo(1000, 6);
    let all = cube();
    for (let i = 0; i < 12; i++) all = turned(all, i);
    const out = skinOf(Float32Array.from(all));
    expect(out.tidied).toMatchObject({ flipped: 0, insideOut: 12 });
    expect(out.measure.volume).toBeCloseTo(1000, 6);
  });

  it("leaves out triangles with no area and repeats", () => {
    const t = [...cube(), ...cube().slice(0, 9), 0, 0, 0, 5, 5, 5, 10, 10, 10];
    const s = skinOf(Float32Array.from(t));
    expect(s.tidied).toMatchObject({ flat: 1, repeated: 1 });
    expect(s.measure).toMatchObject({ solids: 1, faces: 6 });
  });

  it("reads a cube with its lid off as open, with the rim as edges", () => {
    // The lid is the two triangles whose corners are all at z = 10.
    const c = cube();
    const kept: number[] = [];
    for (let i = 0; i < c.length; i += 9) if (![2, 5, 8].every((k) => c[i + k] === 10)) kept.push(...c.slice(i, i + 9));
    const s = skinOf(Float32Array.from(kept));
    expect(s.closed).toBe(false);
    expect(s.mesh.open).toBe(true);
    expect(s.measure).toMatchObject({ solids: 0, faces: 5, edges: 12, vertices: 8, volume: 0 });
    expect(s.measure.area).toBeCloseTo(500, 6);
  });

  it("counts two cubes apart as two skins, which is not one solid", () => {
    const far = cube().map((v, i) => (i % 3 === 0 ? v + 30 : v));
    const s = skinOf(Float32Array.from([...cube(), ...far]));
    expect(s.shells).toBe(2);
    expect(s.closed).toBe(true);
    expect(s.measure.solids).toBe(0);
    expect(s.measure.volume).toBeCloseTo(2000, 6);
  });
});

describe("skinOf against the sewn body", () => {
  let oc: OC;
  beforeAll(async () => {
    oc = await loadOCCT();
  }, 60_000);

  it("agrees with OpenCascade on a part with flat and round faces", () => {
    const post = place(oc, cylinder(oc, { x: 8, y: 8, z: 10 }), { position: { x: 0, y: 0, z: 20 } });
    const part = boolean(oc, "join", box(oc, { x: 20, y: 20, z: 20 }), [post]);
    const t = triangles(oc, part, 0.05).map((v) => Math.round(v * 1e4) / 1e4);
    const sewn = measure(oc, meshSolid(oc, t).shape);
    const s = skinOf(t);
    expect(s.measure.solids).toBe(1);
    expect(s.measure.faces).toBe(sewn.faces);
    expect(s.measure.edges).toBe(sewn.edges);
    expect(s.measure.vertices).toBe(sewn.vertices);
    expect(s.measure.volume).toBeCloseTo(sewn.volume, 3);
    expect(s.measure.area).toBeCloseTo(sewn.area, 3);
    for (let k = 0; k < 3; k++) expect(s.measure.centroid[k]).toBeCloseTo(sewn.centroid[k]!, 4);
    for (let k = 0; k < 6; k++) expect(s.measure.inertia[k]! / 1e5).toBeCloseTo(sewn.inertia[k]! / 1e5, 3);
  }, 120_000);

  it("reads 100,000 triangles in a couple of seconds", () => {
    const t = triangles(oc, sphere(oc, { x: 40, y: 40, z: 40 }), 0.0008);
    expect(t.length / 9).toBeGreaterThan(90_000);
    const t0 = performance.now();
    const s = skinOf(t);
    const ms = performance.now() - t0;
    expect(s.measure.solids).toBe(1);
    expect(s.measure.volume).toBeGreaterThan(33_400);
    expect(ms).toBeLessThan(5000);
    console.log(`SKIN ${t.length / 9} triangles in ${Math.round(ms)} ms, ${s.measure.faces} faces`);
  }, 300_000);
});

describe("skinShape: the OpenCascade body of a skin", () => {
  let oc: OC;
  beforeAll(async () => {
    oc = await loadOCCT();
  }, 60_000);
  const part = () => {
    // A box with a post on top and a hole through it: flat faces with holes in them, and round ones.
    const post = place(oc, cylinder(oc, { x: 8, y: 8, z: 10 }), { position: { x: 4, y: 0, z: 20 } });
    const drill = place(oc, cylinder(oc, { x: 4, y: 4, z: 40 }), { position: { x: -5, y: 3, z: -5 } });
    const made = boolean(oc, "cut", boolean(oc, "join", box(oc, { x: 20, y: 20, z: 20 }), [post]), [drill]);
    return triangles(oc, made, 0.05).map((v) => Math.round(v * 1e4) / 1e4);
  };

  it("is a valid solid with the skin's volume, and the same numbers of faces, edges and corners", () => {
    const s = skinOf(part());
    const { shape, open } = skinShape(oc, s);
    expect(open).toBe(false);
    expect(valid(oc, shape)).toBe(true);
    const m = measure(oc, shape);
    expect(m).toMatchObject({ solids: 1, faces: s.measure.faces, edges: s.measure.edges, vertices: s.measure.vertices });
    expect(m.volume).toBeCloseTo(s.measure.volume, 3);
    expect(m.area).toBeCloseTo(s.measure.area, 3);
  }, 120_000);

  it("numbers faces, edges and corners as the skin does", () => {
    const s = skinOf(part());
    const { shape } = skinShape(oc, s);
    const faces = elements(oc, shape, "face");
    const m = s.mesh;
    for (let f = 0; f < faces.length; f++) {
      // The face's box is the box of the skin face's corners.
      const q = boundingBox(oc, faces[f]!);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let v = m.faceVerts[f]!; v < m.faceVerts[f + 1]!; v++)
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, m.positions[v * 3 + k]!);
          max[k] = Math.max(max[k]!, m.positions[v * 3 + k]!);
        }
      for (let k = 0; k < 3; k++) {
        expect(q.min[k]).toBeCloseTo(min[k]!, 3);
        expect(q.max[k]).toBeCloseTo(max[k]!, 3);
      }
    }
    const edges = elements(oc, shape, "edge");
    expect(edges.length).toBe(m.edgeSegs.length - 1);
    for (let e = 0; e < edges.length; e++) {
      const q = boundingBox(oc, edges[e]!);
      const a = m.edgeSegs[e]! * 6;
      const b = m.edgeSegs[e + 1]! * 6 - 3;
      for (let k = 0; k < 3; k++) {
        expect(q.min[k]).toBeCloseTo(Math.min(m.edgePositions[a + k]!, m.edgePositions[b + k]!), 3);
        expect(q.max[k]).toBeCloseTo(Math.max(m.edgePositions[a + k]!, m.edgePositions[b + k]!), 3);
      }
    }
    const corners = elements(oc, shape, "vertex");
    expect(corners.length).toBe(m.vertices.length / 3);
    for (let v = 0; v < corners.length; v++) {
      const q = boundingBox(oc, corners[v]!);
      for (let k = 0; k < 3; k++) expect((q.min[k]! + q.max[k]!) / 2).toBeCloseTo(m.vertices[v * 3 + k]!, 3);
    }
  }, 120_000);

  it("makes an open skin a shell, and refuses a mesh too big for the engine", () => {
    const c = cube();
    const kept: number[] = [];
    for (let i = 0; i < c.length; i += 9) if (![2, 5, 8].every((k) => c[i + k] === 10)) kept.push(...c.slice(i, i + 9));
    const lidless = skinShape(oc, skinOf(Float32Array.from(kept)));
    expect(lidless.open).toBe(true);
    expect(elements(oc, lidless.shape, "face").length).toBe(5);
    const big = skinOf(triangles(oc, sphere(oc, { x: 40, y: 40, z: 40 }), 0.003));
    expect(() => skinShape(oc, big)).toThrow(/too many for this tool\. Reduce it first/);
  }, 300_000);
});

describe("a hollow inside a mesh (#866)", () => {
  let oc: OC;
  beforeAll(async () => {
    oc = await loadOCCT();
  }, 60_000);
  /** A cube of side `size` with its low corner at `at`, facing inwards when `inwards`. */
  const box = (size: number, at: number, inwards = false) => {
    const t = cube().map((v) => (v / 10) * size + at);
    if (!inwards) return t;
    for (let i = 0; i < t.length; i += 9) for (let k = 0; k < 3; k++) [t[i + 3 + k], t[i + 6 + k]] = [t[i + 6 + k]!, t[i + 3 + k]!];
    return t;
  };
  it("counts a skin that faces inwards within another as empty, and the body as one solid", () => {
    const s = skinOf(Float32Array.from([...box(10, 0), ...box(4, 3, true)]));
    expect(s).toMatchObject({ closed: true, shells: 2 });
    expect([...s.hollow]).toEqual([0, 1]);
    expect(s.measure.solids).toBe(1);
    expect(s.measure.volume).toBeCloseTo(1000 - 64, 6);
    expect(s.mesh.open).toBeUndefined();
    expect(s.tidied).toMatchObject({ flipped: 0, insideOut: 0 });
  });
  it("still turns a lone inside-out skin the right way, and leaves a piece that faces outwards inside another as a piece", () => {
    expect(skinOf(Float32Array.from(box(10, 0, true))).measure.volume).toBeCloseTo(1000, 6);
    const two = skinOf(Float32Array.from([...box(10, 0), ...box(4, 3)]));
    expect([...two.hollow]).toEqual([0, 0]);
    expect(two.measure.solids).toBe(0);
  });
  it("does not take an inside-out piece in the crook of an L for a hollow, though its box is within the L's", () => {
    // An L 10 mm high as one closed skin: a 20 mm square less the quarter from (10, 10) out.
    const quad = (p: number[][]) => [p[0]!, p[1]!, p[2]!, p[0]!, p[2]!, p[3]!].flat();
    const prism = (outline: [number, number][], h: number) => {
      const out: number[] = [];
      const n = outline.length;
      for (let i = 0; i < n; i++) {
        const [a, b] = [outline[i]!, outline[(i + 1) % n]!];
        out.push(
          ...quad([
            [a[0], a[1], 0],
            [b[0], b[1], 0],
            [b[0], b[1], h],
            [a[0], a[1], h],
          ]),
        );
      }
      // The L's two caps as fans from its inner corner, which sees every edge.
      const hub = outline[3]!;
      for (let i = 0; i < n; i++) {
        const [a, b] = [outline[i]!, outline[(i + 1) % n]!];
        if (a === hub || b === hub) continue;
        out.push(hub[0], hub[1], h, a[0], a[1], h, b[0], b[1], h);
        out.push(hub[0], hub[1], 0, b[0], b[1], 0, a[0], a[1], 0);
      }
      return out;
    };
    const ell = prism(
      [
        [0, 0],
        [20, 0],
        [20, 10],
        [10, 10],
        [10, 20],
        [0, 20],
      ],
      10,
    );
    const l = skinOf(Float32Array.from(ell));
    expect(l).toMatchObject({ closed: true, shells: 1 });
    expect(l.measure.volume).toBeCloseTo(3000, 6);
    // A 4 mm cube in the crook, at (13..17, 13..17, 3..7), saved inside out.
    const stray = cube().map((v, i) => (v / 10) * 4 + (i % 3 === 2 ? 3 : 13));
    for (let i = 0; i < stray.length; i += 9) for (let k = 0; k < 3; k++) [stray[i + 3 + k], stray[i + 6 + k]] = [stray[i + 6 + k]!, stray[i + 3 + k]!];
    const s = skinOf(Float32Array.from([...ell, ...stray]));
    expect([...s.hollow]).toEqual([0, 0]);
    expect(s.tidied.insideOut).toBe(12);
  });
  it("builds a solid with the hollow in it for the tools that need one", () => {
    const made = skinShape(oc, skinOf(Float32Array.from([...box(10, 0), ...box(4, 3, true)])));
    expect(made.open).toBe(false);
    expect(valid(oc, made.shape)).toBe(true);
    expect(measure(oc, made.shape).volume).toBeCloseTo(936, 3);
  });
});
