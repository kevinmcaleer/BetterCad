/**
 * The parts of cadmpeg's neutral model (CADIR, https://github.com/cadmpeg/cadmpeg/blob/main/docs/cadir-v11.md) that
 * BetterCad reads from a Fusion design (#1051). Only what the converter uses is typed; everything else rides along as
 * `unknown`, so a newer decoder with more fields still parses.
 */

/** A value with its variant name, as CADIR writes every enum: `{ kind, value }`. */
export interface Tagged<K extends string = string, V = unknown> {
  kind: K;
  value?: V;
}

export interface P3 {
  x: number;
  y: number;
  z: number;
}
export interface UV {
  u: number;
  v: number;
}

/** What the decoder in the worker hands back, beside the bodies as STEP. */
export interface Decoded {
  /** The axis that points up in Fusion: Fusion's default is Y, BetterCad's is Z. */
  upAxis?: "x" | "y" | "z" | null;
  design: Design;
  bodies: { id: string; name?: string | null; kind?: unknown }[];
  losses: { severity: string; message: string }[];
  lossCount: number;
  stepError?: string | null;
  /** Fusion's components: what bodies each holds and which occurrences (placed copies) sit inside it. */
  products?: { id: string; source_name?: string | null; bodies?: string[]; occurrences?: string[] }[];
  /** Each placed copy of a component, and where it sits in its parent: three rows of x, y, z and a move (mm). */
  occurrences?: { id: string; prototype: string; transform: number[][] }[];
  /** Mesh bodies (an STL brought into Fusion): x, y, z per vertex, three vertex numbers per triangle. */
  meshes?: { id: string; of?: { kind?: string; definition?: string }; positions: number[]; triangles: number[] }[];
  /** The file couldn't be read at all. */
  error?: string;
}

export interface Design {
  features: Feature[];
  sketches: CadSketch[];
  sketch_entities: CadEntity[];
  sketch_constraints: CadConstraint[];
  parameters: CadParameter[];
  /** Fusion's timeline is the container of kind "timeline": its members are features, in order. */
  containers?: Tagged<string, { kind?: string; members?: Tagged<string, string>[]; rollback?: Tagged<string, unknown> }>[];
}

export interface Feature {
  id: string;
  name?: string | null;
  /** The component it belongs to; its geometry is in that component's own coordinates. */
  component?: string;
  suppressed?: Tagged<string, boolean>;
  definition?: { operation?: Tagged };
}

export interface CadSketch {
  id: string;
  owner: string;
  name?: string | null;
  plane: { kind: string; resolved?: { origin: P3; x_axis: P3; y_axis: P3; z_axis: P3 } };
}

/** A curve or point in sketch coordinates (mm), angles in radians. */
export type PlanarCurve =
  | { kind: "point"; value: UV }
  | { kind: "line"; value: { start: UV; end: UV } }
  | { kind: "infinite_line"; value: { through: UV; direction: UV } }
  | { kind: "circle"; value: { center: UV; radius: number } }
  | { kind: "arc"; value: { center: UV; radius: number; start: number; end: number } }
  | { kind: "ellipse"; value: { center: UV; major: UV; radii: [number, number]; range?: [number, number] } }
  | { kind: "nurbs"; value: CadNurbs }
  | { kind: string; value?: unknown };

/** A NURBS curve as CADIR stores it: its poles plain, or each with a weight when rational. */
export interface CadNurbs {
  degree: number;
  knots: number[];
  poles: { kind: "polynomial"; points: UV[] } | { kind: "rational"; points: { point: UV; weight: number }[] };
  periodic?: boolean;
}

export interface CadEntity {
  id: string;
  sketch: string;
  definition: { kind: "free"; value: PlanarCurve } | { kind: "defined"; value: { form?: Tagged; solved?: PlanarCurve | null } };
  /** The curves this point defines: a line's start or end, a circle's centre. */
  roles: { of: string; role: Tagged }[];
  construction?: boolean | null;
}

/** An entity, or one of the sketch's own origin and axes. */
export type Operand = Tagged<"entity", string> | Tagged<"frame", Tagged> | Tagged<"model", unknown>;

/** A size's number: a literal, a parameter, or a parameter negated. */
export type CadDimension = Tagged<"literal", number> | Tagged<"parameter", string> | Tagged<"negated", string>;

export interface CadConstraint {
  id: string;
  sketch: string;
  relation: Tagged<string, Record<string, unknown>>;
}

export interface CadParameter {
  id: string;
  name: string;
  /** Who owns it: a feature (a sketch size, an extrude's distance), or nobody for a user parameter. */
  owner?: Tagged<string, string> | null;
  kind: Tagged<string, { length: number; angle: number }>;
  definition: Tagged<"expression", Tagged<"neutral", { text: string; refs: { target: Tagged<string, string> }[] }>> | Tagged;
  /** The value in CADIR's units: mm, radians, or a plain number. */
  value?: Tagged<"number", number> | null;
  comment?: string | null;
}
