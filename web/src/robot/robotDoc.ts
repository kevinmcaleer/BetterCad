/**
 * Opens a robot: a .zip with a URDF and its meshes, as Snakie sends one and as BetterCad's own URDF export writes it.
 * Each link with a shape becomes a component standing where the robot has it, and each joint a joint. Boxes, cylinders
 * and spheres come in as BetterCad's own, so they can be changed; meshes come in as mesh bodies.
 *
 * Units and frames: URDF is in metres and radians with Z up, each link in the frame of the joint it hangs from. A
 * BetterCad joint's origin and axis are in the world, in mm, so every pose is worked out from the root down. A mesh is
 * written again in the world's frame, because an import stands with its bottom centre at a point and has no turn.
 *
 * Pure but for DOMParser, so the tests run it as the app does.
 */
import { baseName, blobHash, toBase64 } from "@bettercad/kernel";
import { readStl, writeStl } from "@bettercad/kernel/mesh-files";
import {
  addDrive,
  addImport,
  addJoint,
  makeComponent,
  mat4Mul,
  newDoc,
  newId,
  placeMatrix,
  placeOf,
  setLook,
  type JointKind,
  type Mat4,
  type PartKind,
  type V3,
  type Vec3,
  type ModelDoc,
} from "../state/document";

/** `snakie.json`, beside the URDF: what each link is called in Snakie, and which are parts you buy. */
export interface RobotNotes {
  name?: string;
  parts?: Record<string, { name?: string; bought?: boolean }>;
}

export interface OpenedRobot {
  doc: ModelDoc;
  components: number;
  joints: number;
  /** Whether any body came in as a reference: a part you buy, there to design around. */
  bought: boolean;
  /** Shapes that couldn't be brought in, by file name. */
  left: string[];
}

const NO_ROBOT = "There's no robot in that .zip. It needs a .urdf file and its meshes.";
const KINDS: Record<string, JointKind> = { revolute: "revolute", continuous: "continuous", prismatic: "prismatic", fixed: "fixed" };
const DEG = 180 / Math.PI;

const kids = (e: Element | null | undefined, tag: string) => [...(e?.children ?? [])].filter((c) => c.localName === tag);
const kid = (e: Element | null | undefined, tag: string) => kids(e, tag)[0];
const num = (s: string | null | undefined, or = 0) => {
  const v = Number(s);
  return s && Number.isFinite(v) ? v : or;
};
const three = (s: string | null | undefined, or: V3 = [0, 0, 0]): V3 => {
  const v = (s ?? "").trim().split(/\s+/).map(Number);
  return v.length === 3 && v.every(Number.isFinite) ? (v as V3) : or;
};
const round = (v: number, to = 1e6) => Math.round(v * to) / to + 0;

/** An `<origin>`, in mm. URDF's rpy turns about X, then Y, then Z, as `placeMatrix` does. */
function originOf(e: Element | undefined): Mat4 {
  const o = kid(e, "origin");
  const p = three(o?.getAttribute("xyz"));
  const r = three(o?.getAttribute("rpy"));
  return placeMatrix([p[0] * 1000, p[1] * 1000, p[2] * 1000], [r[0] * DEG, r[1] * DEG, r[2] * DEG]);
}
const point = (m: Mat4, p: V3): V3 => [0, 1, 2].map((i) => m[i]! * p[0] + m[4 + i]! * p[1] + m[8 + i]! * p[2] + m[12 + i]!) as V3;
const direction = (m: Mat4, p: V3): V3 => [0, 1, 2].map((i) => m[i]! * p[0] + m[4 + i]! * p[1] + m[8 + i]! * p[2]) as V3;

interface UrdfJoint {
  name: string;
  kind: JointKind;
  parent: string;
  child: string;
  at: Mat4;
  axis: V3;
  lower: number;
  upper: number;
  mimic?: { joint: string; multiplier: number };
}

function readJoint(e: Element): UrdfJoint | null {
  const parent = kid(e, "parent")?.getAttribute("link");
  const child = kid(e, "child")?.getAttribute("link");
  if (!parent || !child) return null;
  const limit = kid(e, "limit");
  const mimic = kid(e, "mimic");
  const by = mimic?.getAttribute("joint");
  return {
    name: e.getAttribute("name") ?? "",
    kind: KINDS[e.getAttribute("type") ?? ""] ?? "fixed",
    parent,
    child,
    at: originOf(e),
    axis: three(kid(e, "axis")?.getAttribute("xyz"), [1, 0, 0]),
    lower: num(limit?.getAttribute("lower")),
    upper: num(limit?.getAttribute("upper")),
    ...(by ? { mimic: { joint: by, multiplier: num(mimic?.getAttribute("multiplier"), 1) } } : {}),
  };
}

/** The colour of a `<material>`, its own or the robot's by that name, as "#rrggbb". */
function colourOf(material: Element | undefined, robot: Element): string | undefined {
  const own = kid(material, "color") ?? kid(kids(robot, "material").find((m) => m.getAttribute("name") === material?.getAttribute("name")) ?? null, "color");
  const v = (own?.getAttribute("rgba") ?? "").trim().split(/\s+/).map(Number);
  if (v.length < 3 || !v.every(Number.isFinite)) return undefined;
  const hex = (x: number) =>
    Math.round(Math.min(1, Math.max(0, x)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${v.slice(0, 3).map(hex).join("")}`;
}

/** A mesh's file in the .zip: by its path from the URDF, then by the end of its path, which finds `package://` ones. */
function findFile(files: Map<string, Uint8Array>, dir: string, ref: string): Uint8Array | undefined {
  const path = ref.replace(/^(package|file):\/\/+/i, "").replace(/\\/g, "/");
  const out: string[] = [];
  for (const s of `${dir}${path}`.split("/")) {
    if (s === "..") out.pop();
    else if (s && s !== ".") out.push(s);
  }
  const direct = files.get(out.join("/"));
  if (direct) return direct;
  const parts = path.split("/").filter((s) => s && s !== "." && s !== "..");
  for (let i = 0; i < parts.length; i++) {
    const tail = parts.slice(i).join("/").toLowerCase();
    for (const [name, data] of files) if (name.toLowerCase() === tail || name.toLowerCase().endsWith(`/${tail}`)) return data;
  }
  return undefined;
}

/** Whether a .zip's files hold a robot. */
export const urdfIn = (files: Map<string, Uint8Array>): string | undefined =>
  [...files.keys()].filter((n) => /\.urdf$/i.test(n)).sort((a, b) => a.split("/").length - b.split("/").length)[0];

export function robotDoc(files: Map<string, Uint8Array>, fileName: string): OpenedRobot {
  const path = urdfIn(files);
  if (!path) throw new Error(NO_ROBOT);
  const dir = path.slice(0, path.lastIndexOf("/") + 1);
  const text = new TextDecoder();
  const xml = new DOMParser().parseFromString(text.decode(files.get(path)), "application/xml");
  const robot = xml.documentElement;
  if (xml.querySelector("parsererror") || robot.localName !== "robot") throw new Error("That robot's .urdf file is damaged.");
  let notes: RobotNotes = {};
  try {
    const n: unknown = JSON.parse(text.decode(files.get(`${dir}snakie.json`)) || "{}");
    if (n && typeof n === "object") notes = n as RobotNotes;
  } catch {
    // Only names are lost: the robot still opens.
  }

  const links = new Map(kids(robot, "link").map((l) => [l.getAttribute("name") ?? "", l]));
  const above = new Map<string, UrdfJoint>();
  for (const e of kids(robot, "joint")) {
    const j = readJoint(e);
    if (j && links.has(j.parent) && links.has(j.child) && !above.has(j.child)) above.set(j.child, j);
  }

  // Where each link stands, parents first. A loop in the file has no root, so its links are never reached.
  const world = new Map<string, Mat4>();
  const order = [...links.keys()].filter((l) => !above.has(l));
  for (const l of order) world.set(l, placeMatrix([0, 0, 0], [0, 0, 0]));
  for (const l of order)
    for (const [child, j] of above)
      if (j.parent === l && !world.has(child)) {
        world.set(child, mat4Mul(world.get(l)!, j.at));
        order.push(child);
      }

  let doc = newDoc(notes.name?.trim() || robot.getAttribute("name")?.trim() || baseName(fileName));
  const left: string[] = [];
  const component = new Map<string, string>();
  let bought = false;
  for (const link of order) {
    const note = notes.parts && Object.hasOwn(notes.parts, link) ? notes.parts[link] : undefined;
    const name = note?.name?.trim() || link;
    const ids: string[] = [];
    const colours = new Map<string, string>();
    for (const visual of kids(links.get(link), "visual")) {
      const at = mat4Mul(world.get(link)!, originOf(visual));
      const shape = kid(visual, "geometry")?.children[0];
      if (!shape) continue;
      const id = newId();
      const title = ids.length ? `${name} ${ids.length + 1}` : name;
      if (shape.localName === "mesh") {
        const ref = shape.getAttribute("filename") ?? "";
        const file = findFile(files, dir, ref);
        const scale = three(shape.getAttribute("scale"), [1, 1, 1]);
        const made = file && /\.stl$/i.test(ref) ? standing(file, at, scale) : null;
        if (!made) {
          left.push(ref.split("/").pop() || "a mesh");
          continue;
        }
        const bytes = new Uint8Array(writeStl(name, [{ name, triangles: made.triangles }]));
        doc = addImport(doc, {
          file: ref.split("/").pop()!,
          format: "stl",
          blob: blobHash(bytes),
          data: toBase64(bytes),
          bodies: [{ id, name: title }],
          position: made.position,
        });
      } else {
        const own = primitive(shape);
        if (!own) {
          left.push(shape.localName);
          continue;
        }
        // BetterCad's shapes stand on their base; URDF's are about their middle.
        const { position: p, rotation: r } = placeOf(mat4Mul(at, placeMatrix([0, 0, -own.size.z / 2], [0, 0, 0])));
        doc = {
          ...doc,
          features: [
            ...doc.features,
            {
              id: newId("f"),
              type: "add",
              name: title,
              part: { id, name: title, kind: own.kind, position: { x: p[0], y: p[1], z: p[2] }, size: own.size },
            },
            ...(r.some((v) => v)
              ? [{ id: newId("f"), type: "move" as const, name: `Turn ${title}`, parts: [id], position: {}, rotation: { x: r[0], y: r[1], z: r[2] } }]
              : []),
          ],
        };
      }
      ids.push(id);
      const colour = colourOf(kid(visual, "material"), robot);
      if (colour) colours.set(id, colour);
    }
    if (!ids.length) continue;
    const id = newId("f");
    doc = makeComponent(doc, ids, id, undefined, undefined, name);
    component.set(link, id);
    const grams = num(kid(kid(links.get(link), "inertial"), "mass")?.getAttribute("value")) * 1000;
    if (note?.bought) bought = true;
    doc = setLook(doc, ids, (b) => ({
      ...(note?.bought ? { reference: true } : {}),
      ...(colours.has(b) ? { colour: colours.get(b)! } : {}),
      // Shared between a link's bodies, so the component weighs what the robot says.
      ...(grams > 0 ? { mass: round(grams / ids.length, 1e3) } : {}),
    }));
  }
  if (!component.size) throw new Error(left.length ? "That robot has no shapes BetterCad can read. It needs STL meshes." : "That robot has no shapes yet.");

  // The joints. A link with no shape has no component, so what hangs from it hangs from the next one up with a shape,
  // on whichever joint between the two moves.
  const made = new Map<string, { id: string; kind: JointKind }>();
  for (const link of order) {
    const child = component.get(link);
    let j = above.get(link);
    if (!child || !j) continue;
    let up = j.parent;
    while (!component.has(up) && above.has(up)) {
      const next = above.get(up)!;
      if (j.kind === "fixed" && next.kind !== "fixed") j = next;
      up = next.parent;
    }
    const frame = world.get(j.child)!;
    const axis = direction(frame, j.axis);
    const l = Math.hypot(...axis);
    const unit = j.kind === "revolute" ? DEG : j.kind === "prismatic" ? 1000 : 0;
    const id = newId("f");
    doc = addJoint(
      doc,
      {
        kind: j.kind,
        child,
        parent: component.get(up) ?? null,
        origin: point(frame, [0, 0, 0]).map((v) => round(v)) as V3,
        axis: (l > 1e-9 ? axis.map((v) => round(v / l)) : [0, 0, 1]) as V3,
        lower: round(Math.min(j.lower, j.upper) * unit),
        upper: round(Math.max(j.lower, j.upper) * unit),
      },
      id,
    );
    if (j.name) doc = { ...doc, features: doc.features.map((f) => (f.id === id ? { ...f, name: j!.name } : f)) };
    if (!made.has(j.name)) made.set(j.name, { id, kind: j.kind });
  }
  for (const j of above.values()) {
    const driven = made.get(j.name);
    const driver = j.mimic && made.get(j.mimic.joint);
    if (!driven || !driver || driven.kind === "fixed" || driver.kind === "fixed" || !j.mimic!.multiplier) continue;
    // URDF's ratio is in radians and metres; BetterCad's in degrees and mm.
    const per = (k: JointKind) => (k === "prismatic" ? 1000 : DEG);
    const ratio = round((j.mimic!.multiplier * per(driven.kind)) / per(driver.kind));
    doc = addDrive(doc, { kind: "custom", driver: driver.id, driven: driven.id, ratio: Math.abs(ratio), ...(ratio < 0 ? { reverse: true } : {}) });
  }
  return { doc, components: component.size, joints: made.size, bought, left };
}

/** A URDF box, cylinder or sphere as BetterCad's own, in mm. */
function primitive(e: Element): { kind: PartKind; size: Vec3 } | null {
  if (e.localName === "box") {
    const [x, y, z] = three(e.getAttribute("size")).map((v) => round(v * 1000)) as V3;
    return x > 0 && y > 0 && z > 0 ? { kind: "box", size: { x, y, z } } : null;
  }
  const d = round(num(e.getAttribute("radius")) * 2000);
  if (!(d > 0)) return null;
  if (e.localName === "sphere") return { kind: "sphere", size: { x: d, y: d, z: d } };
  const h = round(num(e.getAttribute("length")) * 1000);
  return e.localName === "cylinder" && h > 0 ? { kind: "cylinder", size: { x: d, y: d, z: h } } : null;
}

/** An STL's triangles where the robot has them, in mm, and the bottom centre an import of them stands at. */
function standing(file: Uint8Array, at: Mat4, scale: V3): { triangles: Float32Array; position: Vec3 } | null {
  let t: Float32Array;
  try {
    t = readStl(file.slice().buffer);
  } catch {
    return null;
  }
  if (!t.length) return null;
  const out = new Float32Array(t.length);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) {
    const p = point(at, [t[i]! * scale[0] * 1000, t[i + 1]! * scale[1] * 1000, t[i + 2]! * scale[2] * 1000]);
    for (let k = 0; k < 3; k++) {
      out[i + k] = p[k]!;
      lo[k] = Math.min(lo[k]!, out[i + k]!);
      hi[k] = Math.max(hi[k]!, out[i + k]!);
    }
  }
  if (!lo.every(Number.isFinite) || !hi.every(Number.isFinite)) return null;
  // A mirrored mesh is inside out until each triangle is turned over.
  if (scale[0] * scale[1] * scale[2] < 0)
    for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) [out[i + 3 + k], out[i + 6 + k]] = [out[i + 6 + k]!, out[i + 3 + k]!];
  return { triangles: out, position: { x: (lo[0]! + hi[0]!) / 2, y: (lo[1]! + hi[1]!) / 2, z: lo[2]! } };
}

/** What the notice says once a robot is open. */
export function robotNotice(r: OpenedRobot): string {
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
  const left = r.left.length ? ` Not brought in: ${[...new Set(r.left)].join(", ")}. BetterCad reads STL meshes.` : "";
  return `Opened ${r.doc.name}: ${n(r.components, "component")}${r.joints ? ` and ${n(r.joints, "joint")}` : ""}.${
    r.bought ? " The see-through parts are ones you buy, to design around." : ""
  }${left}`;
}
