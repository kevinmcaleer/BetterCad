import { beforeAll, describe, expect, it } from "vitest";
import { cornerMesh, loadMeshCombine, type MeshCombine } from "./combine";
import { skinOf } from "./skin";

let combine: MeshCombine;
beforeAll(async () => {
  combine = await loadMeshCombine();
});

/** A box as loose triangles, wound outwards. */
function box(min: number[], max: number[]): Float32Array {
  const c = (i: number) => [i & 1 ? max[0]! : min[0]!, i & 2 ? max[1]! : min[1]!, i & 4 ? max[2]! : min[2]!];
  return Float32Array.from(
    [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c)),
  );
}
/** A ball of about `n` triangles, 20 mm across, centred on (10, 10, 10). */
function ball(n: number): Float32Array {
  const bands = Math.round(Math.sqrt(n / 2));
  const slices = bands;
  const at = (i: number, j: number) => {
    const a = (Math.PI * i) / bands;
    const b = (2 * Math.PI * (j % slices)) / slices;
    return [10 + 10 * Math.sin(a) * Math.cos(b), 10 + 10 * Math.sin(a) * Math.sin(b), 10 + 10 * Math.cos(a)];
  };
  const out: number[] = [];
  for (let i = 0; i < bands; i++)
    for (let j = 0; j < slices; j++) {
      if (i > 0) out.push(...at(i, j), ...at(i + 1, j), ...at(i, j + 1));
      if (i < bands - 1) out.push(...at(i, j + 1), ...at(i + 1, j), ...at(i + 1, j + 1));
    }
  return Float32Array.from(out);
}
const a = () => cornerMesh(box([0, 0, 0], [20, 20, 20]));
const b = () => cornerMesh(box([10, 10, 10], [30, 30, 30]));

describe("combine on triangles (#892)", () => {
  it("joins, cuts and intersects two boxes into closed meshes of the right volume", () => {
    for (const [op, volume] of [
      ["join", 15_000],
      ["cut", 7000],
      ["intersect", 1000],
    ] as const) {
      const s = skinOf(combine(op, a(), [b()]));
      expect(s.closed).toBe(true);
      expect(s.measure.solids).toBe(1);
      expect(s.measure.volume).toBeCloseTo(volume, 3);
      expect(s.tidied).toEqual({ flipped: 0, insideOut: 0, flat: 0, repeated: 0 });
    }
  });

  it("takes several tools in turn", () => {
    const s = skinOf(combine("cut", a(), [b(), cornerMesh(box([-5, -5, -5], [5, 5, 5]))]));
    expect(s.measure.volume).toBeCloseTo(8000 - 1000 - 125, 3);
  });

  it("refuses a mesh with a gap, naming Check geometry", () => {
    const open = cornerMesh(box([0, 0, 0], [20, 20, 20]).slice(18));
    expect(() => combine("join", open, [b()])).toThrow(/This mesh has gaps.*Check geometry/);
    expect(() => combine("join", a(), [open])).toThrow(/The body it is combined with has gaps/);
  });

  it("says so when nothing would be left", () => {
    expect(() => combine("intersect", a(), [cornerMesh(box([40, 40, 40], [50, 50, 50]))])).toThrow(/don't overlap/);
    expect(() => combine("cut", a(), [cornerMesh(box([-1, -1, -1], [21, 21, 21]))])).toThrow(/Nothing would be left/);
  });

  it("cuts a 500,000 triangle ball in a few seconds", () => {
    const big = cornerMesh(ball(500_000));
    expect(big.indices.length / 3).toBeGreaterThan(495_000);
    const t0 = performance.now();
    const out = combine("cut", big, [cornerMesh(box([10, 10, 10], [30, 30, 30]))]);
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(out.length / 9).toBeGreaterThan(400_000);
  }, 60_000);
});
