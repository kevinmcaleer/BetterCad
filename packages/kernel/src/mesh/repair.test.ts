import { beforeAll, describe, expect, it } from "vitest";
import { loadMeshCombine, type MeshCombine } from "./combine";
import { closeMeshHoles, eraseMeshFaces, meshFaults, removeMeshLoose, uniteMesh } from "./repair";
import { skinOf } from "./skin";

/** A box as loose triangles, wound outwards, with its corner at `at`. */
function box(size: [number, number, number], at: [number, number, number] = [0, 0, 0]): number[] {
  const c = (i: number) => [at[0] + (i & 1 ? size[0] : 0), at[1] + (i & 2 ? size[1] : 0), at[2] + (i & 4 ? size[2] : 0)];
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
}
/** A ball of `bands` rings of triangles, with the cap above ring `open` left off when given. */
function ball(r: number, bands: number, slices: number, open = 0): number[] {
  const p = (i: number, j: number) => {
    const a = (Math.PI * i) / bands;
    const b = (2 * Math.PI * (j % slices)) / slices;
    return [r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a)];
  };
  const out: number[] = [];
  for (let i = open; i < bands; i++)
    for (let j = 0; j < slices; j++) {
      if (i > 0) out.push(...p(i, j), ...p(i + 1, j + 1), ...p(i, j + 1));
      if (i < bands - 1) out.push(...p(i, j), ...p(i + 1, j), ...p(i + 1, j + 1));
    }
  return out;
}
const f = (t: number[]) => Float32Array.from(t);

describe("Close holes on triangles (#864, #854)", () => {
  it("fills a missing side flat and makes the box a solid again", () => {
    const made = closeMeshHoles(f(box([10, 20, 30]).slice(18)));
    expect(made).toMatchObject({ filled: 1, left: 0 });
    const s = skinOf(made.triangles);
    expect(s.closed).toBe(true);
    expect(s.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(s.measure.volume).toBeCloseTo(6000, 4);
    expect(s.tidied).toMatchObject({ flipped: 0, insideOut: 0 });
  });

  it("fills a flat hole that is not convex, with corners along its sides, without spilling over", () => {
    // An L-shaped prism with its top left off; the top's rim has points part-way along two sides.
    const L: [number, number][] = [
      [0, 0],
      [10, 0],
      [20, 0],
      [20, 10],
      [10, 10],
      [10, 20],
      [0, 20],
      [0, 10],
    ];
    const t: number[] = [];
    for (let i = 0; i < L.length; i++) {
      const a = L[i]!;
      const b = L[(i + 1) % L.length]!;
      t.push(a[0], a[1], 0, b[0], b[1], 0, b[0], b[1], 5, a[0], a[1], 0, b[0], b[1], 5, a[0], a[1], 5);
    }
    // The floor, by hand: three squares.
    for (const [x, y] of [
      [0, 0],
      [10, 0],
      [0, 10],
    ] as const)
      t.push(x, y, 0, x, y + 10, 0, x + 10, y + 10, 0, x, y, 0, x + 10, y + 10, 0, x + 10, y, 0);
    const made = closeMeshHoles(f(t));
    const s = skinOf(made.triangles);
    expect(s.closed).toBe(true);
    expect(s.measure.solids).toBe(1);
    expect(s.measure.volume).toBeCloseTo(1500, 4);
    expect(s.measure.area).toBeCloseTo(300 + 300 + 80 * 5, 4);
  });

  it("closes a rim that is not flat with a fan from its middle", () => {
    // A box with its top and one side gone: one bent rim.
    const made = closeMeshHoles(
      f(
        box([10, 10, 10])
          .slice(0, 108)
          .filter((_v, i) => i < 18 || i >= 36),
      ),
    );
    expect(made.filled).toBe(1);
    const s = skinOf(made.triangles);
    expect(s.closed).toBe(true);
    expect(s.measure.solids).toBe(1);
    expect(s.measure.volume).toBeGreaterThan(0);
  });

  it("fills two holes that touch at a corner one by one", () => {
    // A 20 mm box whose top is four squares, two of them (corner to corner) left off.
    const t = box([20, 20, 10]).slice(0, 18);
    const sq = (x: number, y: number) => [x, y, 10, x + 10, y, 10, x + 10, y + 10, 10, x, y, 10, x + 10, y + 10, 10, x, y + 10, 10];
    // Each wall in three triangles, so its top edge has the point half-way along that the squares need.
    const side = (a: [number, number], b: [number, number]) => {
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      return [a[0], a[1], 0, b[0], b[1], 0, m[0]!, m[1]!, 10, a[0], a[1], 0, m[0]!, m[1]!, 10, a[0], a[1], 10, b[0], b[1], 0, b[0], b[1], 10, m[0]!, m[1]!, 10];
    };
    const ring: [number, number][] = [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
    ];
    const mesh = [...t, ...ring.flatMap((a, i) => side(a, ring[(i + 1) % 4]!)), ...sq(0, 0), ...sq(10, 10)];
    const made = closeMeshHoles(f(mesh));
    expect(made).toMatchObject({ filled: 2, left: 0 });
    const s = skinOf(made.triangles);
    expect(s.closed).toBe(true);
    expect(s.measure.solids).toBe(1);
    expect(s.measure.volume).toBeCloseTo(4000, 4);
    expect(s.measure.area).toBeCloseTo(1600, 4);
  });

  it("closes only the holes under a size, and says how many are left", () => {
    const two = [...box([10, 10, 10]).slice(18), ...box([2, 2, 2], [40, 0, 0]).slice(18)];
    const made = closeMeshHoles(f(two), 5);
    expect(made).toMatchObject({ filled: 1, left: 1 });
    expect(skinOf(made.triangles).closed).toBe(false);
    expect(() => closeMeshHoles(f(two), 1)).toThrow("No hole here is 1 mm across or less. The smallest is 2.83 mm.");
  });

  it("fills a hole smooth: the patch carries on the curve of a ball, where a flat fill cuts it off", () => {
    const whole = skinOf(f(ball(20, 32, 48))).measure.volume;
    const open = f(ball(20, 32, 48, 6));
    const flat = skinOf(closeMeshHoles(open).triangles);
    const made = closeMeshHoles(open, undefined, true);
    expect(made).toMatchObject({ filled: 1, left: 0 });
    const smooth = skinOf(made.triangles);
    expect(smooth.closed).toBe(true);
    expect(smooth.measure.solids).toBe(1);
    // The flat fill loses the cap (2% of the ball); the smooth one is within half a percent of the whole ball.
    expect(whole - flat.measure.volume).toBeGreaterThan(600);
    expect(Math.abs(whole - smooth.measure.volume)).toBeLessThan(whole * 0.005);
    // The patch has triangles about the size of the ball's, not one sliver per rim edge, and tops out near the pole.
    expect((made.triangles.length - open.length) / 9).toBeGreaterThan(200);
    let top = -Infinity;
    for (let i = 2; i < made.triangles.length; i += 3) top = Math.max(top, made.triangles[i]!);
    expect(top).toBeGreaterThan(19.5);
    expect(top).toBeLessThan(20.6);
  });

  it("fills a three-sided hole and a hole in a box smooth without leaving a gap", () => {
    const lid = skinOf(closeMeshHoles(f(box([10, 10, 10]).slice(18)), undefined, true).triangles);
    expect(lid.closed).toBe(true);
    expect(lid.measure.solids).toBe(1);
    // Smooth carries the walls on, so the fill domes over the box: more than the flat 1,000 mm³, but not wildly.
    expect(lid.measure.volume).toBeGreaterThan(1000);
    expect(lid.measure.volume).toBeLessThan(1400);
    const one = skinOf(closeMeshHoles(f(box([10, 10, 10]).slice(9)), undefined, true).triangles);
    expect(one.closed).toBe(true);
    expect(one.measure.volume).toBeCloseTo(1000, 4);
  });

  it("erases faces of a mesh and fills only the gaps that leaves (#891)", () => {
    // A box with a side missing, and a whole box beside it.
    const two = f([...box([10, 10, 10]).slice(18), ...box([10, 10, 10], [40, 0, 0])]);
    const skin = skinOf(two);
    const side = skin.face[skin.tris.length / 3 - 1]!;
    const filled = eraseMeshFaces(two, [side], true);
    // The whole box is whole again; the hole the other one had is not this step's to fill.
    expect(filled).toMatchObject({ filled: 1, left: 1 });
    expect(meshFaults(skinOf(filled.triangles)).holes).toBe(1);
    expect(filled.triangles.length).toBe(two.length);
    const opened = eraseMeshFaces(two, [side], false);
    expect(meshFaults(skinOf(opened.triangles)).holes).toBe(2);
    expect(opened.triangles.length).toBe(two.length - 18);
    expect(() => eraseMeshFaces(two, [], true)).toThrow("Pick at least one face to erase.");
    expect(() =>
      eraseMeshFaces(
        two,
        Array.from({ length: skin.faceShell.length }, (_v, i) => i),
        true,
      ),
    ).toThrow("That would erase every face.");
  });

  it("fills a patch erased from a ball with a cap, and the ball is one solid again", () => {
    const whole = f(ball(20, 32, 48));
    const skin = skinOf(whole);
    // Every face whose triangles sit wholly above z = 15.
    const high = new Set<number>();
    const low = new Set<number>();
    for (let tri = 0; tri < skin.tris.length / 3; tri++) {
      const z = [0, 1, 2].map((k) => skin.corners[skin.tris[tri * 3 + k]! * 3 + 2]!);
      (Math.min(...z) > 15 ? high : low).add(skin.face[tri]!);
    }
    const pick = [...high].filter((i) => !low.has(i));
    expect(pick.length).toBeGreaterThan(100);
    const made = eraseMeshFaces(whole, pick, true);
    expect(made).toMatchObject({ filled: 1, left: 0 });
    const after = skinOf(made.triangles);
    expect(after.closed).toBe(true);
    expect(after.measure.solids).toBe(1);
    expect(after.measure.volume).toBeLessThan(skin.measure.volume - 300);
    // Filled smooth, the cap is put back as a curve: within half a percent of the ball there was.
    const smooth = skinOf(eraseMeshFaces(whole, pick, true, true).triangles);
    expect(smooth.closed).toBe(true);
    expect(smooth.measure.solids).toBe(1);
    expect(Math.abs(smooth.measure.volume - skin.measure.volume)).toBeLessThan(skin.measure.volume * 0.005);
  });

  it("does not take a triangle on its own for a hole", () => {
    // Loose triangles that share no edge: nothing to fill, and laying each one on its back would change nothing.
    const loose = [0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 0, 0, 6, 0, 0, 5, 1, 0];
    expect(() => closeMeshHoles(f(loose))).toThrow("no closed rim to fill");
    // Beside a real hole they are counted as left, and the hole is still filled.
    const made = closeMeshHoles(f([...box([10, 10, 10]).slice(18), ...loose.map((v, i) => (i % 3 === 0 ? v + 30 : v))]));
    expect(made).toMatchObject({ filled: 1, left: 2 });
  });

  it("says so when there is nothing to close", () => {
    expect(() => closeMeshHoles(f(box([1, 1, 1])))).toThrow("already a closed solid");
    expect(() => closeMeshHoles(f(box([1, 1, 1]).slice(18)), 0)).toThrow("above 0 mm");
  });

  it("caps a 100,000 triangle ball with its top off in a few seconds", () => {
    const t = f(ball(20, 226, 224, 20));
    expect(t.length / 9).toBeGreaterThan(90_000);
    const from = Date.now();
    const made = closeMeshHoles(t);
    expect(Date.now() - from).toBeLessThan(10_000);
    const s = skinOf(made.triangles);
    expect(s.closed).toBe(true);
    expect(s.measure.solids).toBe(1);
    // The ball less its cap: the cap's height is r (1 - cos a).
    const h = 20 * (1 - Math.cos((Math.PI * 20) / 226));
    const whole = (4 / 3) * Math.PI * 20 ** 3;
    expect(s.measure.volume / (whole - (Math.PI * h * h * (60 - h)) / 3)).toBeCloseTo(1, 2);
  }, 60_000);
});

describe("Remove loose bits on triangles (#865, #854)", () => {
  it("takes away a speck beside a part and keeps the part", () => {
    const made = removeMeshLoose(f([...box([20, 20, 20]), ...box([0.2, 0.2, 0.2], [30, 0, 0])]));
    expect(made.removed).toBe(1);
    const s = skinOf(made.triangles);
    expect(s.shells).toBe(1);
    expect(s.measure.volume).toBeCloseTo(8000, 4);
  });

  it("keeps pieces over the size given, and says when there is nothing loose", () => {
    const two = f([...box([20, 20, 20]), ...box([5, 5, 5], [30, 0, 0])]);
    expect(() => removeMeshLoose(two)).toThrow("No separate piece here is under");
    expect(removeMeshLoose(two, 10).removed).toBe(1);
    expect(() => removeMeshLoose(f(box([1, 1, 1])))).toThrow("one piece");
  });
});

describe("join overlapping pieces on triangles (#866)", () => {
  let combine: MeshCombine;
  beforeAll(async () => {
    combine = await loadMeshCombine();
  });
  const t = (...boxes: number[][]) => Float32Array.from(boxes.flat());

  it("makes one closed skin of two boxes that run through each other", () => {
    const two = t(box([10, 10, 10]), box([10, 10, 10], [5, 5, 5]));
    expect(skinOf(two)).toMatchObject({ shells: 2 });
    const r = uniteMesh(combine, two);
    const s = skinOf(r.triangles);
    expect(r.joined).toBe(2);
    expect(s).toMatchObject({ shells: 1, closed: true });
    expect(s.measure.volume).toBeCloseTo(2000 - 125, 3);
  });
  it("joins the ones that touch and keeps one that stands apart", () => {
    const r = uniteMesh(combine, t(box([10, 10, 10]), box([10, 10, 10], [5, 5, 5]), box([2, 2, 2], [40, 0, 0])));
    const s = skinOf(r.triangles);
    expect(r.joined).toBe(2);
    expect(s.shells).toBe(2);
    expect(s.measure.volume).toBeCloseTo(1875 + 8, 3);
  });
  it("leaves a piece that is wholly inside another as it is, since it may be a hollow", () => {
    const r = uniteMesh(combine, t(box([10, 10, 10]), box([4, 4, 4], [3, 3, 3]), box([10, 10, 10], [8, 0, 0])));
    const s = skinOf(r.triangles);
    expect(r.joined).toBe(2);
    expect(s.shells).toBe(2);
    expect(() => uniteMesh(combine, t(box([10, 10, 10]), box([4, 4, 4], [3, 3, 3])))).toThrow(
      "No two pieces here run into each other. A piece inside another is left as it is.",
    );
  });
  it("says so when there is nothing to join", () => {
    expect(() => uniteMesh(combine, t(box([10, 10, 10])))).toThrow("This body is one piece already, so there is nothing to join.");
    expect(() => uniteMesh(combine, t(box([10, 10, 10]), box([2, 2, 2], [40, 0, 0])))).toThrow(
      "These pieces don't touch, so there is nothing to join. Separate makes each one a body.",
    );
  });
  it("points to Check geometry when a piece has gaps", () => {
    expect(() => uniteMesh(combine, t(box([10, 10, 10]), box([10, 10, 10], [5, 5, 5]).slice(18)))).toThrow(/has gaps/);
  });
});
