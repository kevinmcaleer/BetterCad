import { sketchView } from "../sketchView";
import { REMESH_LIMIT, REMESH_SKIN_LIMIT, remeshCount } from "../mesh/remesh";
import type { TopoDS_Shape } from "replicad-opencascadejs";
import type { OC } from "./oc";
import { coilOf } from "./coil";
import {
  boolean,
  box,
  chamfer,
  cone,
  count,
  copyShape,
  cylinder,
  elements,
  fillet,
  grow,
  measure,
  boundingBox,
  frontOf,
  inset,
  place,
  prismOf,
  pushPull,
  offsetFaces,
  holes,
  revolveAxis,
  revolveOf,
  loftOf,
  sweepOf,
  shell,
  sphere,
  torus,
  unplace,
  wedge,
  type Measure,
} from "./shapes";
import { tessellate, type Quality } from "./tessellate";
import { NAMING_LIMIT, Namer, edgeNames, resolveNames } from "./naming";
import { plug } from "./plug";
import {
  boundaryFill,
  deleteFaces,
  extend,
  isSurface,
  mergeFaces,
  closeHoles,
  eraseAndFill,
  removeLoose,
  pieceOf,
  openEdges,
  patch,
  replaceFaces,
  ruledFrom,
  sheetOf,
  splitAlong,
  splitBy,
  stitch,
  thicken,
  trim,
  uncapped,
  untrim,
  withoutFaces,
} from "./surfaces";
import { fromPartLocal } from "../extrude";
import type { checkMesh, MeshProblemKind, MeshReport } from "../check/mesh";
import type { MeshTools } from "../mesh/reduce";
import { cornerMesh, type CornerMesh, type MeshCombine } from "../mesh/combine";
import type { Recognition, RecogniseOptions, V3 } from "../recognise";
import { build, poseNesting, printed, type BodyOp, type ModelDoc, type Part } from "../document";
import { opMoves, undoMove } from "../pattern";
import { match, signature, type Sig } from "./repick";
import { DEFAULT_INFILL, SHELL_MM, estimateWeight, materialOf } from "../print/materials";
import { scaledTo, shellAndInfill, type MassMethod, type MassProps, type VolumeProps } from "../mass";
import { meshBounds, moveMesh, type BodyMesh, type Bounds } from "../mesh";
import { KernelError, isKernelError } from "../errors";
import { between, describe, subShape, type MeasureResult, type TopoRef } from "./measure";
import { importMeshes, importTriangles, meshSolid, readImport, type ImportedBody, type Progress } from "./imports";

/** Where a file's bodies stand once read (see `readFile`). */
type ImportPlacing = "each" | "whole" | "file";
import { skinOf, type Skin } from "../mesh/skin";
import { closeMeshHoles, eraseMeshFaces, meshFaults, removeMeshLoose, uniteMesh } from "../mesh/repair";
import { skinShape } from "./skinshape";
import { findMates, type Mate } from "./mates";
import { findClashes, moved, overlapsAt, type Clash } from "./clashes";
import type { projectView } from "./project";
import type { ModelView, ModelViewRequest, ViewSource } from "../view";
import { DEFLECTION, triangles } from "./export";
import { meshTree, type MeshTree } from "../collide";
import { sweepClashes, type SweepOptions, type SweepResult } from "../sweep";
import { linkTransforms, mat4InvertRigid, placeMatrix, type Mat4 } from "../pose";
import { resolvePose } from "../drivelinks";
import { catalogueShape, gatheredShape } from "./catalogue";
import { drawnBody } from "@bettercad/electronics/pcb/bodies";
import { drawBodiesWith } from "@bettercad/electronics/pcb/solid";
import { baseName, fromBase64, type ImportFormat } from "../imports";

/**
 * Turns a document revision into solids. Each part's solid is cached by what makes it (its shape, size and place),
 * so undo, redo and moving the timeline marker reuse what was built before.
 */
export interface BuiltBody {
  id: string;
  mesh: BodyMesh;
  measure: Measure;
  /**
   * Each face's and edge's name (#47), in the mesh's numbering, for steps to store with their picks. Missing on bodies
   * too big to follow (large imports).
   */
  names?: { faces: string[]; edges: string[] };
}

/** What Check geometry found (#859) on a body as it stands. */
export interface GeometryReport extends MeshReport {
  /**
   * For an imported mesh: faults that were in the file and that importing put right, so the body no longer has them.
   * Triangles facing the wrong way, whole skins inside out, and triangles with no area or in the file twice (left out).
   */
  tidied?: { flipped: number; insideOut: number; flat: number; repeated: number };
  /** For an imported mesh with no gaps that still did not sew into one solid. */
  unsewn?: true;
}

/** What a mesh body was made from (#437), in the world, and whether its mesh has gaps. */
export interface Recognised extends Recognition {
  open: boolean;
}

export interface ImportInfo {
  /** `holes` and `loose`: what a mesh has wrong at a glance (#869), for the import notice. Left out when there are none. */
  bodies: { name: string; open: boolean; triangles?: number; holes?: number; loose?: number }[];
  /** The whole file's box, mm: across, deep and tall. */
  size?: [number, number, number];
}

export interface ModelResult {
  bodies: BuiltBody[];
  /** Features the kernel could not build, with the reason. */
  failed: [string, string][];
  ms: number;
  /** How many body steps (joins, cuts, fillets…) were made rather than reused, for timings and tests. */
  made: number;
  /** How many of the board's parts took their triangles from another of the same shape (#650). */
  shared: number;
  /** Steps whose named edges or faces were not all found as they were (#47), so may now be on the wrong ones. */
  recovered: [string, string][];
  /** Each step's time on this build, in timeline order (#76). */
  timings: StepTiming[];
  /** What the cache holds after this build. */
  cache: { bodies: number; bytes: number; steps: number };
}

/** Everything a part's shape depends on, for caches. */
/** A body's mass properties (#174) and how they were found. */
export interface BodyMass extends MassProps {
  id: string;
  method: MassMethod;
}

/**
 * A value as JSON with its keys sorted and its numbers rounded to 1e-9 mm (#76), so the same settings always give the
 * same key whatever order they were written in, and float noise from the UI doesn't throw a body out of the cache.
 */
export function canonical(v: unknown): string {
  if (typeof v === "number") return Number.isFinite(v) ? String(Math.round(v * 1e9) / 1e9 || 0) : "null";
  if (v === null || v === undefined || typeof v === "function") return "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export const partKey = (p: Part, q: Quality) =>
  canonical([
    p.kind,
    p.kind === "solid" ? null : p.size,
    p.position,
    p.rotation ?? null,
    p.prism ?? null,
    p.revolve ?? null,
    p.loft ?? null,
    p.sweep ?? null,
    p.coil ?? null,
    p.imported ?? null,
    p.catalogue ? [p.catalogue.id, p.catalogue.version, p.catalogue.model] : null,
    p.blocks ?? null,
    p.copy ?? null,
    p.sheet ?? null,
    p.ops ?? null,
    q,
  ]);

/** How many part-way bodies to keep: enough for a few bodies' worth of steps while one is dragged or undone. */
export const STEPS_KEPT = 240;
// Where the geometry is built, board parts get their true bodies (#752). The app loads the same code when it opens a
// model with a board, so its list of bodies matches.
drawBodiesWith(drawnBody);

const PICKS_KEPT = 4000;
/** How many board part shapes keep their mesh (#650): more kinds of part than a hobby board has. */
const SHAPES_KEPT = 200;
/** Finish steps whose picks Pattern and Mirror copies find again by place. */
const FINISH = new Set(["fillet", "chamfer", "pushpull", "offsetFace"]);
/** Thrown to leave a copied finish out without failing its step. */
const SKIP = Symbol("skip");

/** How many drawing views are kept (#558): a few sheets' worth. Each is some kilobytes of curves. */
export const VIEWS_KEPT = 48;

/**
 * How many finished bodies to keep for undo, redo and scrubbing the timeline (#76), and roughly how much memory they
 * may take. Bodies the last build used are always kept.
 */
export const CACHE_LIMIT = { bodies: 200, bytes: 256 * 1024 * 1024 };

/** A rough size for a cached body: its mesh, and as much again three times over for the B-rep behind it. */
export function bodyBytes(b: { mesh: BodyMesh }): number {
  const m = b.mesh;
  const mesh = [m.positions, m.normals, m.indices, m.faceTris, m.faceVerts, m.edgePositions, m.edgeSegs, m.vertices].reduce(
    (n, a) => n + (a?.byteLength ?? 0),
    0,
  );
  return mesh * 4;
}

/** One step's last build (#76): how long it took and whether it came from the cache. */
export interface StepTiming {
  feature: string;
  ms: number;
  cached: boolean;
}

/**
 * A short key for a body after one more step: a hash of the key so far and the step. Chained so a body with many
 * steps doesn't need a key as long as all of them.
 */
export function chain(key: string, op: unknown): string {
  const s = key + canonical(op);
  // cyrb53: a fast 53-bit string hash, far from colliding at the few hundred keys kept.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Steps that need a solid, and what to do about it on a surface (#853). */
const SURFACE_REFUSAL: Partial<Record<string, string>> = {
  shell: "Shell needs a solid. Thicken this surface instead.",
  hole: "A hole needs a solid to cut. Thicken this surface first.",
  pushpull: "Push/pull needs a solid. Thicken this surface first.",
  offsetFace: "Offset face needs a solid. Thicken this surface first.",
  plug: "Convert needs a solid.",
};

/** The same steps on a mesh that came in with gaps (#869): what they need, then where the fix is. */
const GAPS_REFUSAL: Partial<Record<string, string>> = {
  shell: "Shell needs a solid, and this mesh has gaps.",
  hole: "A hole needs a solid to cut, and this mesh has gaps.",
  pushpull: "Push/pull needs a solid, and this mesh has gaps.",
  offsetFace: "Offset face needs a solid, and this mesh has gaps.",
};
const GAPS_FIX = "Close them first: Check geometry finds them and offers Close holes.";

/**
 * Triangles read off a body's faces, with corners that should be one corner made exactly one: each face is meshed on
 * its own, so a shared corner can differ in its last digits. Snapped to a ten-thousandth of a millimetre.
 */
function welded(t: Float32Array): Float32Array {
  const out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = Math.round(t[i]! * 1e4) / 1e4;
  return out;
}

/** The steps that work on a mesh's triangles (#854), by the name each goes by. */
const MESH_STEP: Partial<Record<string, string>> = { reduce: "Reduce", smooth: "Smooth", weld: "Weld", remesh: "Remesh", scale: "Scale" };

/** A skin's numbers where the body stands: `by` turns and moves it, so the centre and the inertia's axes go with it. */
function movedMeasure(m: Skin["measure"], by: Mat4, bbox: Bounds): Measure {
  const r = (i: number, j: number) => by[j * 4 + i]!;
  const c = m.centroid;
  const centroid = [0, 1, 2].map((i) => r(i, 0) * c[0] + r(i, 1) * c[1] + r(i, 2) * c[2] + by[12 + i]!) as Measure["centroid"];
  // I' = R I Rᵀ, with I as [xx, yy, zz, xy, xz, yz].
  const [xx, yy, zz, xy, xz, yz] = m.inertia;
  const I = [
    [xx, xy, xz],
    [xy, yy, yz],
    [xz, yz, zz],
  ];
  const at = (i: number, j: number) => {
    let sum = 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) sum += r(i, a) * I[a]![b]! * r(j, b);
    return sum;
  };
  return { ...m, centroid, inertia: [at(0, 0), at(1, 1), at(2, 2), at(0, 1), at(0, 2), at(1, 2)], bbox };
}

/** One mesh step run on triangles. */
function meshStep(tools: MeshTools, t: Float32Array, o: BodyOp, limit = REMESH_LIMIT): Float32Array {
  if (o.op === "smooth") return tools.smooth(t, o.size ?? 50).triangles;
  if (o.op === "weld") return tools.weld(t, o.size ?? 0.01).triangles;
  if (o.op === "scale") return tools.scale(t, (o.size ?? 100) / 100).triangles;
  if (o.op === "remesh") {
    const n = remeshCount(t, o.size ?? 2);
    if (n > limit)
      throw new KernelError("failed", `That edge length would make about ${Math.round(n / 1000) * 1000} triangles, too many to work with. Use a longer one.`);
    return tools.remesh(t, o.size ?? 2).triangles;
  }
  return tools.reduce(t, (o.size ?? 100) / 100);
}

const MESH_REFUSAL: Partial<Record<string, string>> = {
  fillet: "Imported meshes can't be filleted; use a STEP file for that",
  chamfer: "Imported meshes can't be chamfered; use a STEP file for that",
  shell: "Imported meshes can't be shelled; use a STEP file for that",
  pushpull: "Imported meshes can't be pushed or pulled; use a STEP file for that",
  offsetFace: "Imported meshes can't have faces offset; use a STEP file for that",
};

/** Steps that made a part, so a part that cannot be built marks its tile. */
const makers = (doc: ModelDoc, id: string) =>
  doc.features.find(
    (x) =>
      (x.type === "add" && x.part.id === id) ||
      (x.type === "surface" && x.body.id === id) ||
      ((x.type === "extrude" || x.type === "revolve" || x.type === "loft" || x.type === "sweep" || x.type === "coil") &&
        x.operation === "new" &&
        x.body.id === id),
  );

/** A part's own shape, before any join, cut or move. */
function primitive(oc: OC, p: Part): TopoDS_Shape {
  switch (p.kind) {
    case "solid":
      if (p.catalogue) return catalogueShape(oc, p.catalogue);
      if (p.blocks) return gatheredShape(oc, p.blocks);
      if (p.coil) return coilOf(oc, p.coil);
      return p.sweep ? sweepOf(oc, p.sweep) : p.loft ? loftOf(oc, p.loft) : p.revolve ? revolveOf(oc, p.revolve) : prismOf(oc, p.prism!);
    case "box":
      return box(oc, p.size);
    case "cylinder":
      return cylinder(oc, p.size);
    case "sphere":
      return sphere(oc, p.size);
    case "cone":
      return cone(oc, p.size.x, 0, p.size.z);
    case "torus":
      return torus(oc, p.size.x - p.size.z, p.size.z);
    case "wedge":
      return wedge(oc, p.size);
  }
}

/** A part's solid as built, with what its steps left to report. */
export interface Solid {
  shape: TopoDS_Shape;
  bytes: number;
  body: Omit<BuiltBody, "id">;
  /** Face names (#47), or null when the body is too big to follow. */
  faces: string[] | null;
  failures: [string, string][];
  recovered: [string, string][];
  /** A mesh held as triangles: `body.mesh` is every triangle of it, and `shape` is built only when asked for. */
  light?: true;
}

export class ModelBuilder {
  private cache = new Map<string, Solid>();
  /** Box trees over each body's mesh, for the clash sweep (#179). */
  private trees = new Map<string, MeshTree>();
  private used = new Set<string>();
  /** Bodies part way through their steps, by what made them so far (see `chain`), least recently used first. */
  private steps = new Map<
    string,
    { shape: TopoDS_Shape; open: boolean; failures: [string, string][]; faces: string[] | null; recovered: [string, string][] }
  >();

  /**
   * Where each finish step's picked edges or faces were when it was made (#426), by the step's key (see `chain`), so
   * Pattern and Mirror copies of it find their own by place. Tiny, so many more are kept than `steps`.
   */
  private picksAt = new Map<string, Sig[]>();

  /**
   * One mesh for each shape a board's parts have (#650), made where the shape is drawn, least recently used first: 50
   * resistors are meshed once and set down 50 times.
   */
  private shapes = new Map<string, BodyMesh>();
  private shared = 0;

  constructor(
    private oc: OC,
    /** How much to keep (#76); smaller in tests. */
    private limit: { bodies: number; bytes: number } = CACHE_LIMIT,
  ) {}

  /** The document's imported files (base64 by hash), and the bodies read from them, as the file has them. */
  private blobs: Record<string, string> = {};
  private files = new Map<string, { raw: ImportedBody[]; placed: Partial<Record<string, ImportedBody[]>>; size?: [number, number, number] }>();

  /**
   * A file's bodies, read once. `whole`: they keep their places in the file, the file's bottom centre on the origin.
   * `each`: every body stands with its own bottom centre on the origin (imports made before `keepLayout`). `file`: they
   * stay exactly where the file has them (a Fusion design, so its sketches line up with them). `yUp` turns a file drawn
   * with Y up a quarter turn about X first, so its Y runs up BetterCad's Z.
   */
  private readFile(
    blob: string,
    format: ImportFormat,
    data: string,
    name: string,
    how: ImportPlacing = "whole",
    progress?: Progress,
    yUp = false,
  ): ImportedBody[] {
    let file = this.files.get(blob);
    if (!file) {
      file = { raw: readImport(this.oc, format, fromBase64(data), name, progress), placed: {} };
      this.files.set(blob, file);
    }
    const key = yUp ? `${how} y` : how;
    const done = file.placed[key];
    if (done) return done;
    if (how === "file") {
      const turn = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 90, y: 0, z: 0 } };
      const bodies = file.raw.map((b) => ({ ...b, ...(yUp ? { shape: place(this.oc, b.shape, turn) } : {}), at: { x: 0, y: 0, z: 0 } }));
      file.placed[key] = bodies;
      return bodies;
    }
    // Only the box: a full measure of a mesh's thousands of faces takes seconds, and the build measures it anyway.
    const boxes = file.raw.map((b) => boundingBox(this.oc, b.shape));
    const all = {
      min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]!))),
      max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]!))),
    };
    if (boxes.length) file.size = [0, 1, 2].map((k) => Math.round((all.max[k]! - all.min[k]!) * 1000) / 1000) as [number, number, number];
    const bodies = file.raw.map((b, i) => {
      const box = how === "whole" ? all : boxes[i]!;
      const at = { x: -(box.min[0]! + box.max[0]!) / 2, y: -(box.min[1]! + box.max[1]!) / 2, z: -box.min[2]! };
      return { ...b, shape: place(this.oc, b.shape, { position: at }), at };
    });
    file.placed[key] = bodies;
    return bodies;
  }

  /** What an import would bring in (#82): its bodies' names, and which are open meshes. */
  inspect(p: { name: string; format: ImportFormat; blob: string; data: string }, progress?: Progress): ImportInfo {
    if (p.format !== "step") {
      // A mesh is read as triangles (#854): nothing is sewn, so this takes a moment even for a big file.
      const file = this.skinFile(p.blob, p.format, p.data, baseName(p.name));
      const size = file.bodies.length
        ? ([0, 1, 2].map((k) => Math.round((file.all.max[k]! - file.all.min[k]!) * 1000) / 1000) as [number, number, number])
        : undefined;
      // Each mesh takes its share of the bar by its triangles.
      const total = file.bodies.reduce((n, b) => n + b.triangles.length, 0) || 1;
      let before = 0;
      return {
        bodies: file.bodies.map((b, i) => {
          const from = before;
          const share = b.triangles.length / total;
          before += b.triangles.length;
          const s = this.skinOfFile(p.blob, p.format, p.data, baseName(p.name), i, "whole", progress && ((f) => progress(from / total + f * share))).skin;
          progress?.(before / total);
          const { holes, loose } = meshFaults(s);
          return { name: b.name, open: s.measure.solids !== 1, triangles: b.triangles.length / 9, ...(holes ? { holes } : {}), ...(loose ? { loose } : {}) };
        }),
        ...(size ? { size } : {}),
      };
    }
    const bodies = this.readFile(p.blob, p.format, p.data, baseName(p.name), "whole", progress);
    const size = this.files.get(p.blob)?.size;
    return { bodies: bodies.map((b) => ({ name: b.name, open: b.open, triangles: b.triangles })), ...(size ? { size } : {}) };
  }

  /**
   * What an imported mesh body was made from (#437): its holes and round faces and edges, in the world as the body
   * stands. `find` is the recogniser, loaded by the caller so its code stays out of the worker until it is asked for.
   */
  recognise(
    doc: ModelDoc,
    upTo: number | undefined,
    body: string,
    opts: RecogniseOptions,
    find: (t: Float32Array, o: RecogniseOptions) => Recognition,
    move: (r: Recognition, point: (v: V3) => V3, dir: (v: V3) => V3) => Recognition,
  ): Recognised {
    const p = build(doc, upTo).parts.find((x) => x.id === body);
    this.useBlobs(doc);
    if (!p) throw new KernelError("failed", "That body is gone.");
    if (!p.imported?.mesh) throw new KernelError("failed", "Recognise features works on an imported STL or 3MF body.");
    const place = { position: p.position, rotation: p.rotation };
    // A repaired mesh (#864, #865) is read as it stands, from the body the repairs left; any other step changes too much.
    if (p.copy || p.ops?.some((o) => o.op !== "closeHoles" && o.op !== "removeLoose" && o.op !== "joinPieces" && !MESH_STEP[o.op]))
      throw new KernelError("failed", "Recognise features reads a body as it was imported or repaired. Use it before other steps change the body.");
    if (p.ops?.length) {
      const made = this.solid(p);
      if (made.failures.length) throw new KernelError("failed", made.failures[0]![1]);
      // Held as triangles (#854), it is read from them: no body to build, so its size is no limit.
      const mesh = made.light ? this.meshTriangles(p, p.ops) : triangles(this.oc, unplace(this.oc, made.shape, place), DEFLECTION.normal);
      return {
        ...move(
          find(mesh, opts),
          (v) => fromPartLocal(v, place),
          (v) => fromPartLocal(v, place, true),
        ),
        open: !!made.body.mesh.open,
      };
    }
    const b = p.imported.skin ? this.skinEntry(p) : this.importedShape(p);
    const data = this.blobs[p.imported.blob];
    const t = data ? importTriangles(p.imported.format, fromBase64(data), p.imported.index) : null;
    if (!t) throw new KernelError("failed", "The imported file is missing from this model.");
    const at = b.at ?? { x: 0, y: 0, z: 0 };
    const local = new Float32Array(t.length);
    for (let i = 0; i < t.length; i += 3) {
      local[i] = t[i]! + at.x;
      local[i + 1] = t[i + 1]! + at.y;
      local[i + 2] = t[i + 2]! + at.z;
    }
    return {
      ...move(
        find(local, opts),
        (v) => fromPartLocal(v, place),
        (v) => fromPartLocal(v, place, true),
      ),
      open: "skin" in b ? b.skin.measure.solids !== 1 : b.open,
    };
  }

  /**
   * Check geometry (#859): what is wrong with a body's skin as it stands in the model, in the world, read from the
   * mesh it is drawn with. Importing a mesh sews its triangles, which turns flipped ones and an inside-out skin
   * round and leaves out flat and repeated ones, so for an import no step has changed the file is checked too: `tidied` says what was put right on the way
   * in, and `unsewn` why a mesh with no gaps still isn't a solid. `check` is loaded by the caller.
   */
  checkGeometry(doc: ModelDoc, upTo: number | undefined, body: string, check: typeof checkMesh): GeometryReport {
    const p = build(doc, upTo).parts.find((x) => x.id === body);
    this.useBlobs(doc);
    if (!p) throw new KernelError("failed", "That body is gone.");
    const made = this.solid(p);
    const m = made.body.mesh;
    const report: GeometryReport = check(m.positions, m.indices, { drawn: true });
    if (p.imported?.mesh && !p.ops?.length && !p.copy) {
      const data = this.blobs[p.imported.blob];
      const t = data ? importTriangles(p.imported.format, fromBase64(data), p.imported.index) : null;
      if (t) {
        const count = (kind: MeshProblemKind) => file.problems.find((x) => x.kind === kind)?.count ?? 0;
        const file = check(t);
        const tidied = { flipped: count("flipped"), insideOut: count("insideOut"), flat: count("sliver"), repeated: count("duplicate") };
        if (tidied.flipped || tidied.insideOut || tidied.flat || tidied.repeated) report.tidied = tidied;
        // A mesh with a hole is not a solid either, but for the plain reason the card already gives.
        if (report.closed && !m.open && !made.body.measure.solids) report.unsewn = true;
      }
    }
    return report;
  }

  /** The mesh steps' code (#854), handed over by whoever loads it: the worker, when a model has such a step. */
  meshTools: MeshTools | null = null;
  /** Join, cut and intersect on triangles (#892), loaded on demand like the mesh tools. Without it a mesh is combined as a solid. */
  meshCombine: MeshCombine | null = null;

  /** A step made on a mesh's triangles: a mesh step, or a join, cut or intersection with another body. */
  private onTriangles(p: Part, o: BodyOp): boolean {
    if (MESH_STEP[o.op]) return true;
    // Close holes and Remove loose bits (#864, #865) work on the triangles of a mesh held as triangles.
    if (o.op === "closeHoles" || o.op === "removeLoose" || o.op === "joinPieces") return !!p.imported?.skin;
    // Erase and fill, or erase and leave open (#891): the picked faces are the skin's own, so they come off its triangles.
    if (o.op === "fillFace" || o.op === "unface") return !!p.imported?.skin;
    if (!this.meshCombine || !p.imported?.skin || o.along || o.gap || o.mirror || o.by) return false;
    // Split body along a plane (#887): a closed mesh is cut and capped on its triangles; one with gaps is left to the
    // solid route, which can split it open.
    if (o.half) return (o.op === "cut" || o.op === "intersect") && !o.body && this.closedAt(p, o);
    return (o.op === "join" || o.op === "cut" || o.op === "intersect") && !!o.body;
  }

  private closedAfter = new Map<string, boolean>();
  /**
   * Whether a mesh has no gaps where step `o` meets it: as it came in, or once Close holes or Weld before `o` has
   * closed it. Found by running those steps on the triangles, once for each run of steps.
   */
  private closedAt(p: Part, o: BodyOp): boolean {
    if (this.closedFile(p)) return true;
    const all = p.ops ?? [];
    const i = all.indexOf(o);
    const before = i < 0 ? [] : all.slice(0, i);
    if (!before.some((x) => x.op === "closeHoles" || x.op === "weld") || !before.every((x) => this.onTriangles(p, x))) return false;
    const key = `${p.imported!.blob}|${p.imported!.index ?? 0}|${JSON.stringify(before)}`;
    let closed = this.closedAfter.get(key);
    if (closed === undefined) {
      try {
        closed = skinOf(this.meshTriangles(p, before)).closed;
      } catch {
        closed = false;
      }
      if (this.closedAfter.size > 50) this.closedAfter.clear();
      this.closedAfter.set(key, closed);
    }
    return closed;
  }

  /** Whether an imported mesh came in with no gaps. */
  private closedFile(p: Part): boolean {
    try {
      return this.skinEntry(p).skin.closed;
    } catch {
      return false;
    }
  }

  /** One such step. */
  private meshOp(p: Part, t: Float32Array, o: BodyOp, quality: Quality): Float32Array {
    if (MESH_STEP[o.op]) {
      if (!this.meshTools) throw new KernelError("failed", "The mesh tools are still loading. Try again in a moment.");
      // Held as triangles, the result is never sewn, so Remesh can make many more of them.
      return meshStep(this.meshTools, t, o, p.imported?.skin ? REMESH_SKIN_LIMIT : REMESH_LIMIT);
    }
    if (o.op === "closeHoles") return closeMeshHoles(t, o.size, o.smooth).triangles;
    if (o.op === "removeLoose") return removeMeshLoose(t, o.size).triangles;
    if (o.op === "fillFace" || o.op === "unface") return eraseMeshFaces(t, o.refs ?? [], o.op === "fillFace", o.smooth).triangles;
    if (o.op === "joinPieces") {
      if (!this.meshCombine) throw new KernelError("failed", "The mesh tools are still loading. Try again in a moment.");
      return uniteMesh(this.meshCombine, t).triangles;
    }
    // The mesh tidied first, as it is drawn: corners shared, faces the right way out.
    const skin = skinOf(t);
    if (o.half) {
      const { origin, normal } = o.half;
      return this.meshCombine!.half(
        { positions: skin.corners, indices: skin.tris },
        [origin.x, origin.y, origin.z],
        [normal.x, normal.y, normal.z],
        o.op === "intersect" ? "front" : "back",
      );
    }
    return this.meshCombine!(o.op as "join" | "cut" | "intersect", { positions: skin.corners, indices: skin.tris }, [this.toolMesh(p, o, quality)]);
  }

  /** The body a mesh is combined with, as triangles in the mesh's own coordinates. A solid is meshed for the job. */
  private toolMesh(p: Part, o: BodyOp, quality: Quality): CornerMesh {
    const b = this.solid(o.body!, quality);
    const at = o.at ?? { position: p.position, rotation: p.rotation };
    if (!b.light) return cornerMesh(welded(triangles(this.oc, unplace(this.oc, b.shape, at), 0.01)));
    const r = at.rotation ?? { x: 0, y: 0, z: 0 };
    const back = mat4InvertRigid(placeMatrix([at.position.x, at.position.y, at.position.z], [r.x, r.y, r.z]));
    const { positions, indices } = b.body.mesh;
    const moved = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i]!;
      const y = positions[i + 1]!;
      const z = positions[i + 2]!;
      for (let k = 0; k < 3; k++) moved[i + k] = Math.round((back[k]! * x + back[4 + k]! * y + back[8 + k]! * z + back[12 + k]!) * 1e4) / 1e4;
    }
    const t = new Float32Array(indices.length * 3);
    for (let i = 0; i < indices.length; i++) t.set(moved.subarray(indices[i]! * 3, indices[i]! * 3 + 3), i * 3);
    return cornerMesh(t);
  }

  /**
   * An imported mesh after its mesh steps (#854): the file's triangles, where the body stands in its own coordinates,
   * put through each step in turn and sewn again. Mesh steps work on the triangles, so they come before any step on
   * the sewn body.
   */
  private meshAfter(p: Part, ops: BodyOp[], quality: Quality = "fast"): { shape: TopoDS_Shape; open: boolean } {
    const t = this.meshTriangles(p, ops, quality);
    return p.imported!.skin ? skinShape(this.oc, skinOf(t)) : meshSolid(this.oc, t);
  }

  /** The triangles of an imported mesh after its mesh steps, in the body's own coordinates. */
  private meshTriangles(p: Part, ops: BodyOp[], quality: Quality = "fast"): Float32Array {
    const im = p.imported!.skin ? this.skinEntry(p) : this.importedShape(p);
    const data = this.blobs[p.imported!.blob];
    const file = data ? importTriangles(p.imported!.format, fromBase64(data), p.imported!.index) : null;
    if (!file) throw new KernelError("failed", "The imported file is missing from this model.");
    const at = im.at ?? { x: 0, y: 0, z: 0 };
    let t = new Float32Array(file.length);
    for (let i = 0; i < file.length; i += 3) {
      t[i] = file[i]! + at.x;
      t[i + 1] = file[i + 1]! + at.y;
      t[i + 2] = file[i + 2]! + at.z;
    }
    for (const o of ops) t = this.meshOp(p, t, o, quality);
    return t;
  }

  /** Imported meshes held as triangles (#854), by their file: each body's triangles and box as the file has them. */
  private skinFiles = new Map<string, { bodies: { name: string; triangles: Float32Array; box: Bounds }[]; all: Bounds }>();
  /** Their skins, standing on their own origin, by file, body and layout; and the OpenCascade body once one is asked for. */
  private skinsMade = new Map<string, { skin: Skin; at: { x: number; y: number; z: number }; built?: { shape: TopoDS_Shape; open: boolean } }>();

  private skinFile(blob: string, format: ImportFormat, data: string, name: string) {
    let file = this.skinFiles.get(blob);
    if (!file) {
      const bodies = importMeshes(format, fromBase64(data), name).map((m) => {
        const box: Bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
        const t = m.triangles;
        for (let i = 0; i < t.length; i++) {
          const k = i % 3;
          if (t[i]! < box.min[k]!) box.min[k] = t[i]!;
          if (t[i]! > box.max[k]!) box.max[k] = t[i]!;
        }
        return { ...m, box };
      });
      if (!bodies.length) throw new KernelError("failed", "That file has no shapes in it.");
      const all: Bounds = {
        min: [0, 1, 2].map((k) => Math.min(...bodies.map((b) => b.box.min[k]!))) as Bounds["min"],
        max: [0, 1, 2].map((k) => Math.max(...bodies.map((b) => b.box.max[k]!))) as Bounds["max"],
      };
      file = { bodies, all };
      this.skinFiles.set(blob, file);
    }
    return file;
  }

  private skinOfFile(blob: string, format: ImportFormat, data: string, name: string, index: number, how: "each" | "whole", progress?: Progress) {
    const key = `${blob}|${index}|${how}`;
    let made = this.skinsMade.get(key);
    if (!made) {
      const file = this.skinFile(blob, format, data, name);
      const b = file.bodies[index];
      if (!b) throw new KernelError("failed", "That body is no longer in the imported file.");
      // Stood on its own origin by the same rule as a sewn import: the middle of the box's floor.
      const box = how === "whole" ? file.all : b.box;
      const at = { x: -(box.min[0] + box.max[0]) / 2, y: -(box.min[1] + box.max[1]) / 2, z: -box.min[2] };
      const t = new Float32Array(b.triangles.length);
      for (let i = 0; i < t.length; i += 3) {
        t[i] = b.triangles[i]! + at.x;
        t[i + 1] = b.triangles[i + 1]! + at.y;
        t[i + 2] = b.triangles[i + 2]! + at.z;
      }
      made = { skin: skinOf(t, progress), at };
      this.skinsMade.set(key, made);
    }
    return made;
  }

  /** The skin of an imported body held as triangles, as the file gave it. */
  private skinEntry(p: Part) {
    const im = p.imported!;
    const data = this.blobs[im.blob];
    if (!data && !this.skinFiles.has(im.blob)) throw new KernelError("failed", "The imported file is missing from this model.");
    return this.skinOfFile(im.blob, im.format, data ?? "", baseName(p.name), im.index, im.keepLayout ? "whole" : "each");
  }

  /**
   * A mesh held as triangles with nothing but mesh steps on it (#854): drawn and measured from the triangles alone.
   * Its OpenCascade body is built the first time something asks for `shape`, and not before. Null for any other part.
   */
  private light(p: Part, quality: Quality, why?: string): Solid | null {
    const all = p.ops ?? [];
    if (!p.imported?.skin || !p.imported.mesh || p.copy || p.pcb) return null;
    // `why`: the mesh is too big for the step after its mesh steps. It is drawn as it stood, and that step says why.
    const stop = all.findIndex((o) => !this.onTriangles(p, o));
    if (stop >= 0 && why === undefined) return null;
    const ops = stop >= 0 ? all.slice(0, stop) : all;
    const failures: [string, string][] = [];
    let skin: Skin;
    let built: { shape: TopoDS_Shape; open: boolean } | undefined;
    const entry = this.skinEntry(p);
    if (!ops.length) skin = entry.skin;
    else {
      // Each step in turn; one that can't be made is left out, as on any body.
      let t = this.meshTriangles(p, []);
      for (const o of ops) {
        try {
          t = this.meshOp(p, t, o, quality);
        } catch (e) {
          failures.push([o.feature, isKernelError(e) ? e.message : "That step could not be made."]);
        }
      }
      skin = skinOf(t);
    }
    const r = p.rotation ?? { x: 0, y: 0, z: 0 };
    const by = placeMatrix([p.position.x, p.position.y, p.position.z], [r.x, r.y, r.z]);
    const mesh = moveMesh(skin.mesh, by);
    // An imported mesh with gaps is still drawn and handled as the solid it stands for; Check geometry finds the gaps.
    delete mesh.open;
    const body = { mesh, measure: movedMeasure(skin.measure, by, meshBounds(mesh)), names: undefined };
    const oc = this.oc;
    const local = () => (ops.length ? (built ??= skinShape(oc, skin)) : (entry.built ??= skinShape(oc, skin)));
    let placed: TopoDS_Shape | undefined;
    return {
      get shape() {
        return (placed ??= place(oc, local().shape, { position: p.position, rotation: p.rotation }));
      },
      body,
      bytes: bodyBytes(body),
      faces: null,
      failures: stop >= 0 ? [...failures, [all[stop]!.feature, why!]] : failures,
      recovered: [],
      light: true,
    };
  }

  /** An imported body. */
  private importedShape(p: Part): ImportedBody {
    const im = p.imported!;
    const data = this.blobs[im.blob];
    if (!data && !this.files.has(im.blob)) throw new KernelError("failed", "The imported file is missing from this model.");
    if (im.skin) {
      const s = this.skinEntry(p);
      s.built ??= skinShape(this.oc, s.skin);
      return { name: p.name, ...s.built, at: s.at, triangles: s.skin.tris.length / 3 };
    }
    const b = this.readFile(im.blob, im.format, data ?? "", baseName(p.name), im.inPlace ? "file" : im.keepLayout ? "whole" : "each", undefined, im.yUp)[
      im.index
    ];
    if (!b) throw new KernelError("failed", "That body is no longer in the imported file.");
    return b;
  }

  /** Steps whose join, cut or intersection could not be made on the last build (the part is built without them). */
  private opFailures: [string, string][] = [];
  private opRecovered: [string, string][] = [];
  private made = 0;
  /** Each step's time on this build (#76), and the step that made each part. */
  private times: StepTiming[] = [];
  private makerOf = new Map<string, string>();

  /** The solid for one part, made fresh or from the cache. */
  solid(p: Part, quality: Quality = "fast"): Solid {
    const k = partKey(p, quality);
    this.used.add(k);
    let hit = this.cache.get(k);
    const base = this.makerOf.get(p.id) ?? p.id;
    if (hit) {
      // Most recently used last, so the oldest go first when the cache is full.
      this.cache.delete(k);
      this.cache.set(k, hit);
      this.times.push({ feature: base, ms: 0, cached: true }, ...(p.ops ?? []).map((o) => ({ feature: o.feature, ms: 0, cached: true })));
    } else if ((hit = this.light(p, quality) ?? undefined)) {
      this.cache.set(k, hit);
      this.times.push({ feature: p.ops?.at(-1)?.feature ?? base, ms: 0, cached: false });
    } else {
      let t = performance.now();
      const lap = (feature: string, cached = false) => {
        const now = performance.now();
        this.times.push({ feature, ms: now - t, cached });
        t = now;
      };
      const oc = this.oc;
      const ops = p.ops ?? [];
      // The body as it stood after each of its steps, so changing one step (dragging a cut's arrow) redoes that step
      // and the ones after it, not the whole body from scratch.
      const keys: string[] = [];
      let at = partKey({ ...p, ops: undefined }, quality);
      for (const o of ops) keys.push((at = chain(at, o)));
      let from = ops.length;
      while (from > 0 && !this.steps.has(keys[from - 1]!)) from--;
      // A copied finish needs where its original's picks were; when that's been forgotten, the original is made again.
      const sourceOf = (o: BodyOp) => (o.from ? ops.findIndex((x) => x.feature === o.from && !opMoves(x).length) : -1);
      for (let i = from; i < ops.length; i++) {
        const j = sourceOf(ops[i]!);
        if (j >= 0 && j < from && !this.picksAt.has(keys[j]!)) from = j;
      }
      while (from > 0 && !this.steps.has(keys[from - 1]!)) from--;
      let local: TopoDS_Shape;
      let open = false;
      // A body made as a surface, or a solid with faces taken off it (Unstitch).
      // A sweep or a loft made as a surface comes without ends; an extrude or a revolve has them taken off.
      const madeOpen = !!(p.sweep?.surface || p.loft?.surface || (!p.sweep && !p.loft && (p.revolve ? p.revolve.open?.length : p.prism?.open?.length)));
      const sweptOpen = madeOpen || (!p.sweep && !p.loft && !!(p.prism?.surface || p.revolve?.surface));
      const surfaced = !!p.sheet || sweptOpen || ops.some((o) => o.op === "unface");
      const failures: [string, string][] = [];
      const recovered: [string, string][] = [];
      // Face names (#47) follow the body through its steps.
      const namer = new Namer(oc);
      const kept = from > 0 ? this.steps.get(keys[from - 1]!)! : null;
      if (kept) {
        // Most recently used last, so the oldest go first when the store is full.
        this.steps.delete(keys[from - 1]!);
        this.steps.set(keys[from - 1]!, kept);
        local = kept.shape;
        open = kept.open;
        failures.push(...kept.failures);
        recovered.push(...kept.recovered);
        if (kept.faces) namer.add(local, kept.faces);
        else namer.off = true;
      } else if (p.imported) {
        let im: ImportedBody;
        try {
          im = this.importedShape(p);
        } catch (e) {
          const light = isKernelError(e) ? this.light(p, quality, e.message) : null;
          if (!light) throw e;
          this.cache.set(k, light);
          this.opFailures.push(...light.failures);
          return light;
        }
        local = im.shape;
        open = im.open;
        // A mesh has a face per triangle: too many to name, and it can't be filleted anyway.
        if (p.imported.mesh) namer.off = true;
      } else if (p.copy) {
        // A mirrored or turned copy (#69): the original built where it stood, moved in the world, then taken into the
        // copy's own coordinates, so later steps on the copy work as on any body.
        const src = this.solid(p.copy.body, quality);
        local = unplace(oc, copyShape(oc, src.shape, p.copy.by), { position: p.copy.at });
        if (src.faces) namer.add(local, src.faces);
      } else if (p.sheet) {
        // A surface (#853): faces of another body as it stood, joined and offset in the world, then taken into the
        // surface's own coordinates so moving it later carries it.
        const src = this.solid(p.sheet.body, quality);
        let refs = p.sheet.refs;
        if (p.sheet.names?.length && src.faces) refs = resolveNames(p.sheet.names, p.sheet.edges ? edgeNames(oc, src.shape, src.faces) : src.faces, refs).refs;
        const made = p.sheet.fill
          ? boundaryFill(oc, [src.shape, ...p.sheet.fill.walls.map((w) => this.solid(w, quality).shape)], p.sheet.fill.drop)
          : p.sheet.ruled
            ? ruledFrom(oc, src.shape, refs, p.sheet.offset, p.sheet.ruled.how, p.sheet.ruled.angle)
            : p.sheet.edges
              ? patch(oc, src.shape, refs, p.sheet.tangent)
              : sheetOf(oc, src.shape, refs, p.sheet.offset);
        local = unplace(oc, made, p.sheet.at);
        open = isSurface(oc, local);
        namer.prefix = "";
      } else
        local =
          p.kind === "solid" && !p.catalogue && !p.blocks
            ? p.coil
              ? coilOf(oc, p.coil)
              : p.sweep
                ? sweepOf(oc, p.sweep, namer)
                : p.loft
                  ? loftOf(oc, p.loft, namer)
                  : p.revolve
                    ? revolveOf(oc, p.revolve, namer)
                    : prismOf(oc, p.prism!, namer)
            : primitive(oc, p);
      // Extrude or Revolve as a surface (#870): the swept walls, without the flat ends.
      if (!kept && sweptOpen) {
        if (!madeOpen) local = uncapped(oc, local, p.prism?.surface ? { across: p.prism.frame.normal } : { round: revolveAxis(p.revolve!) });
        open = true;
        namer.off = true;
      }
      lap(base, !!kept);
      for (let i = 0; i < from; i++) lap(ops[i]!.feature, true);
      let faces = namer.off ? null : namer.namesOf(local);
      for (let i = from; i < ops.length; i++) {
        const o = ops[i]!;
        this.made++;
        // Shapes this step makes fresh (its tool, a slab) are named under its id.
        namer.prefix = `${o.feature}:`;
        try {
          // A mesh that has been converted (#448) and is small enough to name takes these like any body.
          if (p.imported?.mesh && namer.off && MESH_REFUSAL[o.op]) throw new KernelError("failed", MESH_REFUSAL[o.op]!);
          if (open && o.op === "plug")
            throw new KernelError(
              "failed",
              "This mesh has gaps, so it can't be converted. Close them first: Check geometry finds them and offers Close holes.",
            );
          // A surface can be split, along a plane or another surface (#882), but not joined or cut.
          // A mesh with gaps is split the same way (#887): what is left stays open, for Close holes to fill.
          if (open && (o.op === "join" || o.op === "cut" || o.op === "intersect") && !((surfaced || p.imported?.mesh) && (o.along || o.half)))
            throw new KernelError(
              "failed",
              surfaced
                ? "This is a surface, so it can't be combined. Thicken it first."
                : "This mesh has gaps, so it can't be combined. Check geometry finds them and offers the fix.",
            );
          if (open && surfaced && SURFACE_REFUSAL[o.op]) throw new KernelError("failed", SURFACE_REFUSAL[o.op]!);
          // A mesh that came in with gaps is open too, and Thicken is no help to it: the fix is to close them (#869).
          if (open && !surfaced && p.imported?.mesh && GAPS_REFUSAL[o.op]) throw new KernelError("failed", `${GAPS_REFUSAL[o.op]} ${GAPS_FIX}`);
          // A mirrored, turned or moved op (Mirror or Pattern of features): move the body the other way, make the op as
          // it was, and move the body back, which is the op made with its tool moved. The last move is undone first on
          // the way in and made last on the way out.
          const flips = opMoves(o);
          let s = local;
          const move = (m: Parameters<typeof copyShape>[2]) => {
            const next = copyShape(oc, s, m);
            namer.moved(next, s);
            s = next;
          };
          for (let j = flips.length - 1; j >= 0; j--) move(undoMove(flips[j]!));
          // Picks stored by name are found again by name; picks without, or on a body too big to name, by number.
          let refs = o.refs ?? [];
          const edgy = o.op === "fillet" || o.op === "chamfer" || o.op === "extend" || o.op === "untrim";
          const kind = edgy ? "edge" : "face";
          const copyOf = o.from ? sourceOf(o) : -1;
          if (o.from) {
            // A copy (#426): the body is moved back so this copy sits where the original did, so its edges or faces
            // are the ones at the original's picks.
            const at = copyOf >= 0 ? this.picksAt.get(keys[copyOf]!) : undefined;
            if (!at) throw new KernelError("failed", "The step it copies is gone");
            const sigs = elements(oc, s, kind).map((e) => signature(oc, e, kind));
            refs = at.map((a) => match(a, kind, sigs));
            if (refs.some((r) => r < 0)) {
              recovered.push([o.feature, `A copy has no ${kind} where the original's was, so it was left out.`]);
              throw SKIP;
            }
          } else if (o.names?.length && !namer.off) {
            const fs = namer.namesOf(s);
            const r = resolveNames(o.names, edgy ? edgeNames(oc, s, fs) : fs, refs);
            refs = r.refs;
            if (r.recovered) recovered.push([o.feature, "Its edges or faces changed in an earlier step. Check it's on the right ones."]);
          }
          if (FINISH.has(o.op) && !o.from) {
            const els = elements(oc, s, kind);
            this.picksAt.delete(keys[i]!);
            this.picksAt.set(
              keys[i]!,
              refs.filter((r) => els[r]).map((r) => signature(oc, els[r]!, kind)),
            );
            while (this.picksAt.size > PICKS_KEPT) this.picksAt.delete(this.picksAt.keys().next().value!);
          }
          if (o.op === "fillet" || o.op === "chamfer") {
            // On a surface (#883) only an edge two faces share can be rounded or bevelled.
            if (open && surfaced) {
              const free = openEdges(oc, s);
              const els = elements(oc, s, "edge");
              if (refs.some((r) => els[r] && free.some((f) => f.IsSame(els[r]!))))
                throw new KernelError(
                  "failed",
                  `That edge is open: the surface stops there. ${o.op === "fillet" ? "Fillet" : "Chamfer"} needs an edge where two faces meet.`,
                );
            }
            s = (o.op === "fillet" ? fillet : chamfer)(oc, s, refs, o.size ?? 0, namer);
          } else if (o.op === "shell") s = shell(oc, s, refs, o.size ?? 0, o.outside, namer);
          else if (o.op === "pushpull") s = pushPull(oc, s, refs[0] ?? -1, o.size ?? 0, namer);
          else if (o.op === "offsetFace") s = offsetFaces(oc, s, refs, o.size ?? 0, namer);
          else if (o.op === "thicken") {
            s = thicken(oc, s, o.size ?? 0, o.side ?? "out", namer);
            open = false;
          } else if (o.op === "extend") s = extend(oc, s, refs, o.size ?? 0, o.how ?? "natural");
          else if (o.op === "untrim") s = untrim(oc, s, refs);
          else if (o.op === "deleteFace") s = deleteFaces(oc, s, refs);
          else if (o.op === "mergeFaces") s = mergeFaces(oc, s);
          else if (
            (o.op === "closeHoles" || o.op === "removeLoose" || o.op === "joinPieces" || o.op === "fillFace" || o.op === "unface") &&
            this.onTriangles(p, o) &&
            ops.slice(0, i).every((x) => this.onTriangles(p, x))
          ) {
            // A mesh held as triangles is repaired on them (#854), then made a body for the step after it.
            const made = this.meshAfter(p, ops.slice(0, i + 1), quality);
            s = made.shape;
            open = made.open;
          } else if (o.op === "closeHoles") {
            s = closeHoles(oc, s, o.size).shape;
            open = isSurface(oc, s);
          } else if (o.op === "joinPieces") {
            // Only a mesh held as triangles, with nothing but mesh steps before this, can be joined: it is made on them.
            throw new KernelError("failed", "Join pieces works on an imported mesh, before any step that is not a mesh tool or a repair.");
          } else if (o.op === "removeLoose") {
            s = removeLoose(oc, s, o.size).shape;
            open = isSurface(oc, s);
          } else if (o.op === "piece") {
            s = pieceOf(oc, s, o.index ?? 0, o.others ?? 0);
            open = isSurface(oc, s);
          } else if (o.op === "unface") {
            s = withoutFaces(oc, s, refs);
            open = true;
          } else if (o.op === "fillFace") {
            s = eraseAndFill(oc, s, refs);
            open = isSurface(oc, s);
          } else if (o.op === "tessellate") {
            // Tessellate (#896): the body's own triangles, within `size` mm of it, sewn back as a mesh body.
            if (p.imported?.mesh) throw new KernelError("failed", "This body is already a mesh.");
            // A loose bound on the turn between points, so the distance asked for is what sets how fine the mesh is.
            s = meshSolid(oc, welded(triangles(oc, s, o.size ?? 0.1, 1))).shape;
            open = isSurface(oc, s);
            namer.off = true;
            faces = null;
          } else if (o.op === "reduce" || o.op === "smooth" || o.op === "weld" || o.op === "remesh" || o.op === "scale") {
            const name = MESH_STEP[o.op]!;
            const before = ops.slice(0, i);
            if ((!p.imported?.mesh && !before.some((x) => x.op === "tessellate")) || p.copy)
              throw new KernelError("failed", `${name} works on a mesh: an imported STL or 3MF, or a body after Tessellate. This body is not one.`);
            let made: { shape: TopoDS_Shape; open: boolean };
            if (p.imported?.mesh && before.every((x) => this.onTriangles(p, x))) made = this.meshAfter(p, ops.slice(0, i + 1), quality);
            else {
              // After other steps, or on a tessellated body: the triangles the body is made of now.
              if (!this.meshTools) throw new KernelError("failed", "The mesh tools are still loading. Try again in a moment.");
              const t = welded(triangles(oc, s, 1e-3));
              made = meshSolid(oc, meshStep(this.meshTools, t, o));
            }
            s = made.shape;
            open = made.open;
          } else if (o.op === "hole") s = holes(oc, s, o.holes!, namer);
          else if (o.op === "plug") {
            s = plug(oc, s, o.plugs ?? []);
            // With its holes filled a mesh is often a handful of flat faces: few enough to name (#451), so later
            // fillets, sketches and joints find their faces again.
            if (namer.off && count(oc, s, "face") <= NAMING_LIMIT) {
              namer.off = false;
              namer.namesOf(s);
            }
          } else if (this.onTriangles(p, o) && ops.slice(0, i).every((x) => this.onTriangles(p, x))) {
            // A mesh joined or cut on its triangles (#892), then made a body for the step after it.
            const made = this.meshAfter(p, ops.slice(0, i + 1), quality);
            s = made.shape;
            open = made.open;
          } else {
            // A body is built where it stood, then taken into this part's coordinates as they were then.
            let tool: TopoDS_Shape;
            if (o.body) {
              const b = this.solid(o.body, quality);
              tool = unplace(oc, b.shape, o.at ?? { position: p.position, rotation: p.rotation });
              if (b.faces)
                namer.add(
                  tool,
                  b.faces.map((n) => namer.prefix + n),
                );
            } else if (o.half) tool = frontOf(oc, s, o.half);
            else
              tool = o.coil
                ? coilOf(oc, o.coil)
                : o.sweep
                  ? sweepOf(oc, o.sweep, namer)
                  : o.loft
                    ? loftOf(oc, o.loft, namer)
                    : o.rev
                      ? revolveOf(oc, o.rev, namer)
                      : prismOf(oc, o.tool!, namer);
            try {
              if (o.op === "stitch") {
                s = stitch(oc, s, tool, o.size);
                open = isSurface(oc, s);
              } else if (o.op === "trim") s = trim(oc, s, tool, o.drop ?? []);
              else if (o.op === "replaceFace") s = replaceFaces(oc, s, refs, tool, !!o.extend);
              else if (o.along) s = splitBy(oc, s, tool, o.op === "intersect" ? "front" : "back", !!o.extend);
              else if (o.half && open) s = splitAlong(oc, s, o.half, o.op === "intersect" ? "front" : "back");
              else s = boolean(oc, o.op, s, [o.op === "cut" && o.gap ? grow(oc, tool, o.gap) : tool], namer);
            } catch (e) {
              // A mesh with gaps that the solid route could not cut: closed, it is split on its triangles instead.
              if (o.half && isKernelError(e) && p.imported?.mesh && isSurface(oc, s))
                throw new KernelError(
                  "failed",
                  "This mesh has gaps and could not be split here. Close them first: Check geometry finds them and offers Close holes.",
                );
              // A split whose plane misses the body leaves one half empty.
              if (o.half && isKernelError(e)) throw new KernelError("failed", "The plane misses the body, so there is nothing on one side of it");
              throw e;
            }
          }
          for (const m of flips) move(m);
          local = s;
        } catch (e) {
          if (e !== SKIP) failures.push([o.feature, isKernelError(e) ? e.message : "That step could not be made."]);
        }
        faces = namer.off ? null : namer.namesOf(local);
        this.steps.set(keys[i]!, { shape: local, open, failures: [...failures], faces, recovered: [...recovered] });
        lap(o.feature);
      }
      while (this.steps.size > STEPS_KEPT) this.steps.delete(this.steps.keys().next().value!);
      const shape = place(oc, local, { position: p.position, rotation: p.rotation });
      // Placing keeps the faces' order, so the names hold; edges are named from them on the placed shape.
      const names = faces ? { faces, edges: edgeNames(oc, shape, faces) } : undefined;
      const body = { mesh: p.pcb && !ops.length ? this.sharedMesh(p, local, quality) : tessellate(oc, shape, quality), measure: measure(oc, shape), names };
      // Only a surface made here says so: an imported mesh with gaps is still drawn and handled as the solid it stands
      // for.
      if (surfaced && isSurface(oc, shape)) {
        body.mesh = { ...body.mesh, open: true };
        // OCCT sums a volume even for an open sheet; a surface holds none.
        body.measure = { ...body.measure, volume: 0 };
      }
      hit = { shape, body, bytes: bodyBytes(body), faces, failures, recovered };
      this.cache.set(k, hit);
      // Meshing counts towards the last step's time, and doesn't make a reused step new.
      lap(ops.at(-1)?.feature ?? base, from === ops.length && !!kept);
    }
    // A body from the cache still reports the steps it couldn't make or found again by name.
    this.opFailures.push(...hit.failures);
    this.opRecovered.push(...hit.recovered);
    return hit;
  }

  /** A board part's mesh: its shape's own, meshed once, moved to where this part stands. */
  private sharedMesh(p: Part, local: TopoDS_Shape, quality: Quality): BodyMesh {
    const k = partKey({ ...p, position: { x: 0, y: 0, z: 0 }, rotation: undefined }, quality);
    let mesh = this.shapes.get(k);
    if (mesh) {
      this.shapes.delete(k);
      this.shared++;
    } else mesh = tessellate(this.oc, local, quality);
    this.shapes.set(k, mesh);
    while (this.shapes.size > SHAPES_KEPT) this.shapes.delete(this.shapes.keys().next().value!);
    const r = p.rotation ?? { x: 0, y: 0, z: 0 };
    return moveMesh(mesh, placeMatrix([p.position.x, p.position.y, p.position.z], [r.x, r.y, r.z]));
  }

  useBlobs(doc: ModelDoc): void {
    this.blobs = doc.blobs ?? {};
    for (const k of this.files.keys()) if (!(k in this.blobs)) this.files.delete(k);
    for (const k of this.skinFiles.keys()) if (!(k in this.blobs)) this.skinFiles.delete(k);
    for (const k of this.skinsMade.keys()) if (!(k.slice(0, k.indexOf("|")) in this.blobs)) this.skinsMade.delete(k);
  }

  /**
   * Builds the first `upTo` features. `cancelled` is checked between parts; `progress` hears how many of the steps are
   * done after each part (#76).
   */
  build(
    doc: ModelDoc,
    upTo = doc.features.length,
    quality: Quality = "fast",
    cancelled: () => boolean = () => false,
    progress?: (done: number, total: number) => void,
  ): ModelResult {
    const t0 = performance.now();
    const { parts, failed } = build(doc, upTo);
    this.useBlobs(doc);
    const bodies: BuiltBody[] = [];
    const out: [string, string][] = [...failed];
    this.used.clear();
    this.opFailures = [];
    this.opRecovered = [];
    this.made = 0;
    this.shared = 0;
    this.times = [];
    this.makerOf = new Map(parts.flatMap((p) => (makers(doc, p.id) ? [[p.id, makers(doc, p.id)!.id]] : [])));
    const total = parts.reduce((n, p) => n + 1 + (p.ops?.length ?? 0), 0);
    let done = 0;
    for (const p of parts) {
      if (cancelled()) throw new KernelError("cancelled", "Stopped.");
      try {
        bodies.push({ id: p.id, ...this.solid(p, quality).body });
      } catch (e) {
        const why = isKernelError(e) ? e.message : "This part could not be built.";
        const f = makers(doc, p.id);
        if (f) out.push([f.id, why]);
      }
      done += 1 + (p.ops?.length ?? 0);
      progress?.(done, total);
    }
    // A body used as a tool reports its steps again: once each.
    for (const f of this.opFailures) if (!out.some(([id, why]) => id === f[0] && why === f[1])) out.push(f);
    const cache = this.trim();
    // A step that failed doesn't also need a warning that its picks moved.
    const failedIds = new Set(out.map(([id]) => id));
    const recovered = this.opRecovered.filter(([id], i, all) => !failedIds.has(id) && all.findIndex(([x]) => x === id) === i);
    return { bodies, failed: out, ms: performance.now() - t0, made: this.made, shared: this.shared, recovered, timings: this.timings(doc), cache };
  }

  /**
   * Drops the least recently used bodies until the cache is within CACHE_LIMIT, keeping those the last build used, so
   * memory stays flat across many edits while undo and scrubbing stay quick.
   */
  private trim(limit = this.limit): ModelResult["cache"] {
    let bytes = 0;
    for (const h of this.cache.values()) bytes += h.bytes;
    for (const [k, h] of this.cache) {
      if (this.cache.size <= limit.bodies && bytes <= limit.bytes) break;
      if (this.used.has(k)) continue;
      this.cache.delete(k);
      bytes -= h.bytes;
    }
    return { bodies: this.cache.size, bytes, steps: this.steps.size };
  }

  /** The cache's keys, oldest first, for tests. */
  cachedKeys(): string[] {
    return [...this.cache.keys()];
  }

  /** Each step's time on the last build, summed over the bodies it made, in timeline order. */
  private timings(doc: ModelDoc): StepTiming[] {
    const by = new Map<string, StepTiming>();
    for (const t of this.times) {
      const x = by.get(t.feature);
      if (x) by.set(t.feature, { feature: t.feature, ms: x.ms + t.ms, cached: x.cached && t.cached });
      else by.set(t.feature, { ...t });
    }
    const order = new Map(doc.features.map((f, i) => [f.id, i]));
    return [...by.values()].sort((a, b) => (order.get(a.feature) ?? 1e9) - (order.get(b.feature) ?? 1e9));
  }

  /** Views already worked out, by what they show and from where, least recently used first. */
  private views = new Map<string, ModelView>();

  /**
   * A flat view of the model for a drawing (#558): the bodies asked for, as they stand at the document's pose, seen
   * from `frame`. Kept by what makes each body, where it stands and how it is seen, so opening a drawing again, moving
   * a view on its sheet or changing a body the view doesn't show costs nothing. `project` is `projectView`, handed in
   * so the worker can load it the first time a drawing asks.
   */
  view(doc: ModelDoc, upTo = doc.features.length, req: ModelViewRequest, project: typeof projectView): ModelView {
    const built = build(doc, upTo);
    if ("sketch" in req.shows) {
      // A sketch's own curves (drawings from sketches): flat already, so no OpenCascade and nothing to keep.
      const id = req.shows.sketch;
      return sketchView(built.sketches.find((s) => s.id === id)?.sketch, req.frame, id);
    }
    const { parts, joints, links, drives, components } = built;
    this.useBlobs(doc);
    let wanted: (id: string) => boolean = () => true;
    if ("bodies" in req.shows) {
      const ids = new Set(req.shows.bodies);
      wanted = (id) => ids.has(id);
    } else if ("component" in req.shows) {
      // The component's own bodies and those of every component nested in it.
      const inside = new Set([req.shows.component]);
      for (let grew = true; grew;) {
        grew = false;
        for (const c of components) if (c.parent && inside.has(c.parent) && !inside.has(c.id)) grew = !!inside.add(c.id);
      }
      const ids = new Set(components.filter((c) => inside.has(c.id)).flatMap((c) => c.parts));
      wanted = (id) => ids.has(id);
    }
    const byLink = doc.pose ? linkTransforms(joints, resolvePose(drives, doc.pose), poseNesting(built)) : new Map();
    const linkOf = new Map<string, string>();
    for (const l of links) for (const id of l.parts) linkOf.set(id, l.id);
    const asMade = "bodies" in req.shows && !!req.shows.asMade;
    const shown = parts.filter((p) => !p.hole && !p.hidden && wanted(p.id));
    // As made: a track's link taken back off the track (its copy's place undone) and no pose, so it lies as drawn.
    const moves = shown.map((p) =>
      asMade ? (p.copy && "place" in p.copy.by ? mat4InvertRigid(p.copy.by.place) : undefined) : byLink.get(linkOf.get(p.id) ?? ""),
    );
    const key = canonical([
      shown.map((p, i) => [partKey(p, "fast"), moves[i] ?? null]),
      req.frame,
      req.hidden ?? true,
      req.smooth ?? true,
      req.trace ?? true,
      req.cut ?? null,
      req.explode || 0,
    ]);
    const had = this.views.get(key);
    if (had) {
      // Used again: move it to the fresh end.
      this.views.delete(key);
      this.views.set(key, had);
      return { ...had, bodies: shown.map((p) => p.id), ms: 0 };
    }
    const t0 = performance.now();
    const solids: Solid[] = [];
    const ids: string[] = [];
    shown.forEach((p, i) => {
      try {
        const s = this.solid(p);
        solids.push(moves[i] ? { ...s, shape: moved(this.oc, s.shape, moves[i]) } : s);
        ids.push(p.id);
      } catch {
        // A body that can't build has nothing to draw; the timeline already says why.
      }
    });
    if (req.explode && req.explode > 0 && solids.length > 1) {
      // Exploded (#574): every group of bodies moves out from the middle of them all, as one.
      const held = new Map<string, string>();
      for (const c of components) for (const id of c.parts) held.set(id, c.id);
      let groups = ids.map((id) => held.get(id) ?? `body ${id}`);
      if (new Set(groups).size < 2) groups = ids.map((id) => `body ${id}`);
      const boxes = solids.map((s) => boundingBox(this.oc, s.shape));
      const round = (list: typeof boxes) => {
        const lo = [0, 1, 2].map((k) => Math.min(...list.map((b) => b.min[k]!)));
        const hi = [0, 1, 2].map((k) => Math.max(...list.map((b) => b.max[k]!)));
        return lo.map((v, k) => (v + hi[k]!) / 2);
      };
      const middle = round(boxes);
      const by = new Map<string, number[]>();
      for (const g of new Set(groups)) {
        const c = round(boxes.filter((_, i) => groups[i] === g));
        by.set(
          g,
          c.map((v, k) => (v - middle[k]!) * req.explode!),
        );
      }
      solids.forEach((s, i) => {
        const d = by.get(groups[i]!)!;
        if (d.some((v) => Math.abs(v) > 1e-9))
          solids[i] = { ...s, shape: moved(this.oc, s.shape, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0]!, d[1]!, d[2]!, 1]) };
      });
    }
    const flat = project(
      this.oc,
      solids.map((s) => s.shape),
      req.frame,
      req,
    );
    const source = (body: number, kind: "edge" | "face", index: number): ViewSource => {
      const names = solids[body]!.body.names;
      const name = kind === "edge" ? names?.edges[index] : names?.faces[index];
      return name === undefined ? { body: ids[body]!, kind, index } : { body: ids[body]!, kind, index, name };
    };
    const view: ModelView = {
      edges: flat.edges.map(({ from, ...e }) =>
        from ? { ...e, source: from.edge !== undefined ? source(from.body, "edge", from.edge) : source(from.body, "face", from.face!) } : e,
      ),
      box: flat.box,
      rounds: flat.rounds.map(({ body, face, ...r }) => ({ ...r, source: source(body, "face", face) })),
      bodies: ids,
      ms: performance.now() - t0,
    };
    if (flat.cuts) view.cuts = flat.cuts.map((c) => ({ body: ids[c.body]!, outline: c.outline }));
    this.views.set(key, view);
    while (this.views.size > VIEWS_KEPT) this.views.delete(this.views.keys().next().value!);
    return view;
  }

  /** Mating faces (#184) between the bodies that print, as built up to `upTo`. */
  mates(doc: ModelDoc, upTo = doc.features.length, limit = 1): Mate[] {
    const { parts } = build(doc, upTo);
    this.useBlobs(doc);
    const bodies: { id: string; shape: TopoDS_Shape }[] = [];
    for (const p of parts) {
      if (!printed(p)) continue;
      try {
        bodies.push({ id: p.id, shape: this.solid(p).shape });
      } catch {
        // A body that can't build has no faces to check; the timeline already says why.
      }
    }
    return findMates(this.oc, bodies, limit);
  }

  /**
   * Bodies that overlap or touch at the document's pose (#178), as built up to `upTo`. Holes never clash; reference
   * bodies only when asked; bodies in one link only when asked.
   */
  clashes(
    doc: ModelDoc,
    upTo = doc.features.length,
    opts: { sameLink?: boolean; references?: boolean; cancelled?: () => boolean; progress?: (f: number) => void } = {},
  ): Clash[] {
    const built = build(doc, upTo);
    const { parts, joints, links, drives } = built;
    const components = poseNesting(built);
    this.useBlobs(doc);
    const byLink = doc.pose ? linkTransforms(joints, resolvePose(drives, doc.pose), components) : new Map();
    const linkOf = new Map<string, string>();
    for (const l of links) for (const id of l.parts) linkOf.set(id, l.id);
    const bodies = [];
    for (const p of parts) {
      if (p.hole || (p.reference && !opts.references)) continue;
      try {
        const link = linkOf.get(p.id);
        bodies.push({ id: p.id, shape: this.solid(p).shape, link, move: link ? byLink.get(link) : undefined });
      } catch {
        // A body that can't build has nothing to clash with; the timeline already says why.
      }
    }
    return findClashes(this.oc, bodies, opts);
  }

  /**
   * The clash sweep (#179): each joint through its range, or all together, at the document's pose otherwise, as built up
   * to `upTo`. Bodies are meshed once for the fast test; the exact check settles the ends of each range. Holes never
   * clash; reference bodies only when asked.
   */
  sweep(doc: ModelDoc, upTo = doc.features.length, opts: SweepOptions & { references?: boolean } = {}): SweepResult {
    const { parts, joints, links, drives } = build(doc, upTo);
    this.useBlobs(doc);
    const linkOf = new Map<string, string>();
    for (const l of links) for (const id of l.parts) linkOf.set(id, l.id);
    const bodies = [];
    const shapes = new Map<string, TopoDS_Shape>();
    for (const p of parts) {
      if (p.hole || (p.reference && !opts.references)) continue;
      try {
        const shape = this.solid(p).shape;
        const k = partKey(p, "fast");
        let tree = this.trees.get(k);
        if (!tree) {
          tree = meshTree(triangles(this.oc, shape, 0.05));
          if (this.trees.size > 200) this.trees.clear();
          this.trees.set(k, tree);
        }
        shapes.set(p.id, shape);
        bodies.push({ id: p.id, link: linkOf.get(p.id), tree });
      } catch {
        // A body that can't build has nothing to clash with; the timeline already says why.
      }
    }
    return sweepClashes(
      joints,
      drives,
      doc.pose,
      bodies,
      (a, b, at) => overlapsAt(this.oc, shapes.get(a.id)!, a.link ? at.get(a.link) : undefined, shapes.get(b.id)!, b.link ? at.get(b.link) : undefined),
      opts,
    );
  }

  /**
   * Mass properties (#174) of each body that has mass, as built up to `upTo`: printed bodies as a shell and infill of
   * the document's material, and any body with a datasheet mass (its own, or its catalogue part's) as uniform at that
   * mass. Holes and reference bodies without a datasheet mass weigh nothing and are left out.
   */
  mass(doc: ModelDoc, upTo = doc.features.length): BodyMass[] {
    const { parts } = build(doc, upTo);
    this.useBlobs(doc);
    const material = materialOf(doc.print?.material);
    const infill = doc.print?.infill ?? DEFAULT_INFILL;
    const out: BodyMass[] = [];
    for (const p of parts) {
      const datasheet = p.mass ?? p.catalogue?.mass;
      if (p.hole || (p.reference && datasheet === undefined)) continue;
      let shape: TopoDS_Shape | null = null;
      let m: Measure;
      try {
        const s = this.solid(p);
        m = s.body.measure;
        try {
          shape = s.shape;
        } catch (e) {
          // A mesh too big for a solid body (#854) is still weighed, from its volume and area.
          if (!s.light) throw e;
        }
      } catch {
        continue;
      }
      const full: VolumeProps = { volume: m.volume, centroid: m.centroid, inertia: m.inertia };
      if (datasheet !== undefined) {
        out.push({ id: p.id, ...scaledTo(full, datasheet), method: "datasheet" });
        continue;
      }
      const core = shape ? this.core(p, shape, m) : null;
      if (core) out.push({ id: p.id, ...shellAndInfill(full, core, material.density, infill), method: "shell" });
      else {
        const estimate = estimateWeight({ volume: m.volume, area: m.area, density: material.density, infill });
        out.push({ id: p.id, ...scaledTo(full, estimate), method: "uniform" });
      }
    }
    return out;
  }

  /** A body's infill core: its volume properties, cached by its shape; null when there's none (too thin, or failed). */
  private core(p: Part, shape: TopoDS_Shape, m: Measure): VolumeProps | null {
    const k = partKey(p, "fast");
    if (this.cores.has(k)) return this.cores.get(k)!;
    let v: VolumeProps | null = null;
    // A body thinner than the shell is solid all through: no core.
    const thin = Math.min(...[0, 1, 2].map((i) => m.bbox.max[i]! - m.bbox.min[i]!)) <= 2 * SHELL_MM;
    const inner = thin ? null : inset(this.oc, shape, SHELL_MM);
    if (inner) {
      const c = measure(this.oc, inner);
      if (c.volume > 0 && c.volume < m.volume) v = { volume: c.volume, centroid: c.centroid, inertia: c.inertia };
    } else if (thin) v = { volume: 0, centroid: m.centroid, inertia: [0, 0, 0, 0, 0, 0] };
    if (this.cores.size > 200) this.cores.clear();
    this.cores.set(k, v);
    return v;
  }
  private cores = new Map<string, VolumeProps | null>();

  /** Measures one or two picks (#71) on the model as built up to `upTo`, from the cached solids. */
  measure(doc: ModelDoc, refs: TopoRef[], upTo = doc.features.length): MeasureResult {
    const { parts } = build(doc, upTo);
    this.useBlobs(doc);
    const picked = refs.slice(0, 2).map((r) => {
      const p = parts.find((x) => x.id === r.body);
      if (!p) throw new KernelError("reference-missing", "That body is not in the model any more.");
      const { shape } = this.solid(p);
      return { sub: subShape(this.oc, shape, r), info: describe(this.oc, shape, r) };
    });
    const [a, b] = picked;
    return { items: picked.map((x) => x.info), pair: a && b ? between(this.oc, a.sub, b.sub, a.info, b.info) : undefined };
  }
}
