// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { Solver } from "@bettercad/sketch/solver";
import { SketchIndex, type Sketch } from "@bettercad/sketch";
import { Decoder, gunzip, type DecodeResult } from "./decoder";
import { convert, type Converted } from "./convert";

// Opens real Fusion files (#1051) from cadmpeg's CC0 sample set (fixtures/f3d) with the real reader, built to WASM.

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "../../../fixtures/f3d");

let decoder: Decoder;
let solver: Solver;
const opened = new Map<string, { raw: DecodeResult; out: Converted }>();

async function open(name: string) {
  if (!opened.has(name)) {
    const raw = await decoder.decode(new Uint8Array(readFileSync(join(FIXTURES, `${name}.f3d`))));
    opened.set(name, { raw, out: convert(raw.decoded) });
  }
  return opened.get(name)!;
}

beforeAll(async () => {
  decoder = await Decoder.load(await gunzip(readFileSync(join(HERE, "../wasm/bettercad_f3d.wasm.gz"))));
  solver = await Solver.load();
}, 120_000);

/** How far the solver moves any point of the sketch, in mm. */
function drift(sketch: Sketch): number {
  const r = solver.solve(sketch);
  const after = new SketchIndex(r.sketch);
  let worst = 0;
  for (const e of sketch.entities) {
    const p = after.get(e.id);
    if (e.kind === "point" && p?.kind === "point") worst = Math.max(worst, Math.hypot(p.x - e.x, p.y - e.y));
  }
  return worst;
}

describe("a Fusion enclosure with 76 steps", () => {
  it("brings every sketch, its constraints and sizes, and the user parameters", async () => {
    const { raw, out } = await open("1WireRGBWController");
    expect(raw.step.length).toBeGreaterThan(1000);
    expect(out.yUp).toBe(true);
    expect(out.steps).toHaveLength(76);
    expect(out.steps.slice(0, 3).map((s) => s.name)).toEqual(["Base", "Extrude1", "Fillet1"]);
    expect(out.sketches[0].name).toBe("Base");
    expect(out.sketches).toHaveLength(15);
    const constraints = out.sketches.reduce((n, s) => n + s.sketch.constraints.length + s.sketch.dimensions.length, 0);
    expect(constraints).toBeGreaterThan(250);
    expect(out.params.length).toBeGreaterThan(0);
  }, 60_000);

  it("keeps each sketch where Fusion solved it: the solver moves nothing", async () => {
    const { out } = await open("1WireRGBWController");
    for (const s of out.sketches) expect.soft(drift(s.sketch), s.name).toBeLessThan(0.01);
  }, 60_000);

  it("keeps sizes driven by parameters as expressions", async () => {
    const { out } = await open("1WireRGBWController");
    const names = new Set(out.params.map((p) => p.name));
    const linked = out.sketches.flatMap((s) => s.sketch.dimensions).filter((d) => [...names].some((n) => d.expression.includes(n)));
    expect(linked.length).toBeGreaterThan(0);
  }, 60_000);
});

describe("small Fusion saves", () => {
  it("reads a user parameter that drives an extrude", async () => {
    const { out } = await open("extrude_sign_user_parameter");
    expect(out.params.length).toBeGreaterThan(0);
    for (const p of out.params) expect(p.expression).not.toMatch(/\$\d|\[/);
  }, 60_000);

  it("places sketches on offset and angled planes", async () => {
    const { out } = await open("sketch_origins");
    expect(out.sketches.length).toBeGreaterThanOrEqual(5);
    expect(out.sketches.map((s) => s.sketch.plane.kind)).toContain("fixed");
  }, 60_000);

  it("brings both parts of a two-component design", async () => {
    const { raw } = await open("as_built_rigid_joint");
    expect(raw.step.length).toBeGreaterThan(1000);
    expect(raw.decoded.bodies.length).toBeGreaterThanOrEqual(2);
  }, 60_000);
});

describe("Fusion mesh bodies", () => {
  it("come across as triangles, Z up, from the design itself only", async () => {
    const { meshesOf } = await import("./index");
    const tri = { positions: [0, 0, 0, 10, 0, 0, 0, 5, 0], triangles: [0, 1, 2] };
    const out = meshesOf({
      upAxis: "y",
      design: { features: [], sketches: [], parameters: [] } as never,
      bodies: [],
      losses: [],
      lossCount: 0,
      meshes: [
        { id: "a", of: { kind: "definition", definition: "f3d:model:product-definition#root" }, ...tri },
        { id: "b", of: { kind: "definition", definition: "f3d:model:component#x" }, ...tri },
      ],
    });
    expect(out.map((m) => m.name)).toEqual(["Mesh 1"]);
    // Y up in Fusion: its y is BetterCad's z.
    expect([...out[0]!.triangles].map((v) => v + 0)).toEqual([0, 0, 0, 10, 0, 0, 0, 0, 5]);
  });
});
