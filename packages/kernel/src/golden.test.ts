import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./occt/oc";
import { coilOf } from "./occt/coil";
import { loadMeshTools, type MeshTools } from "./mesh/reduce";
import { cornerMesh, loadMeshCombine, type MeshCombine } from "./mesh/combine";
import { skinOf } from "./mesh/skin";
import { skinShape } from "./occt/skinshape";
import { uniteMesh, closeMeshHoles } from "./mesh/repair";
import {
  boolean,
  boundingBox,
  box,
  chamfer,
  cone,
  cylinder,
  elements,
  fillet,
  grow,
  holes,
  measure,
  place,
  polygonFace,
  prism,
  prismOf,
  pushPull,
  offsetFaces,
  revolveAxis,
  revolveOf,
  loftOf,
  sweepOf,
  frontOf,
  shell,
  sphere,
  torus,
  valid,
  wedge,
  type TopoDS_Shape,
} from "./occt/shapes";
import { bodyRef } from "./construct";
import { triangles } from "./occt/export";
import { meshSolid } from "./occt/imports";
import { plug } from "./occt/plug";
import {
  boundaryFill,
  closeHoles,
  eraseAndFill,
  removeLoose,
  pieceOf,
  splitAlong,
  deleteFaces,
  extend,
  mergeFaces,
  openEdges,
  patch,
  replaceFaces,
  ruledFrom,
  sheetOf,
  splitBy,
  stitch,
  thicken,
  trim,
  uncapped,
  untrim,
  withoutFaces,
} from "./occt/surfaces";
import { recognise } from "./recognise";
import { extent, pickProfiles, startDistance, upToDistance, splineSeg, type PrismSpec, type ProfileSeg } from "./extrude";
import { thinLines, thinProfiles, type ThinSide } from "./thin";
import { createRequire } from "node:module";
import { parse } from "opentype.js";
import { Draft, drawCircle, fitSpline, layoutText, newSketch, splinePieces, type GlyphFont, type PathCommand, type Sketch } from "@bettercad/sketch";
import { resolveHole, type HoleParams, type HoleSpec } from "./holes";
import { tessellate } from "./occt/tessellate";
import { readStep } from "./occt/export";
import { moved, overlapOf } from "./occt/clashes";
import { catalogueShape } from "./occt/catalogue";
import { placeOnFace } from "./catalogue";
import { cataloguePart } from "./catalogue/list";
import {
  GEAR_DEFAULTS,
  MOUNT_DEFAULTS,
  addGear,
  addMount,
  addHole,
  mirrorFace,
  addPattern,
  addPart,
  addCombine,
  addFinish,
  type ModelDoc,
  type PatternParams,
  build,
  changeParts,
  cutPocket,
  insertCatalogue,
  newDoc,
  type GearParamsStep,
  type MountParams,
} from "./document";
import { rectPattern } from "./catalogue";
import { ModelBuilder } from "./occt/model";
import { emptyBoard, emptyDesign, type Board } from "@bettercad/electronics";
import { roundedOutline } from "@bettercad/electronics/pcb/route";
import { boardSolid } from "@bettercad/electronics/pcb/solid";
import { addBoard, boardBodyId, boardParts } from "./board";
import { signature } from "./occt/repick";

/** A 19 mm octagonal prism of circumradius 10 with a 1 mm, 20 mm wide disc on top: the disc's rim touches the corners. */
function discOnOctagon(oc: OC): TopoDS_Shape {
  const pts: [number, number, number][] = [...Array(8).keys()].map((i) => [10 * Math.cos((i * Math.PI) / 4), 10 * Math.sin((i * Math.PI) / 4), 0]);
  const octagon = prism(oc, polygonFace(oc, pts), [0, 0, 19]);
  const disc = place(oc, cylinder(oc, { x: 20, y: 20, z: 1 }), { position: { x: 0, y: 0, z: 19 } });
  return boolean(oc, "join", octagon, [disc]);
}

/**
 * A 5.5 mm diamond cog standing 2 mm off a flat of an octagonal rim, cut down from a real model. Joined with the usual
 * 1e-6 mm tolerance the result is not a valid solid, so a chamfer on the cog then failed on every edge.
 */
function cogOnFlat(oc: OC): TopoDS_Shape {
  const [flat, cog] = readStep(oc, readFileSync(join(dirname(fileURLToPath(import.meta.url)), "testdata", "step", "cog-on-flat.step")));
  return boolean(oc, "join", flat!.shape, [cog!.shape]);
}

/** The edge between the cog's top and one side: its number in `shape`. */
function cogTopEdge(oc: OC, shape: TopoDS_Shape): number {
  const mid = [8.1304, -14.547, 8.5555];
  return elements(oc, shape, "edge").findIndex((e) => {
    const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(e));
    const p = c.Value((c.FirstParameter() + c.LastParameter()) / 2);
    const hit = Math.hypot(p.X() - mid[0]!, p.Y() - mid[1]!, p.Z() - mid[2]!) < 1e-3;
    c.delete();
    return hit;
  });
}

/**
 * The four edges round the cog's top, by number in `shape`: 5.5 mm long and 2 mm further from the wheel's axis (Z) than
 * the flat it stands on. Any one of them is what you'd pick to chamfer the stud.
 */
function cogTopEdges(oc: OC, shape: TopoDS_Shape): number[] {
  const out: number[] = [];
  elements(oc, shape, "edge").forEach((e, i) => {
    const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(e));
    const [a, m, b] = [c.FirstParameter(), (c.FirstParameter() + c.LastParameter()) / 2, c.LastParameter()].map((u) => c.Value(u));
    const length = Math.hypot(a!.X() - b!.X(), a!.Y() - b!.Y(), a!.Z() - b!.Z());
    if (Math.abs(length - 5.5) < 1e-3 && Math.hypot(m!.X(), m!.Y()) > 15.5) out.push(i);
    c.delete();
  });
  return out;
}

/** A 100 × 80 × 5 mm plate with a mounting feature on its top (#189). */
function mountOn(oc: OC, params: Partial<MountParams>): TopoDS_Shape {
  let doc = changeParts(addPart(newDoc(), "box", "plate"), ["plate"], "size", { x: 100, y: 80, z: 5 });
  const frame = { origin: [0, 0, 5] as [number, number, number], x: [1, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
  doc = addMount(doc, { ...MOUNT_DEFAULTS, kind: "standoffs", part: "plate", frame, points: [[0, 0]], ...params });
  return new ModelBuilder(oc).solid(build(doc).parts.find((p) => p.id === "plate")!).shape;
}

/** A spur gear step (#191), built as the editor builds it. */
function gearOf(oc: OC, change: Partial<GearParamsStep> = {}): TopoDS_Shape {
  const doc = addGear(
    newDoc(),
    { gear: GEAR_DEFAULTS, width: 5, bore: { kind: "round", diameter: 5 }, frame: { origin: [0, 0, 0], x: [1, 0, 0], normal: [0, 0, 1] }, ...change },
    "g",
    "gear",
  );
  return new ModelBuilder(oc).solid(build(doc).parts.find((p) => p.id === "gear")!).shape;
}

/** A part copied by a joined Mirror or Pattern step (#69), built as the one body it becomes. */
/**
 * A 40 × 40 × 5 mm plate with a 6 mm peg 8 mm tall joined on at x = 12, its top edge chamfered or filleted 1 mm, then
 * the peg and its finish copied by `p` (#426): each copy's edge is found where the original's was.
 */
function finishedPeg(oc: OC, type: "fillet" | "chamfer", p: Partial<PatternParams> & { kind: PatternParams["kind"] }): TopoDS_Shape {
  let doc: ModelDoc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 40, y: 40, z: 5 });
  doc = changeParts(addPart(doc, "cylinder", "peg"), ["peg"], "size", { x: 6, y: 6, z: 8 });
  doc = changeParts(doc, ["peg"], "position", { x: 12, y: 0, z: 5 });
  doc = addCombine(doc, { mode: "combine", target: "b", tools: [{ id: "peg", op: "join" }] }, "j");
  const before = new ModelBuilder(oc).solid(build(doc).parts.find((q) => q.id === "b")!).shape;
  // The peg's top rim: the round edge whose middle is on the peg's axis, 13 mm up.
  const top = elements(oc, before, "edge").findIndex((e) => {
    const s = signature(oc, e, "edge");
    return !s.dir && Math.hypot(s.at[0] - 12, s.at[1], s.at[2] - 13) < 0.01;
  });
  doc = addFinish(doc, { type, part: "b", refs: [top], size: 1 }, "f");
  doc = addPattern(doc, { parts: [], of: "features", features: ["j", "f"], ...p });
  return new ModelBuilder(oc).solid(build(doc).parts.find((q) => q.id === "b")!).shape;
}

function patterned(
  oc: OC,
  kind: "wedge" | "cylinder" | "box",
  size: { x: number; y: number; z: number },
  x: number,
  p: Partial<PatternParams> & { kind: PatternParams["kind"] },
): TopoDS_Shape {
  let doc = changeParts(addPart(newDoc(), kind, "a"), ["a"], "size", size);
  doc = changeParts(doc, ["a"], "position", { x, y: 0, z: 0 });
  doc = addPattern(doc, { parts: ["a"], join: true, ...p });
  return new ModelBuilder(oc).solid(build(doc).parts.find((q) => q.id === "a")!).shape;
}

/**
 * Insert model (#482): a 30 × 20 × 10 mm block with a 6 mm hole cut through it, inserted turned 90° about Z at
 * (40, 10, 5), then a 10 mm cube in the host joined to it.
 */
function insertedModel(oc: OC): TopoDS_Shape {
  let inner = changeParts(addPart(newDoc("Block"), "box", "block"), ["block"], "size", { x: 30, y: 20, z: 10 });
  inner = changeParts(inner, ["block"], "position", { x: 10, y: 0, z: 0 });
  inner = changeParts(addPart(inner, "cylinder", "pin"), ["pin"], "size", { x: 6, y: 6, z: 30 });
  inner = changeParts(inner, ["pin"], "position", { x: 15, y: 0, z: -10 });
  inner = addCombine(inner, { mode: "combine", target: "block", tools: [{ id: "pin", op: "cut" }] });
  let doc = insertModel(newDoc(), { kind: "file", name: "Block" }, inner, { position: { x: 40, y: 10, z: 5 }, rotation: { x: 0, y: 0, z: 90 } }, "ins");
  doc = changeParts(addPart(doc, "box", "cube"), ["cube"], "size", { x: 10, y: 10, z: 10 });
  doc = changeParts(doc, ["cube"], "position", { x: 40, y: 0, z: 5 });
  doc = addCombine(doc, { mode: "combine", target: "ins/block", tools: [{ id: "cube", op: "join" }] });
  return new ModelBuilder(oc).solid(build(doc).parts.find((p) => p.id === "ins/block")!).shape;
}

/** A 60 × 40 × 5 mm plate with a catalogue part's pocket and holes cut in it (#188). */
function pocketIn(oc: OC, id: string): TopoDS_Shape {
  let doc = changeParts(addPart(newDoc(), "box", "plate"), ["plate"], "size", { x: 60, y: 40, z: 5 });
  doc = insertCatalogue(doc, cataloguePart(id)!, placeOnFace([0, 0, 5], [0, 0, 1], [1, 0, 0]), "part");
  doc = cutPocket(doc, "part", { target: "plate" }).doc;
  return new ModelBuilder(oc).solid(build(doc).parts.find((p) => p.id === "plate")!).shape;
}
import { meshVolume, triangleCount } from "./mesh";
import { insertModel } from "./insertmodel";

/**
 * Golden tests (#49): every kernel operation, measured from the exact B-rep and checked against a stored answer in
 * golden/. A change to OCCT, the build or an operation that moves a number shows up here. To accept a deliberate
 * change, run `UPDATE_GOLDEN=1 npm run test:golden` and commit the new files.
 */
const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "golden");
const UPDATE = !!process.env.UPDATE_GOLDEN;

let oc: OC;
let meshTools: MeshTools;
let meshCombine: MeshCombine;
beforeAll(async () => {
  oc = await loadOCCT();
  meshTools = await loadMeshTools();
  meshCombine = await loadMeshCombine();
}, 60_000);

const XY = { origin: [0, 0, 0], x: [1, 0, 0], normal: [0, 0, 1] } as PrismSpec["frame"];
const rect = (w: number, h: number): ProfileSeg[] => [
  { kind: "line", a: [0, 0], b: [w, 0] },
  { kind: "line", a: [w, 0], b: [w, h] },
  { kind: "line", a: [w, h], b: [0, h] },
  { kind: "line", a: [0, h], b: [0, 0] },
];

const XZ = { origin: [0, 0, 0], x: [1, 0, 0], normal: [0, -1, 0] } as PrismSpec["frame"];
const Z_AXIS = { origin: [0, 0] as [number, number], dir: [0, 1] as [number, number] };
const rectAt = (x: number, y: number, w: number, h: number): ProfileSeg[] =>
  rect(w, h).map((g) => (g.kind === "line" ? { kind: "line", a: [g.a[0] + x, g.a[1] + y], b: [g.b[0] + x, g.b[1] + y] } : g));

const YZ = { origin: [0, 0, 0], x: [0, 1, 0], normal: [1, 0, 0] } as PrismSpec["frame"];
const XYat = (z: number) => ({ ...XY, origin: [0, 0, z] }) as PrismSpec["frame"];
/** A square centred on the frame's origin. */
const centred = (w: number) => rectAt(-w / 2, -w / 2, w, w);
const square = (w: number) => ({ outer: centred(w), holes: [] as ProfileSeg[][], area: w * w });
/** Walls along shapes' outlines, as Extrude's Thin option makes them (#1061). */
const thinned = (shapes: PrismSpec["profiles"], thickness: number, side: ThinSide): PrismSpec["profiles"] => {
  const out = thinProfiles(shapes, { thickness, side });
  if (typeof out === "string") throw new Error(out);
  return out;
};

/** The first face of a shape that is round, or else flat with its outward normal nearest `dir`. */
/** One edge of a surface's open boundary, numbered as `elements` lists edges. */
const rimEdge = (oc: OC, shape: TopoDS_Shape): number => {
  const rim = openEdges(oc, shape)[0]!;
  return elements(oc, shape, "edge").findIndex((e) => e.IsSame(rim));
};
const faceToward = (oc: OC, shape: TopoDS_Shape, dir: [number, number, number] | "round"): number => {
  let best = -1;
  let score = -Infinity;
  elements(oc, shape, "face").forEach((f, i) => {
    const face = oc.TopoDS.Face(f);
    const s = new oc.BRepAdaptor_Surface(face, true);
    const flat = s.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane;
    if (dir === "round") {
      if (!flat && best < 0) best = i;
    } else if (flat) {
      const d = s.Plane().Axis().Direction();
      const k = face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
      const v = k * (d.X() * dir[0] + d.Y() * dir[1] + d.Z() * dir[2]);
      if (v > score) [score, best] = [v, i];
    }
    s.delete();
  });
  return best;
};

const holeOn = (top: number, p: HoleParams): HoleSpec => {
  const r = resolveHole(p) as { diameter: number; head?: HoleSpec["head"] };
  return { frame: { origin: [0, 0, top], x: [1, 0, 0], normal: [0, 0, 1] }, points: [[0, 0]], depth: p.depth, ...r };
};

/** Text in Inter (the app's default font), 10 mm capitals, picked whole: letters with holes and a gap between lines. */
/**
 * A 40 × 20 face's projected outline with a 10 mm circle touching its top, bottom and right edges: cut where they
 * meet, the two corners outside the circle are regions of their own.
 */
function cornerSketch(): Sketch {
  const d = new Draft(newSketch());
  const c = [d.point([0, 0], true), d.point([40, 0], true), d.point([40, 20], true), d.point([0, 20], true)];
  for (let i = 0; i < 4; i++) d.line(c[i]!, c[(i + 1) % 4]!, { construction: true });
  const s = d.done().sketch;
  const face = { ...s, entities: s.entities.map((e) => (e.kind === "line" ? { ...e, projectedFrom: { body: "b", face: 0 } } : e)) };
  return drawCircle(face, [30, 10], 10).sketch;
}

function textSketch(text: string): Sketch {
  const b = readFileSync(createRequire(import.meta.url).resolve("@fontsource/inter/files/inter-latin-400-normal.woff"));
  const f = parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const font: GlyphFont = {
    unitsPerEm: f.unitsPerEm,
    capHeight: (f.tables.os2 as unknown as { sCapHeight: number }).sCapHeight,
    ascender: f.ascender,
    descender: f.descender,
    lineGap: (f.tables.hhea as unknown as { lineGap: number }).lineGap,
    glyph: (ch) => {
      const g = f.charToGlyph(ch);
      return { advance: g.advanceWidth ?? 0, commands: g.path.commands as PathCommand[] };
    },
    kerning: (l, r) => f.getKerningValue(f.charToGlyph(l), f.charToGlyph(r)),
  };
  const style = { text, font: "inter", height: 10, angle: 15, letterSpacing: 0.5, lineSpacing: 1.2 };
  return {
    ...newSketch(),
    entities: [{ id: "p", kind: "point", x: -10, y: 0 }],
    texts: [{ id: "t", p: "p", ...style, loops: layoutText(font, style) }],
  };
}

/** A board (#649) as the Board step builds it: `w` by `h` mm, 1.6 mm thick, changed by `change`. */
function boardOf(oc: OC, w: number, h: number, change: (b: Board) => Board = (b) => b, minDrill?: number): TopoDS_Shape {
  const design = { ...emptyDesign(), board: change(emptyBoard(w, h)) };
  const doc = addBoard({ ...newDoc(), electronics: design }, {}, "pcb");
  const part =
    minDrill === undefined
      ? build(doc).parts.find((p) => p.id === boardBodyId("pcb"))!
      : boardParts({ id: "pcb", position: { x: 0, y: 0, z: 0 } }, boardSolid(design, minDrill)!)[0]!;
  return new ModelBuilder(oc).solid(part).shape;
}

const cases: Record<string, (oc: OC) => TopoDS_Shape> = {
  // Boards (#649): the Board step's body, from an outline, cut-outs and drilled holes.
  "board-plain": (oc) => boardOf(oc, 50, 40),
  "board-rounded-slots": (oc) =>
    boardOf(oc, 60, 40, (b) => ({
      ...b,
      outline: roundedOutline(60, 40, 4),
      // A slot with round ends and a square window.
      cutouts: [
        [
          { x: 10, y: 10, bulge: 0 },
          { x: 20, y: 10, bulge: 1 },
          { x: 20, y: 14, bulge: 0 },
          { x: 10, y: 14, bulge: 1 },
        ],
        [
          { x: 35, y: 20 },
          { x: 50, y: 20 },
          { x: 50, y: 30 },
          { x: 35, y: 30 },
        ],
      ],
      holes: [
        { id: "h1", x: 5, y: 5, drill: 3.2 },
        { id: "h2", x: 55, y: 35, drill: 3.2, pad: 6 },
      ],
    })),
  "board-300-holes": (oc) =>
    boardOf(
      oc,
      100,
      80,
      (b) => ({
        ...b,
        vias: [...Array(300).keys()].map((i) => ({ id: `v${i}`, net: "", x: 5 + (i % 20) * 4.5, y: 5 + Math.floor(i / 20) * 4.5, diameter: 1.6, drill: 1 })),
      }),
      0,
    ),
  box: (oc) => box(oc, { x: 20, y: 10, z: 5 }),
  cylinder: (oc) => cylinder(oc, { x: 20, y: 20, z: 30 }),
  "cylinder-elliptical": (oc) => cylinder(oc, { x: 20, y: 10, z: 30 }),
  sphere: (oc) => sphere(oc, { x: 20, y: 20, z: 20 }),
  spheroid: (oc) => sphere(oc, { x: 20, y: 20, z: 40 }),
  cone: (oc) => cone(oc, 20, 10, 15),
  torus: (oc) => torus(oc, 40, 10),
  wedge: (oc) => wedge(oc, { x: 20, y: 10, z: 10 }),
  placed: (oc) => place(oc, box(oc, { x: 20, y: 10, z: 5 }), { position: { x: 5, y: -3, z: 2 }, rotation: { x: 30, y: 0, z: 45 } }),
  join: (oc) => boolean(oc, "join", box(oc, { x: 20, y: 20, z: 20 }), [place(oc, cylinder(oc, { x: 10, y: 10, z: 30 }), { position: { x: 10, y: 0, z: 0 } })]),
  cut: (oc) => boolean(oc, "cut", box(oc, { x: 20, y: 20, z: 20 }), [cylinder(oc, { x: 10, y: 10, z: 30 })]),
  intersect: (oc) => boolean(oc, "intersect", box(oc, { x: 20, y: 20, z: 20 }), [sphere(oc, { x: 24, y: 24, z: 24 })]),
  fillet: (oc) => fillet(oc, box(oc, { x: 20, y: 20, z: 20 }), [0, 1, 2, 3], 3),
  chamfer: (oc) => chamfer(oc, box(oc, { x: 20, y: 20, z: 20 }), [0, 1, 2, 3], 2),
  shell: (oc) => shell(oc, box(oc, { x: 20, y: 20, z: 20 }), [0], 2),
  // Extrude (#61): a sketch's closed shapes pushed along its normal.
  "extrude-rect": (oc) => prismOf(oc, { frame: XY, profiles: [{ outer: rect(30, 20), holes: [], area: 600 }], from: 0, to: 10 }),
  "extrude-ring": (oc) =>
    prismOf(oc, {
      frame: XY,
      profiles: [{ outer: [{ kind: "circle", c: [0, 0], r: 10 }], holes: [[{ kind: "circle", c: [0, 0], r: 4 }]], area: 0 }],
      from: 0,
      to: 5,
    }),
  "extrude-arc": (oc) =>
    prismOf(oc, {
      frame: { origin: [0, 0, 0], x: [1, 0, 0], normal: [0, -1, 0] },
      profiles: [
        {
          outer: [
            { kind: "line", a: [-10, 0], b: [10, 0] },
            { kind: "arc", a: [10, 0], m: [0, 10], b: [-10, 0] },
          ],
          holes: [],
          area: 0,
        },
      ],
      from: -4,
      to: 4,
    }),
  // Finishes (#67, #68): every edge of a cube rounded; a tray with a 1.2 mm wall; a shell grown outward.
  "fillet-all": (oc) => fillet(oc, box(oc, { x: 20, y: 20, z: 20 }), [...Array(12).keys()], 2),
  // A rim whose corners OpenCascade cannot close on its own: a 1 mm disc on an octagon whose corners touch the rim.
  // Edge 15 is one of the eight arcs under the disc; the round runs right round and out over the corners.
  "fillet-rim-on-octagon": (oc) => fillet(oc, discOnOctagon(oc), [15], 0.5),
  "chamfer-rim-on-octagon": (oc) => chamfer(oc, discOnOctagon(oc), [15], 0.5),
  "join-cog-on-flat": cogOnFlat,
  "chamfer-cog-on-flat": (oc) => {
    const s = cogOnFlat(oc);
    return chamfer(oc, s, [cogTopEdge(oc, s)], 1);
  },
  // All four at once: Kev's chamfer on the stud failed again on 12 November (an out-of-date app, not the kernel).
  "chamfer-cog-top-edges": (oc) => {
    const s = cogOnFlat(oc);
    return chamfer(oc, s, cogTopEdges(oc, s), 1);
  },
  "chamfer-all": (oc) => chamfer(oc, box(oc, { x: 20, y: 20, z: 20 }), [...Array(12).keys()], 1),
  tray: (oc) => shell(oc, fillet(oc, box(oc, { x: 40, y: 30, z: 15 }), [...Array(12).keys()], 3), [], 1.2),
  "hollow-sphere": (oc) => shell(oc, sphere(oc, { x: 20, y: 20, z: 20 }), [], 1),
  "shell-outside": (oc) => shell(oc, box(oc, { x: 20, y: 20, z: 20 }), [5], 2, true),
  // Revolve (#62): a 10 × 30 mm rectangle beside the Z axis, a full turn and a quarter; a groove cut into a cylinder.
  "revolve-full": (oc) => revolveOf(oc, { frame: XZ, profiles: [{ outer: rectAt(5, 0, 10, 30), holes: [], area: 300 }], axis: Z_AXIS, angle: 360 }),
  "revolve-quarter": (oc) => revolveOf(oc, { frame: XZ, profiles: [{ outer: rectAt(5, 0, 10, 30), holes: [], area: 300 }], axis: Z_AXIS, angle: 90 }),
  "revolve-groove": (oc) =>
    boolean(oc, "cut", cylinder(oc, { x: 20, y: 20, z: 30 }), [
      revolveOf(oc, { frame: XZ, profiles: [{ outer: rectAt(8, 10, 4, 4), holes: [], area: 16 }], axis: Z_AXIS, angle: 360 }),
    ]),
  // Revolve round an axis 10 mm off the sketch's plane (a construction axis or an edge above it).
  "revolve-offset-axis": (oc) =>
    revolveOf(oc, { frame: XZ, profiles: [{ outer: rectAt(5, 0, 10, 30), holes: [], area: 300 }], axis: { ...Z_AXIS, offset: 10 }, angle: 360 }),
  // Ellipses (#401): a 20 × 8 mm ellipse turned 30° and pushed up 5 mm; one taller than wide with a hole through it;
  // half of one 8 wide and 20 tall turned round the Z axis into an egg.
  "extrude-ellipse": (oc) =>
    prismOf(oc, { frame: XY, profiles: [{ outer: [{ kind: "ellipse", c: [0, 0], r1: 10, r2: 4, rot: Math.PI / 6 }], holes: [], area: 0 }], from: 0, to: 5 }),
  "extrude-ellipse-tall": (oc) =>
    prismOf(oc, {
      frame: XY,
      profiles: [{ outer: [{ kind: "ellipse", c: [0, 0], r1: 3, r2: 8, rot: 0 }], holes: [[{ kind: "circle", c: [0, 0], r: 1 }]], area: 0 }],
      from: 0,
      to: 5,
    }),
  "revolve-half-ellipse": (oc) =>
    revolveOf(oc, {
      frame: XZ,
      profiles: [
        {
          outer: [
            { kind: "ellipse", c: [0, 15], r1: 10, r2: 4, rot: Math.PI / 2, t: [Math.PI, 2 * Math.PI] },
            { kind: "line", a: [0, 25], b: [0, 5] },
          ],
          holes: [],
          area: 0,
        },
      ],
      axis: Z_AXIS,
      angle: 360,
    }),
  // Splines (#269): a closed 5-point spline pushed up 5 mm (one smooth side face); a vase, an open spline closed by
  // the axis and turned round it.
  "extrude-spline": (oc) =>
    prismOf(oc, {
      frame: XY,
      profiles: [
        {
          outer: [
            splineSeg(
              splinePieces(
                fitSpline(
                  [
                    [10, 0],
                    [3, 9],
                    [-8, 6],
                    [-8, -6],
                    [3, -9],
                  ],
                  true,
                ),
              ),
            ),
          ],
          holes: [],
          area: 0,
        },
      ],
      from: 0,
      to: 5,
    }),
  "revolve-spline-vase": (oc) =>
    revolveOf(oc, {
      frame: XZ,
      profiles: [
        {
          outer: [
            splineSeg(
              splinePieces(
                fitSpline([
                  [0, 0],
                  [8, 4],
                  [5, 14],
                  [7, 22],
                  [0, 30],
                ]),
              ),
            ),
            { kind: "line", a: [0, 30], b: [0, 0] },
          ],
          holes: [],
          area: 0,
        },
      ],
      axis: Z_AXIS,
      angle: 360,
    }),
  // Extrude's taper (#402): a 20 mm square 10 mm up, leaning in 10° (a frustum); out 10° both ways from the middle; a
  // ring whose bore opens as its outside closes in.
  "extrude-taper": (oc) => prismOf(oc, { frame: XY, profiles: [square(20)], from: 0, to: 10, taper: 10 }),
  "extrude-taper-both": (oc) => prismOf(oc, { frame: XY, profiles: [square(20)], from: -5, to: 5, base: 0, taper: -10 }),
  "extrude-taper-ring": (oc) =>
    prismOf(oc, {
      frame: XY,
      profiles: [{ outer: [{ kind: "circle", c: [0, 0], r: 10 }], holes: [[{ kind: "circle", c: [0, 0], r: 4 }]], area: 0 }],
      from: 0,
      to: 10,
      taper: 5,
    }),
  // Extrude's Thin option (#1061): a 2 mm wall inside a 20 mm square, a 1 mm wall centred on a slot's outline, and a
  // plate with a hole walled outside, so the hole gets a ring of its own.
  "extrude-thin-square": (oc) => prismOf(oc, { frame: XY, profiles: thinned([square(20)], 2, "inside"), from: 0, to: 10 }),
  "extrude-thin-slot": (oc) =>
    prismOf(oc, {
      frame: XY,
      profiles: thinned(
        [
          {
            outer: [
              { kind: "line", a: [0, 0], b: [20, 0] },
              { kind: "arc", a: [20, 0], m: [25, 5], b: [20, 10] },
              { kind: "line", a: [20, 10], b: [0, 10] },
              { kind: "arc", a: [0, 10], m: [-5, 5], b: [0, 0] },
            ],
            holes: [],
            area: 0,
          },
        ],
        1,
        "centre",
      ),
      from: 0,
      to: 5,
    }),
  "extrude-thin-holed": (oc) =>
    prismOf(oc, {
      frame: XY,
      profiles: thinned([{ ...square(20), holes: [[{ kind: "circle", c: [0, 0], r: 4 }]] }], 1.5, "outside"),
      from: 0,
      to: 8,
    }),
  // Thin along open lines (#1061): an L of a line and an arc, the wall on its left, 1.5 mm thick, square at both ends.
  "extrude-thin-lines": (oc) => {
    const run: ProfileSeg[] = [
      { kind: "line", a: [0, 0], b: [20, 0] },
      { kind: "arc", a: [20, 0], m: [20 + 10 * Math.SQRT1_2, 10 - 10 * Math.SQRT1_2], b: [30, 10] },
    ];
    const walls = thinLines(run, { thickness: 1.5, side: "inside" });
    if (typeof walls === "string") throw new Error(walls);
    return prismOf(oc, { frame: XY, profiles: walls, from: 0, to: 6 });
  },
  // Loft (#399): a 20 mm square to a 10 mm one 10 mm above, straight sides (a frustum); a square to a circle, smooth;
  // a square tube to a smaller one; three shapes; a loft cut through a block.
  "loft-frustum": (oc) =>
    loftOf(oc, {
      ruled: true,
      sections: [
        { frame: XY, profile: square(20) },
        { frame: XYat(10), profile: square(10) },
      ],
    }),
  "loft-square-to-circle": (oc) =>
    loftOf(oc, {
      sections: [
        { frame: XY, profile: square(20) },
        { frame: XYat(20), profile: { outer: [{ kind: "circle", c: [0, 0], r: 6 }], holes: [], area: 0 } },
      ],
    }),
  "loft-tube": (oc) =>
    loftOf(oc, {
      ruled: true,
      sections: [
        { frame: XY, profile: { ...square(20), holes: [centred(16)] } },
        { frame: XYat(15), profile: { ...square(12), holes: [centred(8)] } },
      ],
    }),
  "loft-three": (oc) =>
    loftOf(oc, {
      sections: [
        { frame: XY, profile: square(20) },
        { frame: XYat(10), profile: square(8) },
        { frame: XYat(20), profile: square(16) },
      ],
    }),
  "loft-cut": (oc) =>
    boolean(oc, "cut", box(oc, { x: 30, y: 30, z: 20 }), [
      loftOf(oc, {
        ruled: true,
        sections: [
          { frame: XYat(5), profile: square(10) },
          { frame: XYat(20), profile: square(20) },
        ],
      }),
    ]),
  // Sweep (#400): a 4 mm tube with a 2 mm bore along a line, a quarter bend and a line; a 6 mm square round a 30 mm
  // ring; a channel swept along a straight path cut into a block.
  "sweep-bent-tube": (oc) =>
    sweepOf(oc, {
      frame: YZ,
      profiles: [{ outer: [{ kind: "circle", c: [0, 0], r: 2 }], holes: [[{ kind: "circle", c: [0, 0], r: 1 }]], area: 0 }],
      path: {
        frame: XY,
        segs: [
          { kind: "line", a: [0, 0], b: [20, 0] },
          { kind: "arc", a: [20, 0], m: [20 + 10 * Math.SQRT1_2, 10 - 10 * Math.SQRT1_2], b: [30, 10] },
          { kind: "line", a: [30, 10], b: [30, 30] },
        ],
      },
    }),
  "sweep-ring": (oc) =>
    sweepOf(oc, {
      frame: XZ,
      profiles: [{ outer: rectAt(12, -3, 6, 6), holes: [], area: 36 }],
      path: { frame: XY, segs: [{ kind: "circle", c: [0, 0], r: 15 }] },
    }),
  "sweep-cut": (oc) =>
    boolean(oc, "cut", box(oc, { x: 30, y: 30, z: 10 }), [
      sweepOf(oc, {
        frame: { ...YZ, origin: [-20, 0, 0] },
        profiles: [{ outer: rectAt(-3, 7, 6, 6), holes: [], area: 36 }],
        path: { frame: XY, segs: [{ kind: "line", a: [-20, 0], b: [20, 0] }] },
      }),
    ]),
  // Coil (#1073): Fusion's sample spring (20 mm across, 3 turns over 15 mm, a 2 mm round wire), a left-handed square
  // wire, and a 10 mm coil cut into the top of a 40 × 30 × 10 mm block.
  "coil-spring": (oc) => coilOf(oc, { frame: XY, diameter: 20, turns: 3, height: 15, section: "circle", size: 2, hand: "right" }),
  "coil-square-left": (oc) => coilOf(oc, { frame: XY, diameter: 16, turns: 2.5, height: 12, section: "square", size: 2, hand: "left" }),
  "coil-cut": (oc) =>
    boolean(oc, "cut", box(oc, { x: 40, y: 30, z: 10 }), [
      coilOf(oc, { frame: { ...XY, origin: [0, 0, 1] }, diameter: 10, turns: 2, height: 8, section: "circle", size: 2, hand: "right" }),
    ]),
  // Sweep and Loft as surfaces (#870): the walls of a square swept round a ring, and the skin from a square up to a
  // circle, each with no ends.
  "sweep-surface-ring": (oc) =>
    sweepOf(oc, {
      frame: XZ,
      profiles: [{ outer: rectAt(12, -3, 6, 6), holes: [], area: 36 }],
      path: { frame: XY, segs: [{ kind: "circle", c: [0, 0], r: 15 }] },
      surface: true,
    }),
  "loft-surface-square-to-circle": (oc) =>
    loftOf(oc, {
      surface: true,
      sections: [
        { frame: XY, profile: square(20) },
        { frame: XYat(20), profile: { outer: [{ kind: "circle", c: [0, 0], r: 6 }], holes: [], area: 0 } },
      ],
    }),
  // Split body (#406): a 20 mm box split by a plane through the Y axis at 30° from upright; the front half and the back.
  "split-30-front": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const n = { x: Math.cos(Math.PI / 6), y: 0, z: Math.sin(Math.PI / 6) };
    return boolean(oc, "intersect", b, [frontOf(oc, b, { origin: { x: 0, y: 0, z: 0 }, normal: n })]);
  },
  "split-30-back": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const n = { x: Math.cos(Math.PI / 6), y: 0, z: Math.sin(Math.PI / 6) };
    return boolean(oc, "cut", b, [frontOf(oc, b, { origin: { x: 0, y: 0, z: 0 }, normal: n })]);
  },
  // Push/pull (#65): the top of a 20 mm box out 5 mm, and in 5 mm.
  "pushpull-out": (oc) => pushPull(oc, box(oc, { x: 20, y: 20, z: 20 }), 5, 5),
  "pushpull-in": (oc) => pushPull(oc, box(oc, { x: 20, y: 20, z: 20 }), 5, -5),
  // Offset face (#264): a wedge's slope out 2 mm, its bottom, back and ends stretched to meet it; and a 5 mm hole's
  // wall in 0.2 mm, loosening it to 5.4 mm.
  "offset-face-wedge": (oc) => {
    const w = wedge(oc, { x: 20, y: 10, z: 10 });
    return offsetFaces(oc, w, [faceToward(oc, w, [1, 0, 2])], 2);
  },
  "offset-face-hole": (oc) => {
    const plate = boolean(oc, "cut", box(oc, { x: 20, y: 20, z: 5 }), [cylinder(oc, { x: 5, y: 5, z: 5 })]);
    return offsetFaces(oc, plate, [faceToward(oc, plate, "round")], -0.2);
  },
  // Surfaces (#842). Offset surface: a box's top and one side as a sheet 2 mm outside them, mitred at the corner.
  // Thicken: that corner sheet as a 2 mm wall, and a cylinder's round wall as a 1 mm tube.
  "surface-offset-corner": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    return sheetOf(oc, b, [faceToward(oc, b, [0, 0, 1]), faceToward(oc, b, [1, 0, 0])], 2);
  },
  "thicken-corner": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    return thicken(oc, sheetOf(oc, b, [faceToward(oc, b, [0, 0, 1]), faceToward(oc, b, [1, 0, 0])], 0), 2, "out");
  },
  "thicken-tube": (oc) => {
    const c = cylinder(oc, { x: 10, y: 10, z: 20 });
    return thicken(oc, sheetOf(oc, c, [faceToward(oc, c, "round")], 0), 1, "in");
  },
  // Extrude and Revolve as surfaces (#870): a box's four walls with no ends, and a quarter turn of a rectangle without
  // its two flat ends.
  "extrude-surface": (oc) => uncapped(oc, box(oc, { x: 20, y: 10, z: 30 }), { across: [0, 0, 1] }),
  "revolve-surface-quarter": (oc) => {
    const spec = { frame: XZ, profiles: [{ outer: rectAt(5, 0, 10, 30), holes: [], area: 300 }], axis: Z_AXIS, angle: 90 };
    return uncapped(oc, revolveOf(oc, spec), { round: revolveAxis(spec) });
  },
  // Surfaces along open lines (Fusion's sheet extrude and revolve): an L of two lines and a quarter arc pushed up 10 mm,
  // and a line and an arc turned half way round Z.
  "extrude-surface-open-lines": (oc) =>
    prismOf(oc, {
      frame: XY,
      profiles: [],
      from: 0,
      to: 10,
      open: [
        { kind: "line", a: [0, 0], b: [20, 0] },
        { kind: "arc", a: [20, 0], m: [20 + 5 * Math.SQRT1_2, 5 - 5 * Math.SQRT1_2], b: [25, 5] },
        { kind: "line", a: [25, 5], b: [25, 20] },
      ],
    }),
  "revolve-surface-open-lines": (oc) =>
    revolveOf(oc, {
      frame: XZ,
      profiles: [],
      axis: Z_AXIS,
      angle: 180,
      open: [
        { kind: "line", a: [5, 0], b: [10, 0] },
        { kind: "arc", a: [10, 0], m: [10 + 5 * Math.SQRT1_2, 5 - 5 * Math.SQRT1_2], b: [15, 5] },
      ],
    }),
  // Patch (#871) and Stitch (#880): a box with its top and one side off, the gap over the corner filled with a smooth
  // face, and the box with only its top off, patched flat and stitched back into a solid.
  "patch-corner": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const open = withoutFaces(oc, b, [faceToward(oc, b, [0, 0, 1]), faceToward(oc, b, [1, 0, 0])]);
    return patch(oc, open, [rimEdge(oc, open)]);
  },
  "stitch-box": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const open = withoutFaces(oc, b, [faceToward(oc, b, [0, 0, 1])]);
    return stitch(oc, open, patch(oc, open, [rimEdge(oc, open)]));
  },
  // Trim (#877): an open box cut by a cylinder standing through its floor, the disc inside the cylinder taken away.
  // Extend (#879): a tube's wall carried 5 mm on past its top rim, following its curve.
  "trim-open-box": (oc) => {
    const b = box(oc, { x: 30, y: 30, z: 10 });
    const open = withoutFaces(oc, b, [faceToward(oc, b, [0, 0, 1])]);
    const tool = place(oc, cylinder(oc, { x: 10, y: 10, z: 20 }), { position: { x: 0, y: 0, z: -10 } });
    return trim(oc, open, tool, [[0, 0, 0]]);
  },
  // Untrim (#878) and Merge faces (#881): the same open box, its floor made whole again from one edge of the hole;
  // and a box's top cut in three by a bar, merged back into one face.
  "untrim-open-box": (oc) => {
    const b = box(oc, { x: 30, y: 30, z: 10 });
    const open = withoutFaces(oc, b, [faceToward(oc, b, [0, 0, 1])]);
    const cut = trim(oc, open, place(oc, cylinder(oc, { x: 10, y: 10, z: 20 }), { position: { x: 0, y: 0, z: -10 } }), [[0, 0, 0]]);
    const round = openEdges(oc, cut).find((e) => boundingBox(oc, e).max[2] < 1)!;
    return untrim(oc, cut, [elements(oc, cut, "edge").findIndex((e) => e.IsSame(round))]);
  },
  "merge-faces-top": (oc) => {
    const b = box(oc, { x: 40, y: 20, z: 20 });
    const top = sheetOf(oc, b, [faceToward(oc, b, [0, 0, 1])], 0);
    return mergeFaces(oc, trim(oc, top, place(oc, box(oc, { x: 10, y: 60, z: 60 }), { position: { x: 0, y: 0, z: -10 } })));
  },
  // Ruled surface (#872): a 4 mm flange out round the top rim of a tube, leaning 30° upwards. Fillet on a surface
  // (#883): an open box with its four upright corners rounded 3 mm.
  "ruled-flange": (oc) => {
    const c = cylinder(oc, { x: 20, y: 20, z: 30 });
    const rim = elements(oc, c, "edge").findIndex((e) => {
      const b = boundingBox(oc, e);
      return b.min[2] > 29 && b.max[0] - b.min[0] > 1;
    });
    return ruledFrom(oc, c, [rim], 4, "tangent", 30);
  },
  // Split body with a surface (#882): a 40 × 20 × 20 block split along a 16 mm tube's wall, the part outside it kept;
  // and the block's top, as a surface, split along a flat surface that stops short and is extended to reach.
  "split-along-tube": (oc) => {
    const wall = place(oc, uncapped(oc, cylinder(oc, { x: 16, y: 16, z: 40 }), { across: [0, 0, 1] }), { position: { x: 0, y: 0, z: -10 } });
    return splitBy(oc, box(oc, { x: 40, y: 20, z: 20 }), wall, "front");
  },
  "split-surface-extended": (oc) => {
    const b = box(oc, { x: 40, y: 20, z: 20 });
    const top = sheetOf(oc, b, [faceToward(oc, b, [0, 0, 1])], 0);
    const side = box(oc, { x: 10, y: 6, z: 6 });
    const wall = place(oc, sheetOf(oc, side, [faceToward(oc, side, [1, 0, 0])], 0), { position: { x: 0, y: 0, z: 17 } });
    return splitBy(oc, top, wall, "back", true);
  },
  // Boundary fill (#875): a 20 mm tube's wall and flat surfaces at 0, 10 and 30 mm close off two spaces; the lower
  // one is left empty, so the body is the 20 mm tall cylinder above it.
  "boundary-fill-tube": (oc) => {
    const flat = (z: number) => place(oc, sheetOf(oc, box(oc, { x: 40, y: 40, z: 1 }), [5], 0), { position: { x: 0, y: 0, z: z - 1 } });
    const wall = place(oc, uncapped(oc, cylinder(oc, { x: 20, y: 20, z: 40 }), { across: [0, 0, 1] }), { position: { x: 0, y: 0, z: -5 } });
    return boundaryFill(oc, [wall, flat(0), flat(10), flat(30)], [[0, 0, 5]]);
  },
  // Delete face (#884): a filleted corner made sharp again, and a boss taken off a box, the faces beside them grown
  // to close the gap.
  "delete-face-fillet": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const corner = elements(oc, b, "edge").findIndex((e) => {
      const q = boundingBox(oc, e);
      return q.max[2] - q.min[2] > 15 && q.min[0] > 9.9 && q.min[1] > 9.9;
    });
    const f = fillet(oc, b, [corner], 3);
    const flat = (q: ReturnType<typeof boundingBox>) => [0, 1, 2].some((i) => q.max[i]! - q.min[i]! < 0.01);
    return deleteFaces(
      oc,
      f,
      elements(oc, f, "face").flatMap((x, i) => (flat(boundingBox(oc, x)) ? [] : [i])),
    );
  },
  "delete-face-boss": (oc) => {
    const post = place(oc, cylinder(oc, { x: 8, y: 8, z: 10 }), { position: { x: 0, y: 0, z: 20 } });
    const b = boolean(oc, "join", box(oc, { x: 20, y: 20, z: 20 }), [post]);
    return deleteFaces(
      oc,
      b,
      elements(oc, b, "face").flatMap((x, i) => (boundingBox(oc, x).max[2] > 20.01 ? [i] : [])),
    );
  },
  // Erase and fill (#891): a post on a box erased, and the round gap it leaves in the top filled flat.
  "erase-fill-boss": (oc) => {
    const post = place(oc, cylinder(oc, { x: 8, y: 8, z: 10 }), { position: { x: 0, y: 0, z: 20 } });
    const b = boolean(oc, "join", box(oc, { x: 20, y: 20, z: 20 }), [post]);
    return eraseAndFill(
      oc,
      b,
      elements(oc, b, "face").flatMap((x, i) => (boundingBox(oc, x).max[2] > 20.01 ? [i] : [])),
    );
  },
  // Close holes (#864): a box with its top and one side taken off has one bent rim; a fan of triangles closes it.
  "close-holes-bent": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const off = elements(oc, b, "face").flatMap((x, i) => {
      const q = boundingBox(oc, x);
      return q.min[2] > 9.99 || q.min[0] > 9.99 ? [i] : [];
    });
    return closeHoles(oc, withoutFaces(oc, b, off)).shape;
  },
  // Reduce (#888): a 20 mm ball's mesh thinned to a quarter of its triangles and sewn back into a solid.
  "reduce-ball": (oc) => meshSolid(oc, meshTools.reduce(triangles(oc, sphere(oc, { x: 20, y: 20, z: 20 }), 0.05), 0.25)).shape,
  // Combine on triangles (#892): a 20 mm ball's mesh with the corner of a box's mesh cut out of it, built into a solid
  // of flat faces without sewing.
  "mesh-cut-ball": (oc) => {
    const snap = (t: Float32Array) => t.map((v) => Math.round(v * 1e4) / 1e4);
    const ball = cornerMesh(snap(triangles(oc, sphere(oc, { x: 20, y: 20, z: 20 }), 0.05)));
    const corner = cornerMesh(snap(triangles(oc, place(oc, box(oc, { x: 20, y: 20, z: 20 }), { position: { x: 10, y: 10, z: 10 } }), 0.05)));
    return skinShape(oc, skinOf(meshCombine("cut", ball, [corner]))).shape;
  },
  // Join pieces (#866): a 20 mm ball's mesh and a box's mesh through its side, saved as one mesh, made one skin.
  "join-pieces-ball-box": (oc) => {
    const snap = (t: Float32Array) => t.map((v) => Math.round(v * 1e4) / 1e4);
    const ball = snap(triangles(oc, sphere(oc, { x: 20, y: 20, z: 20 }), 0.05));
    const peg = snap(triangles(oc, place(oc, box(oc, { x: 30, y: 6, z: 6 }), { position: { x: 10, y: 0, z: 7 } }), 0.05));
    const both = new Float32Array(ball.length + peg.length);
    both.set(ball);
    both.set(peg, ball.length);
    return skinShape(oc, skinOf(uniteMesh(meshCombine, both).triangles)).shape;
  },
  // Close holes, smooth (#864): a 20 mm ball's mesh with its top 3 mm taken off, closed with a patch that carries on
  // the curve of the ball.
  "close-holes-smooth-ball": (oc) => {
    const ball = triangles(oc, sphere(oc, { x: 20, y: 20, z: 20 }), 0.05).map((v) => Math.round(v * 1e4) / 1e4);
    let top = -Infinity;
    for (let i = 2; i < ball.length; i += 3) top = Math.max(top, ball[i]!);
    const kept: number[] = [];
    for (let t = 0; t < ball.length; t += 9)
      if (Math.min(ball[t + 2]!, ball[t + 5]!, ball[t + 8]!) <= top - 3) for (let k = 0; k < 9; k++) kept.push(ball[t + k]!);
    return skinShape(oc, skinOf(closeMeshHoles(Float32Array.from(kept), undefined, true).triangles)).shape;
  },
  // Tessellate (#896): a 20 mm can as a mesh within 0.1 mm of it, sewn into a solid of flat faces.
  "tessellate-can": (oc) =>
    meshSolid(
      oc,
      triangles(oc, cylinder(oc, { x: 20, y: 20, z: 20 }), 0.1, 1).map((v) => Math.round(v * 1e4) / 1e4),
    ).shape,
  // Weld (#865): a 10 mm cube saved face by face, each 0.004 mm short of the edges, welded at 0.02 mm and sewn shut.
  "weld-loose-cube": (oc) => {
    const out: number[] = [];
    for (const [n, u, v] of [
      [0, 1, 2],
      [1, 2, 0],
      [2, 0, 1],
    ] as const)
      for (const side of [0, 10]) {
        const p = (a: number, b: number) => {
          const q = [0, 0, 0];
          q[n] = side;
          q[u] = a ? 9.996 : 0.004;
          q[v] = b ? 9.996 : 0.004;
          return q;
        };
        const quad = [p(0, 0), p(1, 0), p(1, 1), p(0, 1)];
        for (const i of side ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) out.push(...quad[i]!);
      }
    return meshSolid(oc, meshTools.weld(Float32Array.from(out), 0.02).triangles).shape;
  },
  // Scale (#894): a 1 mm cube's mesh made 25.4 times the size, as for a part drawn in inches, and sewn back.
  "scale-inch-cube": (oc) => {
    const c = (i: number) => [i & 1 ? 1 : 0, i & 2 ? 1 : 0, i & 4 ? 1 : 0];
    const out: number[] = [];
    for (const q of [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ])
      for (const i of [0, 1, 2, 0, 2, 3]) out.push(...c(q[i]!));
    return meshSolid(oc, meshTools.scale(Float32Array.from(out), 25.4).triangles).shape;
  },
  // Remesh (#889): a 20 x 4 x 4 mm box of 12 long thin triangles rebuilt with 2 mm edges and sewn back: the same box.
  "remesh-thin-box": (oc) => {
    const c = (i: number) => [i & 1 ? 20 : 0, i & 2 ? 4 : 0, i & 4 ? 4 : 0];
    const out: number[] = [];
    for (const q of [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ])
      for (const i of [0, 1, 2, 0, 2, 3]) out.push(...c(q[i]!));
    return meshSolid(oc, meshTools.remesh(Float32Array.from(out), 2).triangles).shape;
  },
  // Smooth (#890): a 20 mm ball's mesh smoothed at full strength and sewn back: the same triangles, the same size.
  "smooth-ball": (oc) => meshSolid(oc, meshTools.smooth(triangles(oc, sphere(oc, { x: 20, y: 20, z: 20 }), 0.05), 100).triangles).shape,
  // Remove loose bits (#865): a cube sewn from triangles with a 0.1 mm speck beside it; the speck goes, a solid is left.
  "remove-loose-speck": (oc) => {
    const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
    const cube = [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
    const p = [
      [20, 0, 0],
      [20.1, 0, 0],
      [20, 0.1, 0],
      [20, 0, 0.1],
    ];
    const speck = [
      [0, 2, 1],
      [0, 1, 3],
      [1, 2, 3],
      [0, 3, 2],
    ].flatMap((t) => t.flatMap((i) => p[i]!));
    return removeLoose(oc, meshSolid(oc, Float32Array.from([...cube, ...speck])).shape).shape;
  },
  // Plane cut (#887): a 10 mm cube sewn from triangles with its top left out, cut at 4 mm: the lower part, open on top.
  "split-open-mesh": (oc) => {
    const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
    const soup = [
      [0, 2, 3, 1],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
    return splitAlong(oc, meshSolid(oc, Float32Array.from(soup)).shape, { origin: { x: 0, y: 0, z: 4 }, normal: { x: 0, y: 0, z: 1 } }, "back");
  },
  // Separate (#893): three cubes sewn from one mesh, 3, 10 and 6 mm; the second biggest piece is the 6 mm one.
  "separate-second-piece": (oc) => {
    const cube = (size: number, x: number) => {
      const c = (i: number) => [x + (i & 1 ? size : 0), i & 2 ? size : 0, i & 4 ? size : 0];
      return [
        [0, 2, 3, 1],
        [4, 5, 7, 6],
        [0, 1, 5, 4],
        [2, 6, 7, 3],
        [0, 4, 6, 2],
        [1, 3, 7, 5],
      ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
    };
    return pieceOf(oc, meshSolid(oc, Float32Array.from([...cube(3, 0), ...cube(10, 10), ...cube(6, 30)])).shape, 1);
  },
  // Replace face (#884): a box's top gives way to the crest of a tube lying across it, 40 mm wide with its axis
  // 10 mm above the floor, so the sides grow up to meet it.
  "replace-face-tube": (oc) => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const tube = place(oc, uncapped(oc, cylinder(oc, { x: 40, y: 40, z: 60 }), { across: [0, 0, 1] }), {
      position: { x: 0, y: 30, z: 10 },
      rotation: { x: 90, y: 0, z: 0 },
    });
    return replaceFaces(oc, b, [faceToward(oc, b, [0, 0, 1])], tube);
  },
  "fillet-open-box": (oc) => {
    const b = box(oc, { x: 30, y: 30, z: 10 });
    const open = withoutFaces(oc, b, [faceToward(oc, b, [0, 0, 1])]);
    const upright = elements(oc, open, "edge")
      .map((e, i) => ({ i, b: boundingBox(oc, e) }))
      .filter((e) => e.b.max[2] - e.b.min[2] > 9)
      .map((e) => e.i);
    return fillet(oc, open, upright, 3);
  },
  "chamfer-open-box": (oc) => {
    const b = box(oc, { x: 30, y: 30, z: 10 });
    const open = withoutFaces(oc, b, [faceToward(oc, b, [0, 0, 1])]);
    const upright = elements(oc, open, "edge")
      .map((e, i) => ({ i, b: boundingBox(oc, e) }))
      .filter((e) => e.b.max[2] - e.b.min[2] > 9)
      .map((e) => e.i);
    return chamfer(oc, open, upright, 3);
  },
  "extend-tube": (oc) => {
    const c = cylinder(oc, { x: 20, y: 20, z: 30 });
    const wall = withoutFaces(oc, c, [faceToward(oc, c, [0, 0, 1]), faceToward(oc, c, [0, 0, -1])]);
    return extend(oc, wall, [rimEdge(oc, wall)], 5, "natural");
  },
  // Holes (#70), into the top of a plate.
  "hole-m3-plate": (oc) => holes(oc, box(oc, { x: 20, y: 20, z: 5 }), holeOn(5, { size: "M3", fit: "printed", head: "none", depth: null })),
  "hole-m3-countersunk": (oc) => holes(oc, box(oc, { x: 20, y: 20, z: 5 }), holeOn(5, { size: "M3", fit: "printed", head: "countersink", depth: null })),
  // A custom counterbore (#404): Ø8 through a 13 mm plate, Ø15 4 mm deep, as the Corner Tie's.
  "hole-custom-counterbore": (oc) =>
    holes(
      oc,
      box(oc, { x: 30, y: 30, z: 13 }),
      holeOn(13, { size: "custom", diameter: 8, fit: "normal", head: "counterbore", headSize: { diameter: 15, depth: 4 }, depth: null }),
    ),
  "hole-m10-countersunk": (oc) => holes(oc, box(oc, { x: 40, y: 40, z: 12 }), holeOn(12, { size: "M10", fit: "normal", head: "countersink", depth: null })),
  "hole-m4-counterbore": (oc) => holes(oc, box(oc, { x: 20, y: 20, z: 10 }), holeOn(10, { size: "M4", fit: "printed", head: "counterbore", depth: 6 })),
  // Group (#66): a box with two hole cylinders is the box less both.
  group: (oc) =>
    boolean(oc, "cut", box(oc, { x: 40, y: 20, z: 10 }), [
      place(oc, cylinder(oc, { x: 6, y: 6, z: 10 }), { position: { x: -10, y: 0, z: 0 } }),
      place(oc, cylinder(oc, { x: 6, y: 6, z: 10 }), { position: { x: 10, y: 0, z: 0 } }),
    ]),
  // Cut with a fit (#183): a 10 mm cube and a 6 mm peg cut out of a plate with a 0.25 mm sliding gap.
  "fit-cube-sliding": (oc) =>
    boolean(oc, "cut", box(oc, { x: 30, y: 30, z: 10 }), [grow(oc, place(oc, box(oc, { x: 10, y: 10, z: 10 }), { position: { x: 0, y: 0, z: 5 } }), 0.25)]),
  "fit-peg-sliding": (oc) => boolean(oc, "cut", box(oc, { x: 20, y: 20, z: 10 }), [grow(oc, cylinder(oc, { x: 6, y: 6, z: 20 }), 0.25)]),
  // Catalogue parts (#186): a servo's blocks joined, and a bearing with its bore taken out.
  "catalogue-sg90": (oc) => catalogueShape(oc, cataloguePart("sg90")!),
  "catalogue-608": (oc) => catalogueShape(oc, cataloguePart("608")!),
  // Insert model (#482): another model's body, turned and moved into this one, then joined to a body here.
  "model-inserted-joined": (oc) => insertedModel(oc),
  // Cut pocket (#188): an SG90's pocket at a sliding fit and its M2 holes through a 5 mm plate; a Pico's four holes.
  "pocket-sg90-plate": (oc) => pocketIn(oc, "sg90"),
  "pocket-pico-holes": (oc) => pocketIn(oc, "pico"),
  // Mounting features (#189): M2.5 standoffs on a Pi's 58 × 49 mm pattern, through and with inserts; a cross horn.
  "standoffs-pi-through": (oc) => mountOn(oc, { points: rectPattern(58, 49), size: "M2.5", height: 6, outer: 6 }),
  "standoffs-pi-insert": (oc) => mountOn(oc, { points: rectPattern(58, 49), size: "M2.5", height: 6, outer: 6, hole: "insert" }),
  "horn-cross": (oc) => mountOn(oc, { kind: "horn", horn: "cross", size: "M2" }),
  "gear-20t-m1": (oc) => gearOf(oc),
  "gear-12t-shifted-dflat-hub": (oc) =>
    gearOf(oc, {
      gear: { ...GEAR_DEFAULTS, teeth: 12, module: 1.5, shift: 0.3 },
      bore: { kind: "dflat", diameter: 5, flat: 2 },
      hub: { diameter: 10, length: 4 },
    }),
  "rack-m1-60": (oc) => gearOf(oc, { form: "rack", rack: { length: 60, height: 5 }, bore: { kind: "none", diameter: 0 } }),
  "gt2-20t-flanged": (oc) => gearOf(oc, { form: "gt2", gear: { ...GEAR_DEFAULTS, teeth: 20 }, width: 7, flanges: true }),
  "gear-40t-horn": (oc) => gearOf(oc, { gear: { ...GEAR_DEFAULTS, teeth: 40 }, bore: { kind: "horn", diameter: 7, arm: 9 } }),
  // Mirror and patterns (#69), joined into one body: a wedge and its mirror image meet at the YZ plane; a 3 × 2 grid of
  // 6 mm pegs; six arms round Z.
  "mirror-wedge": (oc) => patterned(oc, "wedge", { x: 20, y: 10, z: 10 }, 10, { kind: "mirror", plane: "YZ" }),
  // Mirror (#69): a wedge mirrored across its own end face and joined (the same as mirror-wedge); a hole mirrored onto the same plate across YZ.
  "mirror-face-wedge": (oc) =>
    patterned(oc, "wedge", { x: 20, y: 10, z: 10 }, 10, {
      kind: "mirror",
      face: mirrorFace({ id: "a", position: { x: 10, y: 0, z: 0 } }, 0, { x: 0, y: 0, z: 5 }, { x: -1, y: 0, z: 0 }),
    }),
  "mirror-hole-feature": (oc) => {
    let doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 40, y: 20, z: 10 });
    doc = addHole(
      doc,
      { part: "b", frame: { origin: [0, 0, 10], x: [1, 0, 0], normal: [0, 0, 1] }, points: [[12, 0]], size: "M3", fit: "printed", head: "none", depth: null },
      "h",
    );
    doc = addPattern(doc, { parts: [], kind: "mirror", of: "features", features: ["h"], plane: "YZ" });
    return new ModelBuilder(oc).solid(build(doc).parts[0]!).shape;
  },
  // Mirror a mirror: an M3 hole mirrored across YZ, then the hole and that mirror mirrored across XZ, for four holes.
  "mirror-of-mirror": (oc) => {
    let doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 40, y: 20, z: 10 });
    doc = addHole(
      doc,
      { part: "b", frame: { origin: [0, 0, 10], x: [1, 0, 0], normal: [0, 0, 1] }, points: [[12, 5]], size: "M3", fit: "printed", head: "none", depth: null },
      "h",
    );
    doc = addPattern(doc, { parts: [], kind: "mirror", of: "features", features: ["h"], plane: "YZ" }, "m1");
    doc = addPattern(doc, { parts: [], kind: "mirror", of: "features", features: ["h", "m1"], plane: "XZ" }, "m2");
    return new ModelBuilder(oc).solid(build(doc).parts[0]!).shape;
  },
  // Pattern of features: the same M3 hole copied 3 times along X, 10 mm apart, then twice round Z, on one plate.
  "pattern-hole-features": (oc) => {
    let doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 40, y: 20, z: 10 });
    doc = addHole(
      doc,
      { part: "b", frame: { origin: [0, 0, 10], x: [1, 0, 0], normal: [0, 0, 1] }, points: [[15, 5]], size: "M3", fit: "printed", head: "none", depth: null },
      "h",
    );
    doc = addPattern(doc, { parts: [], kind: "rect", of: "features", features: ["h"], count1: 3, spacing1: -10 }, "r");
    doc = addPattern(doc, { parts: [], kind: "circle", of: "features", features: ["h"], count: 2 }, "c");
    return new ModelBuilder(oc).solid(build(doc).parts[0]!).shape;
  },
  "pattern-rect-pegs": (oc) => patterned(oc, "cylinder", { x: 6, y: 6, z: 10 }, 0, { kind: "rect", count1: 3, spacing1: 10, count2: 2, spacing2: 10 }),
  "pattern-circle-arms": (oc) => patterned(oc, "box", { x: 20, y: 4, z: 3 }, 12, { kind: "circle", count: 6, angle: 360 }),
  // Copies left out (#1072): the middle of a 3 × 3 grid of pegs, and two arms of six.
  "pattern-rect-skip-middle": (oc) =>
    patterned(oc, "cylinder", { x: 6, y: 6, z: 10 }, 0, { kind: "rect", count1: 3, spacing1: 10, count2: 3, spacing2: 10, skip: [4] }),
  // Both ways (Fusion's Symmetric): 4 pegs along X, one back and two on, in 3 rows both ways; copy 4, the far end of
  // the back row, left out.
  "pattern-rect-both-ways": (oc) =>
    patterned(oc, "cylinder", { x: 6, y: 6, z: 10 }, 0, {
      kind: "rect",
      count1: 4,
      spacing1: 10,
      both1: true,
      count2: 3,
      spacing2: 10,
      both2: true,
      skip: [4],
    }),
  // Five arms over 90° both ways round Z: two back, the original, two on, each 22.5° apart.
  "pattern-circle-both-ways": (oc) => patterned(oc, "box", { x: 20, y: 4, z: 3 }, 12, { kind: "circle", count: 5, angle: 90, both: true }),
  "pattern-circle-skip-two": (oc) => patterned(oc, "box", { x: 20, y: 4, z: 3 }, 12, { kind: "circle", count: 6, angle: 360, skip: [2, 4] }),
  // Arms turned round a hub's round top edge, off the origin: the copies circle the hub, not Z.
  "pattern-circle-round-edge": (oc) => {
    let doc = changeParts(addPart(newDoc(), "cylinder", "hub"), ["hub"], "size", { x: 10, y: 10, z: 6 });
    doc = changeParts(doc, ["hub"], "position", { x: 30, y: 10, z: 0 });
    doc = changeParts(addPart(doc, "box", "a"), ["a"], "size", { x: 20, y: 4, z: 3 });
    doc = changeParts(doc, ["a"], "position", { x: 42, y: 10, z: 0 });
    const hub = build(doc).parts.find((q) => q.id === "hub")!;
    const axisRef = bodyRef(hub, "edge", 0, { t: "circle", centre: [30, 10, 6], axis: [0, 0, 1], radius: 5 });
    doc = addPattern(doc, { parts: ["a"], kind: "circle", count: 6, angle: 360, join: true, axisRef });
    return new ModelBuilder(oc).solid(build(doc).parts.find((q) => q.id === "a")!).shape;
  },
  // A peg and its chamfer turned 4 times round Z: every peg is chamfered (#426).
  "pattern-circle-chamfered-peg": (oc) => finishedPeg(oc, "chamfer", { kind: "circle", count: 4, angle: 360 }),
  // A peg and its fillet mirrored across YZ: both pegs are rounded (#426).
  "mirror-filleted-peg": (oc) => finishedPeg(oc, "fillet", { kind: "mirror", plane: "YZ" }),
  // Track (Pattern's Track kind): a 10 × 4 × 2 mm piece with pins 8 mm apart wrapped round two 40 mm wheels, 2 mm out.
  // 42 go round; the fifth piece is on the first wheel's round end, turned to follow it.
  "pattern-track-two-wheels": (oc) => {
    let doc = changeParts(addPart(newDoc(), "cylinder", "w1"), ["w1"], "size", { x: 40, y: 40, z: 10 });
    doc = changeParts(addPart(doc, "cylinder", "w2"), ["w2"], "size", { x: 40, y: 40, z: 10 });
    doc = changeParts(doc, ["w2"], "position", { x: 100, y: 0, z: 0 });
    doc = changeParts(addPart(doc, "box", "link"), ["link"], "size", { x: 10, y: 4, z: 2 });
    doc = changeParts(doc, ["link"], "position", { x: 50, y: 60, z: 4 });
    const parts = build(doc).parts;
    const p = (id: string) => parts.find((q) => q.id === id)!;
    const circle = (centre: [number, number, number], radius: number) => ({
      t: "circle" as const,
      centre,
      axis: [0, 0, 1] as [number, number, number],
      radius,
    });
    doc = addPattern(
      doc,
      {
        kind: "track",
        parts: ["link"],
        track: {
          count: 42,
          start: bodyRef(p("link"), "edge", 0, circle([46, 60, 5], 1)),
          end: bodyRef(p("link"), "edge", 1, circle([54, 60, 5], 1)),
          wheels: [bodyRef(p("w1"), "edge", 0, circle([0, 0, 5], 20)), bodyRef(p("w2"), "edge", 0, circle([100, 0, 5], 20))],
          offset: 0,
          lift: 2,
          side: 0,
        },
      },
      "t",
    );
    return new ModelBuilder(oc).solid(build(doc).parts.find((q) => q.id === "t.link.3")!).shape;
  },
  "extrude-cut": (oc) =>
    boolean(oc, "cut", box(oc, { x: 20, y: 20, z: 20 }), [
      prismOf(oc, {
        frame: { origin: [0, 0, 20], x: [1, 0, 0], normal: [0, 0, 1] },
        profiles: [{ outer: [{ kind: "circle", c: [0, 0], r: 3 }], holes: [], area: 0 }],
        from: -8,
        to: 0,
      }),
    ]),
  // Through all (#61): a 3 mm circle pushed down from the top as far as THROUGH_ALL goes, leaving a hole right through.
  // Text (sketch Text tool): "B8o" over "Hi", extruded 2 mm; B, 8 and o keep their holes.
  "extrude-text": (oc) => prismOf(oc, { frame: XY, profiles: pickProfiles(textSketch("B8o\nHi"), [], ["t"]).shapes, from: 0, to: 2 }),
  // Regions cut where curves cross: the corners outside the circle, cut from a 40 × 20 × 10 block, round its end.
  "extrude-cut-split-corners": (oc) =>
    boolean(oc, "cut", place(oc, box(oc, { x: 40, y: 20, z: 10 }), { position: { x: 20, y: 10, z: 0 } }), [
      prismOf(oc, {
        frame: XY,
        profiles: pickProfiles(
          cornerSketch(),
          [
            [39, 19],
            [39, 1],
          ],
          [],
          true,
        ).shapes,
        from: 0,
        to: 10,
      }),
    ]),
  "extrude-cut-through-all": (oc) =>
    boolean(oc, "cut", box(oc, { x: 20, y: 20, z: 20 }), [
      prismOf(oc, {
        frame: { origin: [0, 0, 20], x: [1, 0, 0], normal: [0, 0, 1] },
        profiles: [{ outer: [{ kind: "circle", c: [0, 0], r: 3 }], holes: [], area: 0 }],
        ...extent("one", -1, 0, true),
      }),
    ]),
  // Clash check (#178): what two 20 mm boxes 12 mm apart share, an 8 × 20 × 20 block, 3200 mm³.
  "clash-overlap": (oc) => overlapOf(oc, box(oc, { x: 20, y: 20, z: 20 }), place(oc, box(oc, { x: 20, y: 20, z: 20 }), { position: { x: 12, y: 0, z: 0 } }))!,
  // Clash sweep (#179): a 20 mm block on a slider run 15 mm back into a 20 mm box shares a 5 × 20 × 20 block, 2000 mm³.
  "clash-sweep-slide": (oc) =>
    overlapOf(
      oc,
      box(oc, { x: 20, y: 20, z: 20 }),
      moved(oc, place(oc, box(oc, { x: 20, y: 20, z: 20 }), { position: { x: 30, y: 0, z: 0 } }), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -15, 0, 0, 1]),
    )!,
  // To object: a 3 mm circle pushed down from the top until it meets a flat face 6 mm up from the bottom.
  "extrude-cut-to-face": (oc) => {
    const frame = { origin: [0, 0, 20] as [number, number, number], x: [1, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
    const to = upToDistance(frame, [0, 0], { point: [10, 10, 6], normal: [0, 0, 1] }) as number;
    return boolean(oc, "cut", box(oc, { x: 20, y: 20, z: 20 }), [
      prismOf(oc, { frame, profiles: [{ outer: [{ kind: "circle", c: [0, 0], r: 3 }], holes: [], area: 0 }], ...extent("one", to) }),
    ]);
  },
  // Start Object: the same circle starting level with a face 14 mm up and cut 4 mm on from there, a pocket below the top.
  "extrude-cut-start-object": (oc) => {
    const frame = { origin: [0, 0, 20] as [number, number, number], x: [1, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
    const start = startDistance({ start: "object", from: { body: "b", kind: "face", point: [10, 10, 14], normal: [0, 0, 1] } }, frame, [0, 0], () => ({
      position: { x: 0, y: 0, z: 0 },
    })) as number;
    const span = extent("one", -4);
    return boolean(oc, "cut", box(oc, { x: 20, y: 20, z: 20 }), [
      prismOf(oc, { frame, profiles: [{ outer: [{ kind: "circle", c: [0, 0], r: 3 }], holes: [], area: 0 }], from: span.from + start, to: span.to + start }),
    ]);
  }, // Convert (#448): a block with a 6 mm hole, saved as triangles, read back as a mesh, its hole found and filled, then
  // cut again as a true cylinder.
  "convert-mesh-hole": (oc) => {
    const made = holes(oc, box(oc, { x: 30, y: 20, z: 8 }), {
      frame: { origin: [0, 0, 8], x: [1, 0, 0], normal: [0, 0, 1] },
      points: [[0, 0]],
      diameter: 6,
      depth: null,
    });
    const t = triangles(oc, made, 0.05);
    const r = recognise(t);
    let s = plug(
      oc,
      meshSolid(oc, t).shape,
      r.holes.flatMap((h) => h.plugs),
    );
    for (const g of r.groups)
      s = holes(oc, s, { frame: g.frame as unknown as HoleSpec["frame"], points: g.points, diameter: g.diameter, depth: g.depth, head: g.head });
    return s;
  },
};

const round = (v: unknown): unknown =>
  typeof v === "number"
    ? Math.round(v * 1e4) / 1e4
    : Array.isArray(v)
      ? v.map(round)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)]))
        : v;

describe("golden geometry", () => {
  for (const [name, make] of Object.entries(cases)) {
    // Gears and other many-faced bodies take a few seconds on a busy runner.
    it(
      name,
      () => {
        const shape = make(oc);
        expect(valid(oc, shape)).toBe(true);
        const m = measure(oc, shape);
        const mesh = tessellate(oc, shape, "fine");
        // The fine mesh is what export writes: it must hold the solid's volume to within 0.5 %. A surface has none.
        if (m.solids) expect(Math.abs(meshVolume(mesh) - m.volume) / m.volume).toBeLessThan(0.005);
        const got = round({ ...m, triangles: triangleCount(mesh) > 0 }) as Record<string, unknown>;
        const file = join(DIR, `${name}.json`);
        if (UPDATE || !existsSync(file)) {
          if (!UPDATE && process.env.CI) throw new Error(`No golden file for ${name}. Run UPDATE_GOLDEN=1 npm run test:golden and commit it.`);
          mkdirSync(DIR, { recursive: true });
          writeFileSync(file, JSON.stringify(got, null, 2) + "\n");
          return;
        }
        const want = JSON.parse(readFileSync(file, "utf8")) as typeof got;
        // Every number that moved, before and after, for the CI job summary (GOLDEN_SUMMARY names the file).
        const moved: [string, unknown, unknown][] = [];
        const diff = (a: unknown, b: unknown, path: string): void => {
          if (typeof b === "number") {
            if (typeof a !== "number" || Math.abs(a - b) >= 5e-4) moved.push([path, b, a]);
          } else if (b && typeof b === "object") for (const [k, x] of Object.entries(b)) diff((a as Record<string, unknown>)?.[k], x, `${path}.${k}`);
          else if (JSON.stringify(a) !== JSON.stringify(b)) moved.push([path, b, a]);
        };
        diff(got, want, name);
        if (moved.length && process.env.GOLDEN_SUMMARY) {
          const rows = moved.map(([p, b, a]) => `| \`${p}\` | ${JSON.stringify(b)} | ${JSON.stringify(a)} |`).join("\n");
          appendFileSync(process.env.GOLDEN_SUMMARY, `\n#### ${name}\n\n| Measure | Golden | Now |\n| --- | --- | --- |\n${rows}\n`);
        }
        expect(moved.map(([p, b, a]) => `${p}: ${JSON.stringify(b)} → ${JSON.stringify(a)}`)).toEqual([]);
      },
      // The export-quality mesh of a face with 300 round holes in it takes about 12 s on its own.
      name === "board-300-holes" ? 90_000 : 20_000,
    );
  }
});

describe("chamfer on the cog stud", () => {
  // Whichever top edge you pick, a 1 mm chamfer fits on it alone (#425).
  it("fits 1 mm on each top edge by itself", () => {
    const s = cogOnFlat(oc);
    const tops = cogTopEdges(oc, s);
    expect(tops).toHaveLength(4);
    for (const e of tops) expect(valid(oc, chamfer(oc, s, [e], 1)), `edge ${e}`).toBe(true);
  });
});
