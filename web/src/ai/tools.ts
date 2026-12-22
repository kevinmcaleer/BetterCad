/**
 * ASK AI: WHAT THE AI CAN DO TO A MODEL
 * =============================================================================
 *
 * People asked for an MCP into BetterCad; what they want is to describe a part and get a model (Kev, 2026-12-07). So
 * the AI builds with the same document actions the tools use: every call here makes ordinary timeline steps (Box 1,
 * Move 2, Group 1…), which the person can edit, scrub and undo like their own. Nothing here is a script or a mesh.
 *
 * Pure: `runTool(doc, name, input)` returns the next document and a short result for the AI to read. The panel
 * applies every call of one answer as a single undo step. The same list could later be offered over MCP or WebMCP.
 */
import {
  DEFAULT_SIZE,
  PRIMITIVES,
  addCombine,
  addParam,
  addPart,
  addPattern,
  build,
  changeParts,
  duplicateParts,
  groupParams,
  newId,
  paramNameProblem,
  paramScope,
  placePart,
  relinkSketches,
  removeParts,
  setExpr,
  setLook,
  updateParam,
  makeComponent,
  moveInto,
  stampComponent,
  type Feature,
  type ModelDoc,
  type Part,
  type Vec3,
} from "@bettercad/kernel/document";
import { evaluate } from "@bettercad/ui";
import { SKETCH_TOOLS, describeSketches, isSketchTool, runSketchTool, type SketchSolver } from "./sketchTools";

export type { SketchSolver } from "./sketchTools";

/** One tool, as every provider describes it: a name, what it does, and a JSON schema for its input. */
export interface AiTool {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties?: false };
}

/** What a call did: the next document (or the same one), and what to tell the AI. */
export interface ToolOutcome {
  doc: ModelDoc;
  /** For the AI: what happened, with ids and the steps made. */
  result: string;
  /** For the person: the same without the ids. */
  note?: string;
  error?: boolean;
  /** Bodies the call made, so the panel can pick them when the answer is done. */
  made?: string[];
  /** The plan the AI shared, or the steps it finished (the plan tool). */
  plan?: { steps?: string[]; done?: number[] };
  /** The request is for a circuit board: Ask AI opens Electronics and asks again there, starting from the schematic. */
  electronics?: boolean;
  /** Something to show the person in the chat as it is: the parts and what each is for, the request ticked off, a second opinion. */
  card?: AiCard;
}

/** A card in the Ask AI chat that shows the circuit's own words, not the AI's (Kev, 2026-12-22). */
export type AiCard =
  | { kind: "parts"; rows: { ref: string; what: string; why: string | null; block?: string }[]; flags: string[] }
  | { kind: "needs"; rows: { text: string; state: "met" | "missing" | "broken"; by: string }[] }
  | { kind: "review"; does: string; missing: string[]; concerns: string[] };

/** The tool that hands a circuit or PCB request over to the Electronics workspace (Kev, 2026-12-21). */
export const OPEN_ELECTRONICS = "open_electronics";

const num = { anyOf: [{ type: "number" }, { type: "string" }] };
const vec = (what: string) => ({
  type: "object",
  description: `${what}, mm. Each axis is a number or an expression using parameters, such as "width + 4".`,
  properties: { x: num, y: num, z: num },
  additionalProperties: false,
});
const ids = (what: string) => ({ type: "array", items: { type: "string" }, description: `${what}: body ids or names from get_model.` });

const BASE_TOOLS: AiTool[] = [
  {
    name: "plan",
    description:
      "Show the person your plan, and tick it off as you go. Before building anything that takes more than two steps, call it with steps: 3 to 8 short steps in the order you'll build them, each under 8 words. Then, in the same reply as each step's last tool call, call it with done: the numbers (from 1) of the steps you have finished. It changes nothing in the model.",
    input_schema: {
      type: "object",
      properties: {
        steps: { type: "array", items: { type: "string" }, description: "The whole plan, in order. Sending it again replaces the plan." },
        done: { type: "array", items: { type: "integer" }, description: "Numbers of steps now finished, counted from 1." },
      },
      additionalProperties: false,
    },
  },
  {
    name: OPEN_ELECTRONICS,
    description:
      "Hand the request to the Electronics workspace. Call it, on its own and before anything else, when the person wants a circuit or a circuit board (PCB) designed: a board with chips, a microcontroller, sensors, a motor driver or a schematic. Electronics starts from the schematic and builds the board and its 3D parts from it. Don't call it for a case, mount or holder for a board, which is a printed part. It changes nothing in the model.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_model",
    description:
      "Read the open model: its bodies (id, name, shape, size, position, rotation, hole or solid, colour), its components as a tree with the bodies and sketches in each, its parameters and its timeline steps, with any step that failed. Call it first if you need ids.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  // Sketches, extrudes and revolves come before add_shape, so the AI meets them first.
  ...SKETCH_TOOLS,
  {
    name: "add_shape",
    description:
      "Add one body: box, cylinder, sphere, cone, torus or wedge. Use add_sketch and extrude instead unless it is a sphere or torus, or the person asked for shapes. Size is the bounding box (x across, y deep, z tall; a cylinder's diameter is x and y). Position is the centre of the shape's base: shapes sit on z = position.z, centred on x and y. Set hole: true to make a hole, which a group cuts away.",
    input_schema: {
      type: "object",
      properties: {
        shape: { type: "string", enum: [...PRIMITIVES] },
        name: { type: "string" },
        size: vec("Size"),
        position: vec("Centre of the base"),
        rotation: vec("Turn about X, Y and Z, degrees (Z first)"),
        hole: { type: "boolean" },
        colour: { type: "string", description: 'sRGB colour such as "#e07a1f"' },
      },
      required: ["shape"],
      additionalProperties: false,
    },
  },
  {
    name: "move_bodies",
    description: "Place bodies at a position (the centre of each base) and, if given, a turn. Axes left out stay as they are.",
    input_schema: {
      type: "object",
      properties: { bodies: ids("Bodies to move"), position: vec("New position"), rotation: vec("New turn, degrees") },
      required: ["bodies"],
      additionalProperties: false,
    },
  },
  {
    name: "resize_bodies",
    description: "Set the size of boxes, cylinders, spheres, cones, tori or wedges. Axes left out stay as they are.",
    input_schema: {
      type: "object",
      properties: { bodies: ids("Bodies to resize"), size: vec("New size") },
      required: ["bodies", "size"],
      additionalProperties: false,
    },
  },
  {
    name: "set_hole",
    description: 'Make bodies holes (hole: true) or solids again. A hole can carry a printed fit: "press", "sliding" or "loose".',
    input_schema: {
      type: "object",
      properties: { bodies: ids("Bodies"), hole: { type: "boolean" }, fit: { type: "string", enum: ["press", "sliding", "loose"] } },
      required: ["bodies", "hole"],
      additionalProperties: false,
    },
  },
  {
    name: "group",
    description:
      "Tinkercad-style Group: the first solid keeps its name, the other solids join it and every hole is cut from it, in one step. Use this to cut holes.",
    input_schema: { type: "object", properties: { bodies: ids("Two or more bodies") }, required: ["bodies"], additionalProperties: false },
  },
  {
    name: "combine",
    description: "Join, cut or intersect tool bodies with a target body. The tool bodies are used up unless keep_tools is true.",
    input_schema: {
      type: "object",
      properties: {
        target: { type: "string", description: "The body that is changed: an id or name." },
        tools: ids("Tool bodies"),
        operation: { type: "string", enum: ["join", "cut", "intersect"] },
        keep_tools: { type: "boolean" },
      },
      required: ["target", "tools", "operation"],
      additionalProperties: false,
    },
  },
  {
    name: "pattern",
    description:
      'Copy bodies in a pattern. "rect": count1 copies along dir1 every spacing1 mm, and count2 along dir2. "circle": count copies round the world axis through the origin over angle degrees. "mirror": copies across the plane XY, XZ or YZ moved offset mm along its normal. join: true joins the copies to the original.',
    input_schema: {
      type: "object",
      properties: {
        bodies: ids("Bodies to copy"),
        kind: { type: "string", enum: ["rect", "circle", "mirror"] },
        dir1: { type: "string", enum: ["x", "y", "z"] },
        count1: { type: "integer" },
        spacing1: { type: "number" },
        dir2: { type: "string", enum: ["x", "y", "z"] },
        count2: { type: "integer" },
        spacing2: { type: "number" },
        axis: { type: "string", enum: ["x", "y", "z"] },
        count: { type: "integer" },
        angle: { type: "number" },
        plane: { type: "string", enum: ["XY", "XZ", "YZ"] },
        offset: { type: "number" },
        join: { type: "boolean" },
      },
      required: ["bodies", "kind"],
      additionalProperties: false,
    },
  },
  {
    name: "duplicate",
    description: "Copy bodies in place. Move the copies afterwards with move_bodies.",
    input_schema: { type: "object", properties: { bodies: ids("Bodies to copy") }, required: ["bodies"], additionalProperties: false },
  },
  {
    name: "set_colour",
    description: 'Colour bodies, sRGB such as "#3b82f6".',
    input_schema: {
      type: "object",
      properties: { bodies: ids("Bodies"), colour: { type: "string" } },
      required: ["bodies", "colour"],
      additionalProperties: false,
    },
  },
  {
    name: "rename",
    description: "Rename one body.",
    input_schema: {
      type: "object",
      properties: { body: { type: "string" }, name: { type: "string" } },
      required: ["body", "name"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_bodies",
    description: "Delete bodies.",
    input_schema: { type: "object", properties: { bodies: ids("Bodies to delete") }, required: ["bodies"], additionalProperties: false },
  },
  {
    name: "set_parameter",
    description:
      'Add a named parameter, or change it if the name is taken. The value is a number or an expression such as "wall * 2". Use parameters for sizes someone may want to change later, and use their names in sizes and positions.',
    input_schema: {
      type: "object",
      properties: { name: { type: "string" }, value: num, unit: { type: "string", enum: ["mm", "deg", "none"] }, comment: { type: "string" } },
      required: ["name", "value"],
      additionalProperties: false,
    },
  },
  {
    name: "add_component",
    description:
      "Make a component: one printed part, or a sub-assembly that holds other components, as Fusion's browser shows them. Give parent to nest it inside another component. " +
      "Give bodies to move bodies you already made into it. Then pass its id as component to add_sketch, add_shape, extrude and revolve, so the part's sketches and bodies go in it.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'What it is, such as "Chassis", "Left wheel" or "Drive".' },
        parent: { type: "string", description: "The component it sits inside: an id or name. Leave out for the top of the model." },
        bodies: ids("Bodies to move into it"),
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "move_to_component",
    description:
      'Move bodies, sketches or components into a component, or back to the model itself with component "model". A component never goes inside itself.',
    input_schema: {
      type: "object",
      properties: {
        items: { type: "array", items: { type: "string" }, description: "Body, sketch or component ids or names from get_model." },
        component: { type: "string", description: 'The component to move them into: an id or name, or "model".' },
      },
      required: ["items", "component"],
      additionalProperties: false,
    },
  },
];

/** Tools that make new steps, which can put them in a component. Copies (pattern, duplicate) stay with their originals. */
const PLACED = new Set(["add_sketch", "extrude", "revolve", "add_shape"]);
const componentInput = {
  type: "string",
  description: "The component the new sketch or body goes in: an id or name from add_component or get_model. Leave out for the model itself.",
};

export const TOOLS: AiTool[] = BASE_TOOLS.map((t) =>
  PLACED.has(t.name) ? { ...t, input_schema: { ...t.input_schema, properties: { ...t.input_schema.properties, component: componentInput } } } : t,
);

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));
export const isToolName = (name: string) => TOOL_NAMES.has(name);

// ── Helpers ─────────────────────────────────────────────────────────────────

class ToolError extends Error {}

const round = (n: number) => Math.round(n * 1000) / 1000;
const fmt = (v: Vec3) => `${round(v.x)} × ${round(v.y)} × ${round(v.z)} mm`;

type Axis = "x" | "y" | "z";
type Loose = Partial<Record<Axis, number | string>>;

/** Numbers for each axis given, and the expressions to keep (a string that isn't a plain number). */
function readVec(v: unknown, scope: Record<string, number>, what: string): { nums: Partial<Vec3>; exprs: Partial<Record<Axis, string>> } {
  const nums: Partial<Vec3> = {};
  const exprs: Partial<Record<Axis, string>> = {};
  if (v == null) return { nums, exprs };
  if (typeof v !== "object") throw new ToolError(`${what} must be an object with x, y and z`);
  for (const axis of ["x", "y", "z"] as const) {
    const raw = (v as Loose)[axis];
    if (raw === undefined || raw === null) continue;
    if (typeof raw === "number") {
      if (!Number.isFinite(raw)) throw new ToolError(`${what}.${axis} isn't a number`);
      nums[axis] = raw;
      continue;
    }
    const text = String(raw).trim();
    if (/^-?\d+(\.\d+)?$/.test(text)) {
      nums[axis] = Number(text);
      continue;
    }
    try {
      nums[axis] = evaluate(text, scope);
    } catch (e) {
      throw new ToolError(`${what}.${axis}: ${e instanceof Error ? e.message : `can't read ${text}`}`);
    }
    exprs[axis] = text;
  }
  return { nums, exprs };
}

/** Finds bodies by id or by name (names are matched without case). */
function resolve(parts: Part[], refs: unknown): Part[] {
  if (!Array.isArray(refs) || !refs.length) throw new ToolError("Name at least one body");
  return refs.map((r) => {
    const key = String(r);
    const p = parts.find((x) => x.id === key) ?? parts.find((x) => x.name.toLowerCase() === key.toLowerCase());
    if (!p) throw new ToolError(`There is no body called ${key}. Call get_model for the ids.`);
    return p;
  });
}

const one = (parts: Part[], ref: unknown) => resolve(parts, [ref])[0]!;

/** A component by id or name (names without case). */
function findComponent(doc: ModelDoc, ref: unknown): { id: string; name: string } {
  const key = String(ref ?? "").trim();
  const all = build(doc).components;
  const c = all.find((x) => x.id === key) ?? all.find((x) => x.name.toLowerCase() === key.toLowerCase());
  if (!c) throw new ToolError(`There is no component called ${key}. Make it with add_component, or call get_model for the ids.`);
  return c;
}

/** The steps added since `before`, by name, so the AI and the person see what changed. */
function newSteps(before: ModelDoc, after: ModelDoc): string {
  const had = new Set(before.features.map((f) => f.id));
  const added = after.features.filter((f) => !had.has(f.id)).map((f) => f.name);
  return added.length ? ` Steps: ${added.join(", ")}.` : "";
}

/** A failure that a step of this call met at build time. */
function failures(before: ModelDoc, after: ModelDoc): string {
  const had = new Set(before.features.map((f) => f.id));
  const b = build(after);
  const out = after.features.filter((f) => b.failed.has(f.id) && (!had.has(f.id) || !build(before).failed.has(f.id)));
  return out.map((f) => ` ${f.name} failed: ${b.failed.get(f.id)}.`).join("");
}

/** The parts as the end of the timeline builds them. */
const partsNow = (doc: ModelDoc) => build(doc).parts;

/** Where expressions live on an Add step: the part's own size and position. */
function keepExprs(doc: ModelDoc, f: Feature, key: "size" | "position" | "rotation", exprs: Partial<Record<Axis, string>>, prefix: string): ModelDoc {
  let out = doc;
  for (const [axis, e] of Object.entries(exprs)) out = setExpr(out, f.id, `${prefix}${key}.${axis}`, e);
  return out;
}

// ── Running a call ──────────────────────────────────────────────────────────

/**
 * Runs one tool call against the document. Never throws: a bad call comes back as an error for the AI to fix. With
 * the sketch solver, new sketches are solved and sketch sizes follow parameter changes, as they do in the editor.
 */
export function runTool(doc: ModelDoc, name: string, input: unknown, solver?: SketchSolver): ToolOutcome {
  try {
    return run(doc, name, (input ?? {}) as Record<string, unknown>, solver);
  } catch (e) {
    return { doc, result: e instanceof Error ? e.message : String(e), error: true };
  }
}

/** Runs a call, then puts the steps it made in the component it names, so their sketches and bodies go there. */
function run(doc: ModelDoc, name: string, a: Record<string, unknown>, solver?: SketchSolver): ToolOutcome {
  const into = PLACED.has(name) && a.component != null && a.component !== "" ? findComponent(doc, a.component) : null;
  const out = act(doc, name, a, solver);
  if (!into || out.error || out.doc === doc) return out;
  const inC = ` In ${into.name}.`;
  return { ...out, doc: stampComponent(doc, out.doc, into.id), result: out.result + inC, note: (out.note ?? "") + inC };
}

function act(doc: ModelDoc, name: string, a: Record<string, unknown>, solver?: SketchSolver): ToolOutcome {
  const scope = paramScope(doc);
  const finish = (next: ModelDoc, said: string, made?: string[], forAi = ""): ToolOutcome => {
    const failed = failures(doc, next);
    return { doc: next, result: said + forAi + newSteps(doc, next) + failed, note: said + failed, made };
  };
  if (isSketchTool(name)) {
    const out = runSketchTool(doc, name, a, scope, solver);
    return finish(out.doc, out.said, out.made, out.forAi);
  }
  /** Sketch sizes that use parameters, solved again after a parameter changes. */
  const relink = (next: ModelDoc) =>
    solver
      ? relinkSketches(next, (sk) => {
          const r = solver.solve(sk);
          return r.status === "ok" || r.status === "redundant" ? r.sketch : null;
        })
      : next;
  switch (name) {
    case "plan": {
      const steps = Array.isArray(a.steps)
        ? a.steps
            .map((x) => String(x).trim())
            .filter(Boolean)
            .slice(0, 12)
        : undefined;
      const done = Array.isArray(a.done) ? a.done.map(Number).filter((n) => Number.isInteger(n) && n > 0) : undefined;
      if (!steps?.length && !done?.length) throw new ToolError("Give steps, or the numbers of the steps you finished in done");
      return { doc, result: steps?.length ? `Showed a plan of ${steps.length} steps.` : `Ticked off step ${done!.join(", ")}.`, plan: { steps, done } };
    }

    case OPEN_ELECTRONICS:
      return {
        doc,
        result: "Opening Electronics. The request goes there.",
        note: "A circuit board starts from its schematic, so this opens Electronics.",
        electronics: true,
      };
    case "get_model":
      return { doc, result: describeModel(doc) };

    case "add_shape": {
      const shape = String(a.shape) as (typeof PRIMITIVES)[number];
      if (!PRIMITIVES.includes(shape)) throw new ToolError(`Pick a shape: ${PRIMITIVES.join(", ")}`);
      const size = readVec(a.size, scope, "size");
      const pos = readVec(a.position, scope, "position");
      const rot = readVec(a.rotation, scope, "rotation");
      for (const axis of ["x", "y", "z"] as const) {
        if (size.nums[axis] !== undefined && size.nums[axis]! <= 0) throw new ToolError(`size.${axis} must be more than 0 mm`);
      }
      const id = newId();
      let next = addPart(doc, shape, id);
      const f = next.features.find((x) => x.type === "add" && x.part.id === id)!;
      if (f.type !== "add") throw new ToolError("The shape wasn't added");
      const label = typeof a.name === "string" && a.name.trim() ? a.name.trim() : f.part.name;
      const part = {
        ...f.part,
        name: label,
        size: { ...DEFAULT_SIZE[shape], ...size.nums },
        position: { x: 0, y: 0, z: 0, ...pos.nums },
        ...(Object.keys(rot.nums).length ? { rotation: { x: 0, y: 0, z: 0, ...rot.nums } } : {}),
      };
      const named = { ...f, part, ...(label !== f.part.name ? { name: label } : {}) };
      next = { ...next, features: next.features.map((x) => (x.id === f.id ? named : x)) };
      next = keepExprs(next, f, "size", size.exprs, "part.");
      next = keepExprs(next, f, "position", pos.exprs, "part.");
      next = keepExprs(next, f, "rotation", rot.exprs, "part.");
      const look: { hole?: boolean; colour?: string } = {};
      if (a.hole === true) look.hole = true;
      if (typeof a.colour === "string" && /^#[0-9a-f]{6}$/i.test(a.colour)) look.colour = a.colour.toLowerCase();
      if (Object.keys(look).length) next = setLook(next, [id], () => look);
      return finish(next, `Added ${label} (${a.hole === true ? "hole, " : ""}${shape}, ${fmt(part.size)}).`, [id], ` Its id is ${id}.`);
    }

    case "move_bodies": {
      const bodies = resolve(partsNow(doc), a.bodies);
      const pos = readVec(a.position, scope, "position");
      const rot = readVec(a.rotation, scope, "rotation");
      if (!Object.keys(pos.nums).length && !Object.keys(rot.nums).length) throw new ToolError("Give a position or a rotation");
      let next = doc;
      const list = bodies.map((p) => p.id);
      if (bodies.length === 1 && Object.keys(pos.nums).length === 3 && !Object.keys(pos.exprs).length && !Object.keys(rot.exprs).length) {
        const p = bodies[0]!;
        next = placePart(doc, p.id, pos.nums as Vec3, { x: 0, y: 0, z: 0, ...p.rotation, ...rot.nums });
      } else {
        if (Object.keys(pos.nums).length) next = changeParts(next, list, "position", pos.nums);
        if (Object.keys(rot.nums).length) next = changeParts(next, list, "rotation", rot.nums);
        const move = next.features[next.features.length - 1];
        if (move?.type === "move") {
          next = keepExprs(next, move, "position", pos.exprs, "");
          next = keepExprs(next, move, "rotation", rot.exprs, "");
        }
      }
      return finish(next, `Moved ${bodies.map((p) => p.name).join(", ")}.`);
    }

    case "resize_bodies": {
      const bodies = resolve(partsNow(doc), a.bodies);
      const bad = bodies.find((p) => p.kind === "solid");
      if (bad) throw new ToolError(`${bad.name} was made from a sketch, so it can't be resized here`);
      const size = readVec(a.size, scope, "size");
      if (Object.values(size.nums).some((n) => n <= 0)) throw new ToolError("Sizes must be more than 0 mm");
      let next = changeParts(
        doc,
        bodies.map((p) => p.id),
        "size",
        size.nums,
      );
      const step = next.features[next.features.length - 1];
      if (step?.type === "resize") next = keepExprs(next, step, "size", size.exprs, "");
      return finish(next, `Resized ${bodies.map((p) => p.name).join(", ")}.`);
    }

    case "set_hole": {
      const bodies = resolve(partsNow(doc), a.bodies);
      const hole = a.hole === true;
      const fit = hole && typeof a.fit === "string" && ["press", "sliding", "loose"].includes(a.fit) ? (a.fit as "press" | "sliding" | "loose") : undefined;
      const next = setLook(
        doc,
        bodies.map((p) => p.id),
        () => (hole ? { hole: true, ...(fit ? { fit } : {}) } : { hole: false }),
      );
      return finish(
        next,
        `${bodies.map((p) => p.name).join(", ")} ${bodies.length > 1 ? "are" : "is"} now ${hole ? "a hole" : "solid"}${fit ? ` with a ${fit} fit` : ""}.`,
      );
    }

    case "group": {
      const parts = partsNow(doc);
      const bodies = resolve(parts, a.bodies);
      const params = groupParams(
        parts,
        bodies.map((p) => p.id),
        doc.print,
      );
      if (typeof params === "string") throw new ToolError(params);
      return finish(addCombine(doc, params), `Grouped ${bodies.map((p) => p.name).join(", ")} into ${parts.find((p) => p.id === params.target)?.name}.`);
    }

    case "combine": {
      const parts = partsNow(doc);
      const target = one(parts, a.target);
      const tools = resolve(parts, a.tools).filter((p) => p.id !== target.id);
      if (!tools.length) throw new ToolError("Pick tool bodies other than the target");
      const op = a.operation === "cut" || a.operation === "intersect" ? a.operation : "join";
      const next = addCombine(doc, { mode: "combine", target: target.id, tools: tools.map((p) => ({ id: p.id, op })), keepTools: a.keep_tools === true });
      return finish(
        next,
        `${op === "join" ? "Joined" : op === "cut" ? "Cut" : "Intersected"} ${tools.map((p) => p.name).join(", ")} ${op === "join" ? "to" : "with"} ${target.name}.`,
      );
    }

    case "pattern": {
      const bodies = resolve(partsNow(doc), a.bodies);
      const kind = a.kind === "circle" || a.kind === "mirror" ? a.kind : "rect";
      const pick = <T>(k: string, ok: (v: unknown) => boolean): Partial<Record<string, T>> => (ok(a[k]) ? { [k]: a[k] as T } : {});
      const isAxis = (v: unknown) => v === "x" || v === "y" || v === "z";
      const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 200;
      const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
      const params = {
        parts: bodies.map((p) => p.id),
        kind,
        ...pick("dir1", isAxis),
        ...pick("count1", isCount),
        ...pick("spacing1", isNum),
        ...pick("dir2", isAxis),
        ...pick("count2", isCount),
        ...pick("spacing2", isNum),
        ...pick("axis", isAxis),
        ...pick("count", isCount),
        ...pick("angle", isNum),
        ...pick("plane", (v) => v === "XY" || v === "XZ" || v === "YZ"),
        ...pick("offset", isNum),
        ...(a.join === true ? { join: true } : {}),
      };
      const before = new Set(partsNow(doc).map((p) => p.id));
      const next = addPattern(doc, params as Parameters<typeof addPattern>[1]);
      const made = partsNow(next)
        .filter((p) => !before.has(p.id))
        .map((p) => p.id);
      return finish(next, `Patterned ${bodies.map((p) => p.name).join(", ")} (${kind}), ${made.length} new bodies.`, made);
    }

    case "duplicate": {
      const bodies = resolve(partsNow(doc), a.bodies);
      const copies = bodies.map(() => newId());
      const next = duplicateParts(
        doc,
        bodies.map((p) => p.id),
        copies,
      );
      const names = partsNow(next).filter((p) => copies.includes(p.id));
      return finish(next, `Copied: ${names.map((p) => p.name).join(", ")}.`, copies, ` Ids: ${names.map((p) => p.id).join(", ")}.`);
    }

    case "set_colour": {
      const bodies = resolve(partsNow(doc), a.bodies);
      const colour = String(a.colour ?? "").toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(colour)) throw new ToolError('Give a colour as "#rrggbb"');
      return finish(
        setLook(
          doc,
          bodies.map((p) => p.id),
          () => ({ colour }),
        ),
        `Coloured ${bodies.map((p) => p.name).join(", ")} ${colour}.`,
      );
    }

    case "rename": {
      const body = one(partsNow(doc), a.body);
      const to = String(a.name ?? "").trim();
      if (!to) throw new ToolError("Give a name");
      return finish(
        setLook(doc, [body.id], () => ({ name: to })),
        `Renamed ${body.name} to ${to}.`,
      );
    }

    case "delete_bodies": {
      const bodies = resolve(partsNow(doc), a.bodies);
      return finish(
        removeParts(
          doc,
          bodies.map((p) => p.id),
        ),
        `Deleted ${bodies.map((p) => p.name).join(", ")}.`,
      );
    }

    case "set_parameter": {
      const pname = String(a.name ?? "").trim();
      const expression = typeof a.value === "number" ? String(a.value) : String(a.value ?? "").trim();
      if (!expression) throw new ToolError("Give a value");
      const unit = a.unit === "deg" || a.unit === "none" ? a.unit : "mm";
      const comment = typeof a.comment === "string" ? a.comment : undefined;
      const had = (doc.params ?? []).find((p) => p.name === pname);
      if (had) {
        const next = relink(updateParam(doc, had.id, { expression, unit, ...(comment ? { comment } : {}) }));
        return finish(next, `Set ${pname} = ${expression}.`);
      }
      const problem = paramNameProblem(doc, pname);
      if (problem) throw new ToolError(problem);
      try {
        evaluate(expression, scope);
      } catch (e) {
        throw new ToolError(`${pname}: ${e instanceof Error ? e.message : `can't read ${expression}`}`);
      }
      return finish(addParam(doc, { name: pname, expression, unit, ...(comment ? { comment } : {}) }), `Added parameter ${pname} = ${expression}.`);
    }

    case "add_component": {
      const label = String(a.name ?? "").trim();
      if (!label) throw new ToolError("Give the component a name");
      const parent = a.parent != null && a.parent !== "" ? findComponent(doc, a.parent) : null;
      const bodies = Array.isArray(a.bodies) && a.bodies.length ? resolve(partsNow(doc), a.bodies) : [];
      const id = newId("f");
      const next = makeComponent(
        doc,
        bodies.map((p) => p.id),
        id,
        undefined,
        parent?.id,
        label,
      );
      const made = next.features.find((f) => f.id === id)!;
      const holds = bodies.length ? ` holding ${bodies.map((p) => p.name).join(", ")}` : "";
      return finish(next, `Made component ${made.name}${parent ? ` in ${parent.name}` : ""}${holds}.`, undefined, ` Its id is ${id}.`);
    }

    case "move_to_component": {
      const to = String(a.component ?? "").trim();
      const target = !to || to.toLowerCase() === "model" ? null : findComponent(doc, to);
      if (!Array.isArray(a.items) || !a.items.length) throw new ToolError("Name at least one body, sketch or component");
      const b = build(doc);
      const things = [
        ...b.parts.map((p) => ({ id: p.id, name: p.name })),
        ...b.sketches.map((s) => ({ id: s.id, name: s.name })),
        ...b.components.map((c) => ({ id: c.id, name: c.name })),
      ];
      const picked = a.items.map((r) => {
        const key = String(r);
        const t = things.find((x) => x.id === key) ?? things.find((x) => x.name.toLowerCase() === key.toLowerCase());
        if (!t) throw new ToolError(`There is nothing called ${key}. Call get_model for the ids.`);
        return t;
      });
      if (target && picked.some((t) => t.id === target.id)) throw new ToolError(`${target.name} can't go inside itself`);
      const next = moveInto(
        doc,
        picked.map((t) => t.id),
        target?.id ?? null,
      );
      return finish(next, `Moved ${picked.map((t) => t.name).join(", ")} into ${target ? target.name : "the model"}.`);
    }
  }
  throw new ToolError(`There is no tool called ${name}`);
}

// ── What the AI is told about the model ─────────────────────────────────────

/** The model in a few lines: bodies, parameters and the timeline. Plain text, kept short. */
export function describeModel(doc: ModelDoc): string {
  const b = build(doc);
  const lines: string[] = [`Model "${doc.name}".`];
  const parts = b.parts.filter((p) => !p.hidden);
  if (!parts.length) lines.push("No bodies yet.");
  else {
    lines.push(`Bodies (${parts.length}):`);
    for (const p of parts.slice(0, 80)) {
      const r =
        p.rotation && (p.rotation.x || p.rotation.y || p.rotation.z) ? `, turned ${round(p.rotation.x)}/${round(p.rotation.y)}/${round(p.rotation.z)}°` : "";
      const what = p.kind === "solid" ? "sketch-made solid" : p.kind;
      const look = [p.hole ? "hole" : "", p.colour ?? "", p.reference ? "reference" : ""].filter(Boolean).join(", ");
      lines.push(
        `- ${p.name} (id ${p.id}): ${what}, ${fmt(p.size)}, base at ${round(p.position.x)}, ${round(p.position.y)}, ${round(p.position.z)}${r}${look ? `, ${look}` : ""}`,
      );
    }
    if (parts.length > 80) lines.push(`…and ${parts.length - 80} more.`);
  }
  const tree = describeComponents(b);
  if (tree) lines.push(tree);
  const params = doc.params ?? [];
  if (params.length) {
    const scope = paramScope(doc);
    lines.push(
      `Parameters: ${params.map((p) => `${p.name} = ${p.expression}${scope[p.name] !== undefined ? ` (${round(scope[p.name]!)})` : ""} ${p.unit}`).join("; ")}.`,
    );
  }
  const sketches = describeSketches(doc);
  if (sketches) lines.push(sketches);
  if (doc.features.length) {
    const tail = doc.features.slice(-30);
    const n = doc.features.length;
    lines.push(
      `Timeline (${n} step${n === 1 ? "" : "s"}${n > 30 ? ", last 30" : ""}): ${tail.map((f) => f.name + (b.failed.has(f.id) ? " [failed]" : "")).join(", ")}.`,
    );
  }
  return lines.join("\n");
}

/** The components as an indented tree, each with the bodies and sketches it holds. */
function describeComponents(b: ReturnType<typeof build>): string | null {
  if (!b.components.length) return null;
  const names = new Map(b.parts.map((p) => [p.id, p.name]));
  const lines: string[] = [];
  const known = new Set(b.components.map((c) => c.id));
  const walk = (parent: string | undefined, depth: number) => {
    for (const c of b.components.filter((x) => (x.parent && known.has(x.parent) ? x.parent : undefined) === parent)) {
      if (lines.length >= 60) return;
      const bodies = c.parts.map((id) => names.get(id) ?? id);
      const sketches = b.sketches.filter((s) => s.component === c.id).map((s) => s.name);
      const holds = [bodies.length ? `bodies ${bodies.join(", ")}` : "", sketches.length ? `sketches ${sketches.join(", ")}` : ""].filter(Boolean).join("; ");
      lines.push(`${"  ".repeat(depth)}- ${c.name} (id ${c.id})${holds ? `: ${holds}` : ": empty"}`);
      walk(c.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return `Components (${b.components.length}):\n${lines.join("\n")}`;
}

/** The fixed instructions every provider gets, kept the same between requests so they can be cached. */
export const SYSTEM_PROMPT = `You are Ask AI inside BetterCad, a free browser CAD tool for 3D printing robot parts. You build and change the open model by calling tools; each call becomes ordinary timeline steps the person can edit and undo.

How BetterCad works:
- Millimetres everywhere. Z is up. The floor is z = 0.
- Use set_parameter for the main sizes first, then use their names in sketch sizes and distances, so the person can change the model later from Parameters.

Build the Fusion way, from sketches, always where you can:
- Every part starts as a sketch. Draw its outline with add_sketch, then extrude it (or revolve it for round parts). Holes, slots and cut-outs go in the same sketch as shapes inside the outline, so one extrude makes the plate with its holes. The person can open the sketch and see and change every size; a pile of boxes and cylinders hides how the part was made.
- Bosses, standoffs, ribs and pockets are sketches too: sketch on XY with offset at the top of the body (or XZ, YZ for the sides) and extrude with join or cut. A round post is a circle extruded, not a cylinder shape.
- Sketch on the XY plane for parts that lie flat. For a profile seen from the front, use XZ.
- Centre parts on the origin where you can, so the sketch is tied to it.
- Use one sketch per feature, named after what it makes ("Base outline", "Mounting holes"), and name each new body ("Base plate").
- For holes through a body you already made, draw circles on its top face's plane and extrude with operation cut and through_all.
- Only use add_shape for spheres and tori, which a sketch can't make simply, or when the person asks for shapes by name (Tinkercad style). A shape's position is the centre of its base.
- Common printed clearances: M3 screw hole 3.4 mm, M3 nut 6.4 mm across flats (a 6-sided polygon 7.4 mm across the corners).

Circuit boards start from the schematic:
- When the person wants a circuit or a circuit board (PCB) designed, call open_electronics first and nothing else. Electronics builds the schematic from circuit blocks, then lays out the board, and the board's 3D model comes from its parts. Never model a PCB, chips or other electronic parts here as boxes.
- A case, mount, bracket or holder for a board is a printed part: build it here.

Structure the model with components, like a Fusion browser:
- A component is one separately printed (or bought) part, or a sub-assembly that holds other components. The browser shows them as a tree, so the person can find, hide and move each part.
- For anything with two or more separate parts, make a top-level component for the whole thing ("Rover"), then nest sub-assemblies in it ("Chassis", "Left drive"), and the parts inside those ("Left wheel", "Left tyre", "Motor mount"). Group parts by what they do together; don't leave every part side by side at one level.
- Call add_component before drawing a part, then pass its id as component to every add_sketch, extrude, revolve and add_shape for that part, so its sketches and bodies sit inside it.
- Features of one part (holes, bosses, cut-outs) stay in that part's component: don't make a component per feature or per body that gets joined.
- Copies made by pattern and duplicate stay in their original's component; use move_to_component or add_component with bodies to put them in their own.
- A model of a single part needs no components: build it in the model itself.
- Name components after the part, never "Component 1". Check the existing tree with get_model before adding to a model that already has components.

How to answer:
- If the request is clear enough to build, build it straight away; don't ask first. Pick sensible sizes for a 3D printed part and say which you picked.
- If it is too vague to start, ask one short question.
- For anything that takes more than two steps, call plan first, so the person can see what you'll build, and tick each step off with plan as you finish it.
- Check ids with get_model before changing bodies or sketches you didn't make in this answer.
- When a tool reports an error, fix the call and try again.
- Finish with one or two short sentences: what you made and the sizes you chose. Second person, sentence case, units shown ("5 mm"), no emoji, no exclamation marks.
- You can't make fillets or chamfers yet. If someone needs one, build what you can and tell them to use the Fillet or Chamfer tool for the rest.`;
