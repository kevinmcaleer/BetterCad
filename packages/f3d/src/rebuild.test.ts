// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { blobHash, toBase64 } from "@bettercad/kernel";
import { addDesign, newDoc, newId, type ModelDoc } from "@bettercad/kernel/document";
import { loadOCCT, ModelBuilder, type OC } from "@bettercad/kernel/occt";
import { Decoder, gunzip } from "./decoder";
import { convert } from "./convert";
import { planSteps } from "./timeline";
import { sameBodies, tryRebuild } from "./rebuild";

// Release 2 of Fusion files (#1051): Fusion's steps rebuilt as BetterCad's, checked against the bodies Fusion made,
// on real files from cadmpeg's CC0 sample set (fixtures/f3d).

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "../../../fixtures/f3d");

let decoder: Decoder;
let oc: OC;

beforeAll(async () => {
  oc = await loadOCCT();
  decoder = await Decoder.load(await gunzip(readFileSync(join(HERE, "../wasm/bettercad_f3d.wasm.gz"))));
}, 120_000);

async function open(name: string) {
  const raw = await decoder.decode(new Uint8Array(readFileSync(join(FIXTURES, `${name}.f3d`))));
  const c = convert(raw.decoded);
  const builder = new ModelBuilder(oc);
  const blob = blobHash(raw.step);
  const data = toBase64(raw.step);
  const info = builder.inspect({ name: `${name}.step`, format: "step", blob, data });
  const exact = addDesign(
    newDoc(name),
    {
      import: {
        file: `${name}.f3d`,
        format: "step",
        blob,
        data,
        bodies: info.bodies.map((b) => ({ id: newId(), name: b.name })),
        position: { x: 0, y: 0, z: 0 },
        inPlace: true,
        ...(c.yUp ? { yUp: true } : {}),
      },
      params: c.params,
      sketches: c.sketches,
    },
    { import: newId("f"), sketches: c.sketches.map(() => newId("f")) },
  );
  const build = async (d: ModelDoc) => builder.build(d);
  return { raw, c, exact, build };
}

const types = (d: ModelDoc) => d.features.map((f) => f.type);

describe("rebuilding Fusion's steps", () => {
  it("rebuilds an extrude driven by a parameter, and keeps the parameter in it", async () => {
    const { raw, c, exact, build } = await open("extrude_sign_user_parameter");
    const planned = planSteps(raw.decoded, c);
    expect("plan" in planned).toBe(true);
    const out = await tryRebuild(c, (planned as { plan: never }).plan, exact, build);
    if (!("doc" in out)) throw new Error(out.reason);
    expect(types(out.doc)).not.toContain("import");
    expect(types(out.doc)).toContain("extrude");
    // Extrude2 cuts by the user parameter `neg` (-6 mm), so its distance stays tied to it.
    const cut = out.doc.features.find((f) => f.name === "Extrude2");
    expect(cut?.exprs?.distance).toMatch(/\bneg\b/);
  }, 120_000);

  it.each([
    "fillet_three_edges_at_corner",
    "combine_join_then_fillet",
    "region_D",
    "extrude_cut_taper_one_sided",
    "sketch_origins",
    "sym_q3_both",
    "circular_compute_optimized",
    "combine_pattern_copies",
  ])(
    "rebuilds %s with Fusion's bodies",
    async (name) => {
      const { raw, c, exact, build } = await open(name);
      const planned = planSteps(raw.decoded, c);
      if (!("plan" in planned)) throw new Error(planned.reason);
      const out = await tryRebuild(c, planned.plan, exact, build);
      if (!("doc" in out)) throw new Error(out.reason);
      const want = await build(exact);
      const got = await build(out.doc);
      expect(got.failed).toEqual([]);
      expect(got.bodies.length).toBe(want.bodies.length);
    },
    120_000,
  );

  it("rebuilds a fillet on the edges Fusion picked", async () => {
    const { raw, c, exact, build } = await open("fillet_three_edges_at_corner");
    const out = await tryRebuild(c, (planSteps(raw.decoded, c) as { plan: never }).plan, exact, build);
    if (!("doc" in out)) throw new Error(out.reason);
    const fillet = out.doc.features.find((f) => f.type === "fillet");
    expect(fillet && "refs" in fillet ? fillet.refs.length : 0).toBe(3);
  }, 120_000);

  it("makes a pattern that runs both ways one Pattern step, both ways in each direction", async () => {
    const { raw, c } = await open("sym_q3_both");
    const planned = planSteps(raw.decoded, c);
    if (!("plan" in planned)) throw new Error(planned.reason);
    const patterns = planned.plan.steps.filter((s) => s.kind === "pattern");
    expect(patterns).toHaveLength(1);
    expect(patterns[0]!.kind === "pattern" && patterns[0]!.layout).toMatchObject({ kind: "rect", count1: 3, both1: true, count2: 3, both2: true });
  }, 120_000);

  it("keeps the exact bodies when the rebuild makes different ones", async () => {
    // Fusion splits a cut body into two; a BetterCad body keeps both pieces, so this one stays as Fusion made it.
    const { raw, c, exact, build } = await open("combine_cut_split");
    const planned = planSteps(raw.decoded, c);
    if (!("plan" in planned)) throw new Error(planned.reason);
    const out = await tryRebuild(c, planned.plan, exact, build);
    expect(out).toEqual({ reason: "the rebuilt bodies didn't match Fusion's" });
  }, 120_000);

  it("rebuilds a thin extrude as a wall, centred on the outline (#1061)", async () => {
    const { raw, c, exact, build } = await open("thin_extrude_center");
    const planned = planSteps(raw.decoded, c);
    if (!("plan" in planned)) throw new Error(planned.reason);
    const out = await tryRebuild(c, planned.plan, exact, build);
    if (!("doc" in out)) throw new Error(out.reason);
    const e = out.doc.features.find((f) => f.type === "extrude") as { thin?: string; thickness?: number };
    expect(e).toMatchObject({ thin: "centre", thickness: 1 });
  }, 120_000);

  it("rebuilds a thin wall along open lines and an arc on the side Fusion put it (#1061)", async () => {
    const { raw, c, exact, build } = await open("thin_extrude_open_arc_side1");
    const planned = planSteps(raw.decoded, c);
    if (!("plan" in planned)) throw new Error(planned.reason);
    const out = await tryRebuild(c, planned.plan, exact, build);
    if (!("doc" in out)) throw new Error(out.reason);
    const e = out.doc.features.find((f) => f.type === "extrude") as { thin?: string; lines?: string[]; seeds: unknown[] };
    expect(e.lines).toHaveLength(3);
    expect(e.seeds).toEqual([]);
    expect(e.thin).toMatch(/inside|outside/);
  }, 120_000);

  it("says why when a step has no match", async () => {
    const { raw, c } = await open("timeline_marker_after_occurrence");
    expect(planSteps(raw.decoded, c)).toEqual({ reason: expect.stringMatching(/timeline marker/) });
  }, 120_000);

  it("rebuilds each component's steps where Fusion placed it, in components named as Fusion's", async () => {
    const { raw, c, exact, build } = await open("occurrence_creation_placements");
    const planned = planSteps(raw.decoded, c);
    if (!("plan" in planned)) throw new Error(planned.reason);
    const out = await tryRebuild(c, planned.plan, exact, build);
    if (!("doc" in out)) throw new Error(out.reason);
    const links = out.doc.features.filter((f) => f.type === "link") as { id: string; name?: string; parent?: string; parts: string[] }[];
    expect(links.map((l) => l.name)).toEqual(["PCB", "R1", "C1", "U1"]);
    // All four sit straight in the design in this file, so none has a parent.
    expect(links.map((l) => l.parent)).toEqual([undefined, undefined, undefined, undefined]);
    expect(links.every((l) => l.parts.length === 1)).toBe(true);
  }, 120_000);

  it("rebuilds a shell with the two faces Fusion left open, inside", async () => {
    const { raw, c, exact, build } = await open("shell_two_faces");
    const planned = planSteps(raw.decoded, c);
    if (!("plan" in planned)) throw new Error(planned.reason);
    const out = await tryRebuild(c, planned.plan, exact, build);
    if (!("doc" in out)) throw new Error(out.reason);
    const shell = out.doc.features.find((f) => f.type === "shell");
    expect(shell && "refs" in shell ? shell.refs.length : -1).toBe(2);
    expect(shell && "outside" in shell ? shell.outside : undefined).toBeUndefined();
  }, 120_000);

  it("rebuilds a sealed shell, hollow inside with no face open", async () => {
    const { raw, c, exact, build } = await open("shell_closed");
    const planned = planSteps(raw.decoded, c);
    if (!("plan" in planned)) throw new Error(planned.reason);
    const out = await tryRebuild(c, planned.plan, exact, build);
    if (!("doc" in out)) throw new Error(out.reason);
    const shell = out.doc.features.find((f) => f.type === "shell");
    expect(shell && "refs" in shell ? shell.refs : null).toEqual([]);
  }, 120_000);

  it.each([
    ["suppressed_grid_middle", [4]],
    ["circular_suppressed", [3, 5]],
  ])(
    "rebuilds %s with the copies Fusion left out left out",
    async (name, skip) => {
      const { raw, c, exact, build } = await open(name);
      const planned = planSteps(raw.decoded, c);
      if (!("plan" in planned)) throw new Error(planned.reason);
      const out = await tryRebuild(c, planned.plan, exact, build);
      if (!("doc" in out)) throw new Error(out.reason);
      const pattern = out.doc.features.find((f) => f.type === "pattern");
      expect(pattern && "skip" in pattern ? pattern.skip : undefined).toEqual(skip);
    },
    120_000,
  );

  it("rebuilds Fusion's Symmetric patterns as Pattern both ways, with copies left out", async () => {
    for (const [name, want] of [
      ["suppressed_symmetric_both", { both1: true, both2: true, skip: [1, 8] }],
      ["circular_symmetric_optimized", { both: true }],
    ] as const) {
      const { raw, c, exact, build } = await open(name);
      const planned = planSteps(raw.decoded, c);
      if (!("plan" in planned)) throw new Error(planned.reason);
      const out = await tryRebuild(c, planned.plan, exact, build);
      if (!("doc" in out)) throw new Error(`${name}: ${out.reason}`);
      const patterns = out.doc.features.filter((f) => f.type === "pattern");
      expect(patterns).toHaveLength(1);
      expect(patterns[0]).toMatchObject(want);
    }
  }, 120_000);

  it("rebuilds Fusion's Box and Cylinder primitives as BetterCad's, joined where Fusion joined them", async () => {
    for (const [name, kinds, combines] of [
      ["box_neg", ["box"], 0],
      ["cylinder_primitive_prefixed_489", ["box", "cylinder"], 0],
      ["join_box", ["box"], 1],
    ] as const) {
      const { raw, c, exact, build } = await open(name);
      const planned = planSteps(raw.decoded, c);
      if (!("plan" in planned)) throw new Error(`${name}: ${planned.reason}`);
      const out = await tryRebuild(c, planned.plan, exact, build);
      if (!("doc" in out)) throw new Error(`${name}: ${out.reason}`);
      const parts = out.doc.features.flatMap((f) => (f.type === "add" ? [f.part.kind] : []));
      expect(parts).toEqual(kinds);
      expect(out.doc.features.filter((f) => f.type === "combine")).toHaveLength(combines);
    }
  }, 120_000);

  it("rebuilds Fusion's sheet extrudes and revolves as surfaces, on closed shapes and open lines", async () => {
    for (const [name, type, lines] of [
      ["reverse_normal_two_bodies", "extrude", true],
      ["open_profile_surface_revolve", "revolve", true],
      ["symmetric_surface_revolve", "revolve", false],
    ] as const) {
      const { raw, c, exact, build } = await open(name);
      const planned = planSteps(raw.decoded, c);
      if (!("plan" in planned)) throw new Error(`${name}: ${planned.reason}`);
      const out = await tryRebuild(c, planned.plan, exact, build);
      if (!("doc" in out)) throw new Error(`${name}: ${out.reason}`);
      const steps = out.doc.features.filter((f) => f.type === type);
      expect(steps.length).toBeGreaterThan(0);
      for (const s of steps) {
        expect(s).toMatchObject({ surface: true });
        expect(!!("lines" in s && s.lines?.length)).toBe(lines);
      }
    }
  }, 120_000);

  it("rebuilds Fusion's coils as Coil steps, a new body and a cut", async () => {
    for (const [name, op] of [
      ["coil_newbody_plane", "new"],
      ["coil_face_cut", "cut"],
    ] as const) {
      const { raw, c, exact, build } = await open(name);
      const planned = planSteps(raw.decoded, c);
      if (!("plan" in planned)) throw new Error(planned.reason);
      const out = await tryRebuild(c, planned.plan, exact, build);
      if (!("doc" in out)) throw new Error(out.reason);
      const coil = out.doc.features.find((f) => f.type === "coil");
      expect(coil && "operation" in coil ? coil.operation : undefined).toBe(op);
    }
  }, 120_000);

  it("matches bodies by count and volume", () => {
    const a = [
      { name: "A", volume: 100 },
      { name: "B", volume: 50 },
    ];
    expect(
      sameBodies(
        [
          { name: "B", volume: 50.01 },
          { name: "A", volume: 100 },
        ],
        a,
      ),
    ).toBe(true);
    expect(sameBodies([{ name: "A", volume: 150 }], a)).toBe(false);
    expect(
      sameBodies(
        [
          { name: "A", volume: 100 },
          { name: "B", volume: 52 },
        ],
        a,
      ),
    ).toBe(false);
  });

  it("matches surfaces all together, by area and the box round them", () => {
    const box = (min: number[], max: number[]) => ({ min, max });
    // Fusion's two sheets come in from the exact import as one body.
    const want = [{ name: "Body1", volume: 0, solids: 0, area: 400, bbox: box([0, 0, 0], [20, 10, 10]) }];
    const two = [
      { name: "Body1", volume: 0, solids: 0, area: 200, bbox: box([0, 0, 0], [20, 0, 10]) },
      { name: "Body2", volume: 0, solids: 0, area: 200, bbox: box([0, 10, 0], [20, 10, 10]) },
    ];
    expect(sameBodies(two, want)).toBe(true);
    expect(sameBodies(two.slice(0, 1), want)).toBe(false);
    // A closed surface still reports the volume inside it.
    expect(sameBodies(two, [{ ...want[0]!, volume: -1178 }])).toBe(true);
    expect(sameBodies([...two, { name: "Solid", volume: 50 }], want)).toBe(false);
  });
});
