import { useEffect, useRef, useState } from "react";
import { ContextMenu, PartsTree, type ContextMenuState, type MenuEntry, type RowToggle, type TreeItem } from "@bettercad/ui";
import { JOINT_KINDS, type BuiltLink, type ConstructWhat, type JointFeature, type Part, type PartKind } from "../state/document";
import type { WorldPlaneName } from "../viewport/engine";
import { constructIcon, partIcon } from "./Timeline";

/**
 * The browser (Fusion's): the model at the top, then its origin planes, construction, bodies and sketches in folders,
 * then its components (#171), each with folders of its own and the components inside it, then joints. Eyes show and
 * hide, clicks select, a component's radio makes it the one you work in. Bodies keep the parts tree's ghost and
 * highlight, drag and rename.
 */

export const PLANES: WorldPlaneName[] = ["XY", "XZ", "YZ"];
/** The origin's three axes, as Fusion's browser lists them. */
export type OriginAxis = "X" | "Y" | "Z";
export const AXES: OriginAxis[] = ["X", "Y", "Z"];
/** What the Origin folder holds: the origin point, the three axes, then the three planes. */
export type OriginItem = WorldPlaneName | OriginAxis | "point";
export const ORIGIN: OriginItem[] = ["point", ...AXES, ...PLANES];

/** The Named views folder's standard rows, as Fusion's Home, Front, Right and Top. */
export type StandardView = "home" | "front" | "side" | "top";
export const STANDARD_VIEWS: { id: StandardView; name: string }[] = [
  { id: "home", name: "Home" },
  { id: "front", name: "Front" },
  { id: "side", name: "Side" },
  { id: "top", name: "Top" },
];
const VIEW_ROWS = new Map(STANDARD_VIEWS.map((v) => [`browser:view:${v.id}`, v.id]));

/** Row ids for the browser's own rows, kept apart from part and feature ids. */
export const ROW = {
  root: "browser:model",
  origin: "browser:origin",
  views: "browser:views",
  view: (v: StandardView) => `browser:view:${v}`,
  analysis: "browser:analysis",
  canvases: "browser:canvases",
  drawings: "browser:drawings",
  electronics: "browser:electronics",
  schematic: "browser:schematic",
  pcb: "browser:pcb",
  bodies: "browser:bodies",
  sketches: "browser:sketches",
  construct: "browser:construct",
  joints: "browser:joints",
  poses: "browser:poses",
  home: "browser:pose-home",
  plane: (p: WorldPlaneName) => `browser:plane:${p}`,
  axis: (a: OriginAxis) => `browser:axis:${a}`,
  point: "browser:origin-point",
} as const;

const PLANE_ROWS = new Map(PLANES.map((p) => [ROW.plane(p), p]));
/** The origin plane a row id names, if it is one. */
export function planeOf(id: string): WorldPlaneName | null {
  return PLANE_ROWS.get(id) ?? null;
}
const AXIS_ROWS = new Map(AXES.map((a) => [ROW.axis(a), a]));
/** The origin axis a row id names, if it is one. */
export function axisOf(id: string): OriginAxis | null {
  return AXIS_ROWS.get(id) ?? null;
}
/** The origin item a row id names: the origin point, an axis or a plane. */
export function originItemOf(id: string): OriginItem | null {
  return id === ROW.point ? "point" : (axisOf(id) ?? planeOf(id));
}

export interface BrowserSketch {
  id: string;
  name: string;
  hidden: boolean;
  /** Why it failed to build, if it did. */
  warning?: string;
  /** The component it was made in (#171). */
  component?: string;
}

/** A construction plane, axis or point (#265) in the browser. */
export interface BrowserConstruct extends BrowserSketch {
  what: ConstructWhat;
}

/** A joint (#172) in the browser: its eye hides its arrow in the view, not the parts it moves. */
export type BrowserJoint = Pick<JointFeature, "id" | "name" | "kind" | "child" | "parent"> & { hidden?: boolean };

export interface BrowserModel {
  name: string;
  parts: Part[];
  sketches: BrowserSketch[];
  /** The origin point, axes and planes on show. */
  origin: OriginItem[];
  /** A shared, view-only model: its name can't be changed. */
  readOnly?: boolean;
  /** Components (#171), empty ones too: rigid groups of bodies, nested by `parent`. Bodies in none are the model's. */
  links?: BuiltLink[];
  /** The component you're working in; none for the model. */
  active?: string | null;
  /** Joints (#172): each hangs a child link from a parent link, or from Base. */
  joints?: BrowserJoint[];
  /** Construction planes, axes and points (#265). */
  construct?: BrowserConstruct[];
  /** Named poses (#177), under Joints once there are joints; Home is always first. */
  poses?: { id: string; name: string }[];
  /** The named pose the joints are in now, or "home"; none when they've moved since. */
  atPose?: string | null;
  /** Named views (#40): saved cameras, under Named views after the standard ones. Left out, the folder is too. */
  views?: { id: string; name: string }[];
  /** The standard view the camera is in now, if any. */
  atView?: string | null;
  /** Whether home has been set to a view of your own, so Reset home has something to do. */
  homeSet?: boolean;
  /** The Render view is open: saved views can go on its film strip. */
  rendering?: boolean;
  /** Section analyses, under Analysis; only `section`, the one applied, cuts the view. */
  sections?: { id: string; name: string }[];
  section?: string | null;
  /** Decals (#263), under the body each sits on; the eye hides the picture only. */
  decals?: { id: string; name: string; part: string; hidden?: boolean }[];
  /** Canvases (#248): pictures on planes to trace over, under Canvases. */
  canvases?: { id: string; name: string; hidden?: boolean }[];
  /** Drawings (#555), under Drawings; `drawing` is the one whose sheet is open. */
  drawings?: { id: string; name: string; problems?: number }[];
  drawing?: string | null;
  /** The electronics design (#606), under Electronics: its part count, whether it has a board, and the open view. */
  electronics?: { parts: number; board: boolean; view: "schematic" | "pcb" | null };
}

/** Rows that keep a drawing open when picked: the drawings themselves and the electronics views, which open in its place. */
const staysInDrawing = (id: string, m: BrowserModel) =>
  id === ROW.drawings || id === ROW.electronics || id === ROW.schematic || id === ROW.pcb || !!m.drawings?.some((d) => d.id === id);

const kindLabel = (k: JointFeature["kind"]) => JOINT_KINDS.find((x) => x.id === k)!.label;

/** A folder's row id in a component (#171); the model's own folders keep the plain ids. */
const inComp = (folder: string, c?: string) => (c ? `${folder}:${c}` : folder);
/** The folder kind and component a folder row id names, if it is one. */
function folderOf(id: string): { folder: string; c?: string } | null {
  for (const folder of [ROW.bodies, ROW.sketches, ROW.construct])
    if (id === folder || id.startsWith(`${folder}:`)) return { folder, c: id.slice(folder.length + 1) || undefined };
  return null;
}

/** Who owns what (#171): each body, sketch and construction step's component, if it's still there. */
function owners(m: BrowserModel) {
  const comps = m.links ?? [];
  const known = new Set(comps.map((c) => c.id));
  const own = (c?: string) => (c && known.has(c) ? c : undefined);
  // A component's parent, if it's there and not inside the component itself.
  const parentOf = (c: BuiltLink) => {
    for (let up = own(c.parent), n = 0; up && n <= comps.length; up = own(comps.find((x) => x.id === up)?.parent), n++) if (up === c.id) return undefined;
    return own(c.parent);
  };
  const inside = (c: string): string[] => comps.filter((x) => parentOf(x) === c).flatMap((x) => [x.id, ...inside(x.id)]);
  return {
    comps,
    parentOf,
    inside,
    parts: (c?: string) => m.parts.filter((p) => own(p.link) === c),
    sketches: (c?: string) => m.sketches.filter((s) => own(s.component) === c),
    construct: (c?: string) => (m.construct ?? []).filter((s) => own(s.component) === c),
    /** Everything a component holds, in it and in the components inside it: bodies, sketches and construction. */
    held: (c: string) => {
      const cs = [c, ...inside(c)];
      return {
        parts: m.parts.filter((p) => cs.includes(own(p.link)!)),
        rest: [...m.sketches, ...(m.construct ?? [])].filter((s) => cs.includes(own(s.component)!)),
      };
    },
    /** What a component's eye hides and shows: its bodies, leaving its sketches and construction planes as you set
     *  them. A component holding no bodies hides its sketches and planes instead. */
    eyed: (c: string) => {
      const cs = [c, ...inside(c)];
      const bodies = m.parts.filter((p) => cs.includes(own(p.link)!));
      return bodies.length ? bodies : [...m.sketches, ...(m.construct ?? [])].filter((s) => cs.includes(own(s.component)!));
    },
  };
}

const count = (n: number) => (n ? `${n}` : "");

/** The browser's rows, in display order, children after their parent. */
export function browserItems(m: BrowserModel): TreeItem[] {
  const folder = (id: string, name: string, extra: Partial<TreeItem>): TreeItem => ({
    id,
    name,
    icon: "folder",
    kind: "folder",
    parentId: ROW.root,
    drag: false,
    rename: false,
    toggles: ["hidden"],
    ...extra,
  });
  // The model's name heads the tree, as the file name heads Fusion's browser: double-click or F2 renames it.
  // Rows can be dragged into a component, or back to the model, unless the model is view-only (#334).
  const move = !m.readOnly;
  const items: TreeItem[] = [{ id: ROW.root, name: m.name, icon: "layers", kind: "component", drag: false, rename: !m.readOnly, toggles: [], into: move }];
  // Named views, as Fusion's: the standard views, then the ones you saved. A click looks from one.
  if (m.views) {
    items.push(folder(ROW.views, "Named views", { icon: "camera", folded: true, toggles: [], note: count(m.views.length) }));
    for (const v of STANDARD_VIEWS)
      items.push({
        id: ROW.view(v.id),
        name: v.name,
        icon: v.id === "home" ? "home" : "camera",
        kind: "view",
        parentId: ROW.views,
        drag: false,
        rename: false,
        toggles: [],
        note: m.atView === v.id ? "Now" : undefined,
      });
    for (const v of m.views)
      items.push({ id: v.id, name: v.name, icon: "eye", kind: "view", parentId: ROW.views, drag: false, rename: !m.readOnly, toggles: [] });
  }
  items.push(folder(ROW.origin, "Origin", { folded: true, hidden: m.origin.length === 0 }));
  items.push({
    id: ROW.point,
    name: "Origin point",
    icon: "position",
    kind: "point",
    parentId: ROW.origin,
    drag: false,
    rename: false,
    toggles: ["hidden"],
    hidden: !m.origin.includes("point"),
  });
  for (const a of AXES) {
    items.push({
      id: ROW.axis(a),
      name: `${a} axis`,
      icon: "axis",
      kind: "axis",
      parentId: ROW.origin,
      drag: false,
      rename: false,
      toggles: ["hidden"],
      hidden: !m.origin.includes(a),
    });
  }
  for (const p of PLANES) {
    items.push({
      id: ROW.plane(p),
      name: `${p} plane`,
      icon: "grid",
      kind: "plane",
      parentId: ROW.origin,
      drag: false,
      rename: false,
      toggles: ["hidden"],
      hidden: !m.origin.includes(p),
    });
  }
  // Section analyses, as Fusion's Analysis folder: one eye open at most, since one cut shows at a time.
  const secs = m.sections ?? [];
  if (secs.length) {
    items.push(folder(ROW.analysis, "Analysis", { icon: "section", note: count(secs.length), hidden: !m.section }));
    for (const x of secs)
      items.push({
        id: x.id,
        name: x.name,
        icon: "section",
        kind: "section",
        parentId: ROW.analysis,
        drag: false,
        rename: !m.readOnly,
        toggles: ["hidden"],
        hidden: x.id !== m.section,
      });
  }
  // Canvases (#248), as Fusion's folder of them.
  const cvs = m.canvases ?? [];
  if (cvs.length) {
    items.push(folder(ROW.canvases, "Canvases", { icon: "canvas", note: count(cvs.length), hidden: cvs.every((x) => x.hidden) }));
    for (const x of cvs)
      items.push({
        id: x.id,
        name: x.name,
        icon: "canvas",
        kind: "canvas",
        parentId: ROW.canvases,
        drag: false,
        rename: !m.readOnly,
        toggles: ["hidden"],
        hidden: !!x.hidden,
      });
  }
  // Drawings (#555): sheets made from the model. They have no eye; a click opens one (F2 or the menu renames it).
  const drs = m.drawings ?? [];
  if (drs.length) {
    items.push(folder(ROW.drawings, "Drawings", { icon: "drawing", note: count(drs.length), toggles: [] }));
    for (const x of drs)
      items.push({
        id: x.id,
        name: x.name,
        icon: "drawing",
        kind: "drawing",
        parentId: ROW.drawings,
        drag: false,
        rename: !m.readOnly,
        openOnClick: true,
        toggles: [],
        note: x.id === m.drawing ? (x.problems ? `Open, ${x.problems} ${x.problems === 1 ? "problem" : "problems"}` : "Open") : undefined,
        ...(x.problems ? { warning: "Something on this drawing lost what it was fixed to. Right-click its warning to pick again or delete it." } : {}),
      });
  }
  // Electronics (#606): one design, seen as a schematic and a board. A click opens a view.
  if (m.electronics) {
    const e = m.electronics;
    const row = { kind: "drawing" as const, parentId: ROW.electronics, drag: false, rename: false, openOnClick: true, toggles: [] };
    items.push(
      folder(ROW.electronics, "Electronics", { icon: "chip", note: e.parts ? `${e.parts} ${e.parts === 1 ? "part" : "parts"}` : undefined, toggles: [] }),
    );
    items.push({ ...row, id: ROW.schematic, name: "Schematic", icon: "schematic", note: e.view === "schematic" ? "Open" : undefined });
    items.push({ ...row, id: ROW.pcb, name: "PCB", icon: "pcb", note: e.view === "pcb" ? "Open" : e.board ? undefined : "Not made yet" });
  }
  // Then the model's own folders and components, and each component's, inside out (#171).
  const o = owners(m);
  const joints = m.joints ?? [];
  const contents = (c: string | undefined, row: string) => {
    // Construction geometry (#265), as in Fusion; Bodies and Sketches show once they have something in them.
    const cons = o.construct(c);
    if (cons.length)
      items.push(
        folder(inComp(ROW.construct, c), "Construction", {
          parentId: row,
          icon: "plane",
          note: count(cons.length),
          hidden: cons.every((x) => x.hidden),
          into: move,
        }),
      );
    for (const x of cons) {
      items.push({
        id: x.id,
        name: x.name,
        icon: constructIcon(x.what),
        kind: x.what,
        parentId: inComp(ROW.construct, c),
        drag: false,
        move,
        toggles: ["hidden"],
        hidden: x.hidden,
        warning: x.warning,
      });
    }
    const ps = o.parts(c);
    if (ps.length)
      items.push(folder(inComp(ROW.bodies, c), "Bodies", { parentId: row, note: count(ps.length), hidden: ps.every((p) => p.hidden), into: move }));
    for (const part of ps) {
      items.push({
        id: part.id,
        name: part.name,
        icon: partIcon(part.kind as PartKind),
        kind: "body",
        parentId: inComp(ROW.bodies, c),
        move,
        hidden: part.hidden,
        ghost: part.ghost,
        highlight: part.highlight,
      });
      for (const d of m.decals ?? [])
        if (d.part === part.id)
          items.push({ id: d.id, name: d.name, icon: "image", kind: "decal", parentId: part.id, drag: false, toggles: ["hidden"], hidden: d.hidden });
    }
    const sks = o.sketches(c);
    if (sks.length)
      items.push(folder(inComp(ROW.sketches, c), "Sketches", { parentId: row, note: count(sks.length), hidden: sks.every((x) => x.hidden), into: move }));
    for (const x of sks) {
      items.push({
        id: x.id,
        name: x.name,
        icon: "sketch",
        kind: "sketch",
        parentId: inComp(ROW.sketches, c),
        drag: false,
        move,
        toggles: ["hidden"],
        hidden: x.hidden,
        warning: x.warning,
      });
    }
    // Its components, by name only: the summary crowded the name out.
    for (const k of o.comps.filter((x) => o.parentOf(x) === c)) {
      // Its eye is shut once its bodies are hidden; sketches and construction planes keep their own eyes.
      const all = o.eyed(k.id);
      const ghosts = o.held(k.id).parts;
      items.push({
        id: k.id,
        name: k.name,
        icon: "component",
        kind: "component",
        parentId: row,
        drag: false,
        move,
        into: move,
        toggles: m.readOnly ? ["hidden"] : ["hidden", "ghost", "active"],
        hidden: all.length > 0 && all.every((x) => x.hidden),
        // Its ghost is on once every body in it, and in the components inside it, shows as a reference.
        ghost: ghosts.length > 0 && ghosts.every((x) => x.ghost),
        active: m.active === k.id,
      });
      contents(k.id, k.id);
    }
  };
  if (o.comps.length && !m.readOnly) Object.assign(items[0]!, { toggles: ["active"], active: !m.active });
  contents(undefined, ROW.root);
  // Joints (#172): each hangs a component from another.
  items.push(
    folder(ROW.joints, "Joints", {
      note: joints.length ? count(joints.length) : "None yet",
      toggles: joints.length ? ["hidden"] : [],
      hidden: joints.length > 0 && joints.every((j) => j.hidden),
    }),
  );
  for (const j of joints) {
    items.push({
      id: j.id,
      name: j.name,
      icon: "joint",
      kind: "joint",
      parentId: ROW.joints,
      drag: false,
      toggles: ["hidden"],
      hidden: !!j.hidden,
      note: kindLabel(j.kind),
    });
  }
  // Named poses (#177): Home, then each saved one. Click one to go to it.
  if (joints.length) {
    const poses = m.poses ?? [];
    items.push(folder(ROW.poses, "Poses", { icon: "joint", note: count(poses.length + 1), toggles: [] }));
    const here = (id: string) => (m.atPose === id ? "Now" : undefined);
    items.push({ id: ROW.home, name: "Home", icon: "home", kind: "pose", parentId: ROW.poses, drag: false, rename: false, toggles: [], note: here("home") });
    for (const p of poses)
      items.push({ id: p.id, name: p.name, icon: "joint", kind: "pose", parentId: ROW.poses, drag: false, rename: !m.readOnly, toggles: [], note: here(p.id) });
  }
  return items;
}

/**
 * What a click in the browser selects. Bodies are the editor's selection: the Bodies folder or the model picks every
 * body. A sketch or a plane is the browser's own pick; the last one clicked wins.
 */
export function browserPick(ids: string[], m: BrowserModel): { parts: string[]; other: string | null } {
  const partIds = new Set(m.parts.map((p) => p.id));
  const whole = ids.includes(ROW.root);
  // A component row picks its bodies and those of the components inside it (#171); a Bodies folder, its own.
  const o = owners(m);
  const linked = ids.flatMap((id) => {
    const f = folderOf(id);
    if (f?.folder === ROW.bodies) return o.parts(f.c).map((p) => p.id);
    return o.comps.some((c) => c.id === id) ? [id, ...o.inside(id)].flatMap((c) => o.parts(c).map((p) => p.id)) : [];
  });
  const parts = whole ? m.parts.map((p) => p.id) : [...new Set([...ids.filter((id) => partIds.has(id)), ...linked])];
  const sketchIds = new Set([...m.sketches, ...(m.construct ?? [])].map((s) => s.id));
  const other = [...ids].reverse().find((id) => sketchIds.has(id) || originItemOf(id) !== null) ?? null;
  return { parts, other };
}

export interface BrowserPanelProps {
  model: BrowserModel;
  selection: string[];
  onSelect: (ids: string[]) => void;
  onAdd: (kind: PartKind) => void;
  /** A body's eye, ghost or highlight. */
  onToggle: (id: string, what: Exclude<RowToggle, "active">) => void;
  /** Makes a component (#171) the one you work in, or the model (null). */
  onActivate?: (id: string | null) => void;
  /** Moves bodies, sketches, construction or components into a component, or the model (null) (#334). */
  onMoveInto?: (ids: string[], to: string | null) => void;
  /** Hide (true) or show bodies, all at once; `name` names the step when they're a component's. */
  onBodiesHidden: (ids: string[], hidden: boolean, name?: string) => void;
  /** Hide (true) or show sketches. */
  onSketchesHidden: (ids: string[], hidden: boolean, name?: string) => void;
  /** Hide others and Unhide all for a component (#335): `keep` stays shown, `name` names the step. */
  isolateMenu?: (keep: string[], name?: string) => MenuEntry[];
  /** A component's ghost: shows its bodies (and those of the components inside it) as references, or stops. */
  onBodiesGhost?: (ids: string[], ghost: boolean, name?: string) => void;
  /** Show as a reference, Show others as references and Clear references for a component: `keep` is what it holds. */
  referenceMenu?: (keep: string[], name?: string) => MenuEntry[];
  onOrigin: (shown: OriginItem[]) => void;
  /** The sketch, plane, axis or origin point picked in the browser, for the view to mark. */
  onPicked: (id: string | null) => void;
  /** A tool that wants a plane, axis or point takes a row clicked while it waits; true when it took it. */
  onRowPick?: (id: string) => boolean;
  onSelectSketch: (id: string) => void;
  onRename: (id: string, name: string) => void;
  /** The model's own name, from the top row. */
  onRenameModel: (name: string) => void;
  onRenameSketch: (id: string, name: string) => void;
  onReorder: (id: string, beforeId: string | null) => void;
  onSketchOn: (plane: WorldPlaneName) => void;
  /** Starts a sketch on a construction plane (#265). */
  onSketchOnStep?: (id: string) => void;
  partMenu: (ids: string[]) => MenuEntry[];
  /** A component's own entries: Make external for one made here, Remove for an inserted model (#480). */
  componentMenu?: (id: string) => MenuEntry[];
  /** Export these bodies together (a component's, or the whole model's), named after what they are. */
  onExportBodies?: (ids: string[], name: string) => void;
  sketchMenu: (id: string) => MenuEntry[];
  renameId: string | null;
  onRenameIdChange: (id: string | null) => void;
  /** Section analyses: apply one (null: none), edit one with the Section tool, rename or delete one. */
  onApplySection?: (id: string | null) => void;
  onEditSection?: (id: string) => void;
  onRenameSection?: (id: string, name: string) => void;
  onDeleteSection?: (id: string) => void;
  /** Canvases (#248): show or hide one (or, with the folder's id, all), edit, rename or delete one. */
  onCanvas?: (id: string, act: "hide" | "edit" | "rename" | "delete", name?: string) => void;
  /** Drawings (#555): make one, open one or its Sheet settings, rename or delete one. */
  onDrawing?: (act: "new" | "open" | "settings" | "rename" | "delete" | "everyPart" | "fromSketches", id?: string, name?: string) => void;
  /** A model row picked while a drawing's sheet is open: the drawing closes for the 3D view. */
  onLeaveDrawing?: () => void;
  /** Opens the schematic or the board (#617). */
  onElectronics?: (view: "schematic" | "pcb") => void;
  /** Named views (#40): look from one ("home", "front", "side", "top" or a saved view's id), save, update, rename or delete one, set or reset home. */
  onView?: (act: "look" | "save" | "update" | "rename" | "delete" | "setHome" | "resetHome" | "strip", id?: string, name?: string) => void;
  /** Named poses (#177): go to one (null: Home), save the joints as a new one, update, rename or delete one. */
  onPose?: (id: string | null) => void;
  onSavePose?: () => void;
  onUpdatePose?: (id: string) => void;
  onRenamePose?: (id: string, name: string) => void;
  onDeletePose?: (id: string) => void;
}

export function BrowserPanel(p: BrowserPanelProps) {
  const { model } = p;
  const items = browserItems(model);
  const [other, setOther] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; at: ContextMenuState } | null>(null);
  // A pick in the view (or anywhere else) clears the browser's own sketch or plane pick; one made here keeps it.
  const ours = useRef(false);
  useEffect(() => {
    if (!ours.current) setOther(null);
    ours.current = false;
  }, [p.selection]);
  const { onPicked } = p;
  useEffect(() => onPicked(other), [other, onPicked]);
  useEffect(() => () => onPicked(null), [onPicked]);

  const select = (ids: string[]) => {
    const tail = ids[ids.length - 1];
    // A drawing's sheet is open: picking anything of the model's goes back to the 3D view to show it. Drawings and the
    // electronics views open in its place instead.
    if (model.drawing && tail && !staysInDrawing(tail, model)) p.onLeaveDrawing?.();
    if (tail && p.onRowPick?.(tail)) return;
    const r = browserPick(ids, model);
    setOther(r.other);
    ours.current = true;
    const last = ids[ids.length - 1];
    // Picking a component makes it the one you work in, as its radio does; picking the model, the model. It stays
    // active until you pick another, so new planes, sketches and bodies go into it.
    if (!model.readOnly && p.onActivate) {
      if (last === ROW.root && model.active) p.onActivate(null);
      else if (last && last !== model.active && (model.links ?? []).some((c) => c.id === last)) p.onActivate(last);
    }
    const std = last ? VIEW_ROWS.get(last) : undefined;
    if (std) return p.onView?.("look", std);
    if (last && model.views?.some((x) => x.id === last)) return p.onView?.("look", last);
    if (last === ROW.home) return p.onPose?.(null);
    if (last && model.poses?.some((x) => x.id === last)) return p.onPose?.(last);
    if (last && (model.joints?.some((j) => j.id === last) || model.construct?.some((c) => c.id === last))) p.onSelectSketch(last);
    else if (r.other && model.sketches.some((s) => s.id === r.other) && last === r.other) p.onSelectSketch(r.other);
    else p.onSelect(r.parts);
  };

  const toggle = (id: string, what: RowToggle) => {
    if (what === "active") return p.onActivate?.(id === ROW.root ? null : id);
    const item = originItemOf(id);
    if (item) return p.onOrigin(model.origin.includes(item) ? model.origin.filter((x) => x !== item) : [...model.origin, item]);
    if (id === ROW.origin) return p.onOrigin(model.origin.length ? [] : ORIGIN);
    // Analysis: opening one eye shuts the other; the folder's eye turns the cut off, or back on the last one.
    const secs = model.sections ?? [];
    if (id === ROW.analysis) return p.onApplySection?.(model.section ? null : (secs[secs.length - 1]?.id ?? null));
    if (secs.some((x) => x.id === id)) return p.onApplySection?.(model.section === id ? null : id);
    if (id === ROW.canvases || model.canvases?.some((x) => x.id === id)) return p.onCanvas?.(id, "hide");
    // A decal's eye: its picture only.
    const decal = model.decals?.find((x) => x.id === id);
    if (decal) return p.onSketchesHidden([id], !decal.hidden);
    // A component's eye: its bodies, and those in the components inside it, as one step. Its sketches and
    // construction planes stay as you left them, so one you hid stays hidden when you show the component again.
    const comp = model.links?.find((l) => l.id === id);
    if (comp && what === "ghost") {
      const ps = owners(model).held(id).parts;
      return p.onBodiesGhost?.(
        ps.map((x) => x.id),
        ps.some((x) => !x.ghost),
        comp.name,
      );
    }
    if (comp) {
      const all = owners(model).eyed(id);
      return p.onBodiesHidden(
        all.map((x) => x.id),
        all.some((x) => !x.hidden),
        comp.name,
      );
    }
    // A folder's eye: everything in it, in the model or in one component.
    const f = folderOf(id);
    if (f) {
      const o = owners(model);
      if (f.folder === ROW.bodies) {
        const ps = o.parts(f.c);
        return p.onBodiesHidden(
          ps.map((x) => x.id),
          ps.some((x) => !x.hidden),
        );
      }
      const xs = f.folder === ROW.sketches ? o.sketches(f.c) : o.construct(f.c);
      return p.onSketchesHidden(
        xs.map((x) => x.id),
        xs.some((x) => !x.hidden),
      );
    }
    // Joints (#172): the eye hides the arrow in the view, not the parts it moves.
    const js = model.joints ?? [];
    if (id === ROW.joints)
      return p.onSketchesHidden(
        js.map((j) => j.id),
        js.some((j) => !j.hidden),
        "joints",
      );
    const cons = model.construct ?? [];
    const sk = model.sketches.find((s) => s.id === id) ?? cons.find((c) => c.id === id) ?? js.find((j) => j.id === id);
    if (sk) return p.onSketchesHidden([id], !sk.hidden);
    p.onToggle(id, what);
  };

  const rename = (id: string, name: string) => {
    if (id === ROW.root) return p.onRenameModel(name);
    if (model.views?.some((x) => x.id === id)) return p.onView?.("rename", id, name);
    if (model.poses?.some((x) => x.id === id)) return p.onRenamePose?.(id, name);
    if (model.sections?.some((x) => x.id === id)) return p.onRenameSection?.(id, name);
    if (model.canvases?.some((x) => x.id === id)) return p.onCanvas?.(id, "rename", name);
    if (model.drawings?.some((x) => x.id === id)) return p.onDrawing?.("rename", id, name);
    if (
      model.sketches.some((s) => s.id === id) ||
      model.links?.some((l) => l.id === id) ||
      model.joints?.some((j) => j.id === id) ||
      model.construct?.some((c) => c.id === id)
    )
      return p.onRenameSketch(id, name);
    p.onRename(id, name);
  };

  const componentShown = (id: string) => !items.find((i) => i.id === id)?.hidden;
  const menuFor = (id: string): { title?: string; entries: MenuEntry[] } => {
    const plane = planeOf(id);
    if (plane) {
      const shown = model.origin.includes(plane);
      return {
        title: `${plane} plane`,
        entries: [
          { id: "sketch", label: `Sketch on the ${plane} plane`, icon: "sketch", onSelect: () => p.onSketchOn(plane) },
          { id: "show", label: shown ? "Hide" : "Show", icon: shown ? "eyeOff" : "eye", onSelect: () => toggle(id, "hidden") },
        ],
      };
    }
    const axis = axisOf(id);
    if (axis) {
      const shown = model.origin.includes(axis);
      return {
        title: `${axis} axis`,
        entries: [{ id: "show", label: shown ? "Hide" : "Show", icon: shown ? "eyeOff" : "eye", onSelect: () => toggle(id, "hidden") }],
      };
    }
    if (id === ROW.point) {
      const shown = model.origin.includes("point");
      return {
        title: "Origin point",
        entries: [{ id: "show", label: shown ? "Hide" : "Show", icon: shown ? "eyeOff" : "eye", onSelect: () => toggle(id, "hidden") }],
      };
    }
    const sk = model.sketches.find((s) => s.id === id);
    // Rename here, in the browser row, rather than in History.
    if (sk)
      return {
        title: sk.name,
        entries: p.sketchMenu(id).map((e) => (e.kind !== "separator" && e.id === "rename" ? { ...e, onSelect: () => p.onRenameIdChange(id) } : e)),
      };
    const con = model.construct?.find((c) => c.id === id);
    if (con)
      return {
        title: con.name,
        entries: [
          ...(con.what === "plane" && p.onSketchOnStep && !con.warning
            ? [{ id: "sketch", label: `Sketch on ${con.name}`, icon: "sketch" as const, onSelect: () => p.onSketchOnStep!(id) }]
            : []),
          { id: "show", label: con.hidden ? "Show" : "Hide", icon: con.hidden ? ("eye" as const) : ("eyeOff" as const), onSelect: () => toggle(id, "hidden") },
          ...p.sketchMenu(id).map((e) => (e.kind !== "separator" && e.id === "rename" ? { ...e, onSelect: () => p.onRenameIdChange(id) } : e)),
        ],
      };
    const joint = model.joints?.find((j) => j.id === id);
    if (joint)
      return {
        title: joint.name,
        entries: [
          {
            id: "show",
            label: joint.hidden ? "Show" : "Hide",
            icon: joint.hidden ? ("eye" as const) : ("eyeOff" as const),
            onSelect: () => toggle(id, "hidden"),
          },
          ...p.sketchMenu(id).map((e) => (e.kind !== "separator" && e.id === "rename" ? { ...e, onSelect: () => p.onRenameIdChange(id) } : e)),
        ],
      };
    if (id === ROW.views)
      return {
        title: "Named views",
        entries: model.readOnly
          ? []
          : [
              { id: "save", label: "Save this view…", icon: "camera", onSelect: () => p.onView?.("save") },
              ...(model.rendering && model.views?.length
                ? [{ id: "strip", label: "Add every view to the strip", icon: "plus" as const, onSelect: () => p.onView?.("strip") }]
                : []),
            ],
      };
    const std = VIEW_ROWS.get(id);
    if (std)
      return {
        title: STANDARD_VIEWS.find((v) => v.id === std)!.name,
        entries:
          std === "home"
            ? [
                { id: "look", label: "Go home", icon: "home", onSelect: () => p.onView?.("look", "home") },
                ...(model.readOnly
                  ? []
                  : [
                      { id: "set-home", label: "Set as home view", icon: "home" as const, onSelect: () => p.onView?.("setHome") },
                      { id: "reset-home", label: "Reset home", disabled: !model.homeSet, onSelect: () => p.onView?.("resetHome") },
                    ]),
              ]
            : [{ id: "look", label: `Look from ${std === "side" ? "the side" : `the ${std}`}`, icon: "camera", onSelect: () => p.onView?.("look", std) }],
      };
    const nv = model.views?.find((x) => x.id === id);
    if (nv)
      return {
        title: nv.name,
        entries: [
          { id: "look", label: `Look from ${nv.name}`, icon: "eye", onSelect: () => p.onView?.("look", id) },
          ...(model.readOnly
            ? []
            : [
                ...(model.rendering ? [{ id: "strip", label: "Add to the strip", icon: "plus" as const, onSelect: () => p.onView?.("strip", id) }] : []),
                { id: "update", label: "Update to this view", icon: "redo" as const, onSelect: () => p.onView?.("update", id) },
                { id: "rename", label: "Rename", icon: "pencil" as const, keys: "F2", onSelect: () => p.onRenameIdChange(id) },
                { id: "delete", label: "Delete", icon: "trash" as const, danger: true, onSelect: () => p.onView?.("delete", id) },
              ]),
        ],
      };
    if (id === ROW.poses || id === ROW.home)
      return {
        title: id === ROW.home ? "Home" : "Poses",
        entries: [
          ...(id === ROW.home ? [{ id: "go", label: "Go to Home", icon: "home" as const, onSelect: () => p.onPose?.(null) }] : []),
          ...(model.readOnly ? [] : [{ id: "save", label: "Save pose", icon: "plus" as const, onSelect: () => p.onSavePose?.() }]),
        ],
      };
    const pose = model.poses?.find((x) => x.id === id);
    if (pose)
      return {
        title: pose.name,
        entries: [
          { id: "go", label: `Go to ${pose.name}`, icon: "joint", onSelect: () => p.onPose?.(id) },
          ...(model.readOnly
            ? []
            : [
                { id: "update", label: "Update to the joints now", icon: "save" as const, onSelect: () => p.onUpdatePose?.(id) },
                { id: "rename", label: "Rename", icon: "pencil" as const, keys: "F2", onSelect: () => p.onRenameIdChange(id) },
                { id: "delete", label: "Delete", icon: "trash" as const, onSelect: () => p.onDeletePose?.(id) },
              ]),
        ],
      };
    const cv = model.canvases?.find((x) => x.id === id);
    if (cv)
      return {
        title: cv.name,
        entries: [
          { id: "show", label: cv.hidden ? "Show" : "Hide", icon: cv.hidden ? "eye" : "eyeOff", onSelect: () => toggle(id, "hidden") },
          ...(model.readOnly
            ? []
            : [
                { id: "edit", label: "Edit", icon: "canvas" as const, onSelect: () => p.onCanvas?.(id, "edit") },
                { id: "rename", label: "Rename", icon: "pencil" as const, keys: "F2", onSelect: () => p.onRenameIdChange(id) },
                { id: "delete", label: "Delete", icon: "trash" as const, onSelect: () => p.onCanvas?.(id, "delete") },
              ]),
        ],
      };
    const sec = model.sections?.find((x) => x.id === id);
    if (sec) {
      const on = model.section === id;
      return {
        title: sec.name,
        entries: [
          { id: "show", label: on ? "Turn off" : "Show", icon: on ? "eyeOff" : "eye", onSelect: () => toggle(id, "hidden") },
          ...(model.readOnly
            ? []
            : [
                { id: "edit", label: "Edit", icon: "section" as const, onSelect: () => p.onEditSection?.(id) },
                { id: "rename", label: "Rename", icon: "pencil" as const, keys: "F2", onSelect: () => p.onRenameIdChange(id) },
                { id: "delete", label: "Delete", icon: "trash" as const, onSelect: () => p.onDeleteSection?.(id) },
              ]),
        ],
      };
    }
    const dr = model.drawings?.find((x) => x.id === id);
    if (dr)
      return {
        title: dr.name,
        entries: [
          { id: "open", label: "Open", icon: "drawing", onSelect: () => p.onDrawing?.("open", id) },
          ...(model.readOnly
            ? []
            : [
                { id: "settings", label: "Sheet settings", icon: "settings" as const, onSelect: () => p.onDrawing?.("settings", id) },
                { id: "rename", label: "Rename", icon: "pencil" as const, keys: "F2", onSelect: () => p.onRenameIdChange(id) },
                { id: "delete", label: "Delete", icon: "trash" as const, onSelect: () => p.onDrawing?.("delete", id) },
              ]),
        ],
      };
    if (id === ROW.schematic || id === ROW.pcb || id === ROW.electronics)
      return {
        title: id === ROW.pcb ? "PCB" : id === ROW.schematic ? "Schematic" : "Electronics",
        entries: [
          ...(id === ROW.pcb
            ? []
            : [{ id: "schematic", label: "Open the schematic", icon: "schematic" as const, onSelect: () => p.onElectronics?.("schematic") }]),
          ...(id === ROW.schematic ? [] : [{ id: "pcb", label: "Open the PCB", icon: "pcb" as const, onSelect: () => p.onElectronics?.("pcb") }]),
        ],
      };
    if (id === ROW.drawings)
      return {
        title: "Drawings",
        entries: model.readOnly
          ? []
          : [
              { id: "new", label: "New drawing", icon: "drawing", onSelect: () => p.onDrawing?.("new") },
              { id: "every", label: "Drawing of every part", icon: "drawing", onSelect: () => p.onDrawing?.("everyPart") },
              { id: "sketches", label: "Drawing from sketches", icon: "drawing", onSelect: () => p.onDrawing?.("fromSketches") },
            ],
      };
    // Print in place (a hinge, a box and its lid): every body of a component or the model in one file.
    const exportEntry = (ids: string[], name: string): MenuEntry[] =>
      p.onExportBodies ? [{ id: "export", label: "Export…", icon: "download", disabled: !ids.length, onSelect: () => p.onExportBodies?.(ids, name) }] : [];
    const link = model.links?.find((l) => l.id === id);
    const heldIds = (c: string) => {
      const h = owners(model).held(c);
      return [...h.parts, ...h.rest].map((x) => x.id);
    };
    if (link)
      return {
        title: link.name,
        entries: [
          ...(model.readOnly || model.active === id
            ? []
            : [{ id: "activate", label: "Activate", icon: "radioOn" as const, onSelect: () => p.onActivate?.(id) }]),
          { id: "select", label: "Select its bodies", icon: "component", onSelect: () => select([id]) },
          { id: "show", label: componentShown(id) ? "Hide" : "Show", icon: componentShown(id) ? "eyeOff" : "eye", onSelect: () => toggle(id, "hidden") },
          ...(p.isolateMenu?.(heldIds(id), link.name) ?? []),
          ...(model.readOnly ? [] : (p.referenceMenu?.(heldIds(id), link.name) ?? [])),
          { id: "rename", label: "Rename", icon: "pencil", keys: "F2", onSelect: () => p.onRenameIdChange(id) },
          ...exportEntry(
            owners(model)
              .held(id)
              .parts.map((x) => x.id),
            link.name,
          ),
          ...(model.readOnly ? [] : (p.componentMenu?.(id) ?? [])),
        ],
      };
    if (id === ROW.root)
      return {
        title: model.name,
        entries: [
          ...(model.active && !model.readOnly
            ? [{ id: "activate", label: "Activate the model", icon: "radioOn" as const, onSelect: () => p.onActivate?.(null) }]
            : []),
          ...exportEntry(
            model.parts.map((x) => x.id),
            model.name,
          ),
        ],
      };
    if (model.parts.some((x) => x.id === id)) {
      const chosen = model.parts.filter((x) => p.selection.includes(x.id));
      return { title: chosen.length > 1 ? `${chosen.length} parts` : chosen[0]?.name, entries: p.partMenu(p.selection) };
    }
    return { entries: [] };
  };
  // Move into a component (#334): what a drag does, from the menu, for touch and the keyboard.
  const o = owners(model);
  const ownerOf = (id: string): string | undefined => {
    const c = o.comps.find((x) => x.id === id);
    if (c) return o.parentOf(c);
    const part = model.parts.find((x) => x.id === id);
    const known = (k?: string) => (k && o.comps.some((x) => x.id === k) ? k : undefined);
    if (part) return known(part.link);
    return known([...model.sketches, ...(model.construct ?? [])].find((x) => x.id === id)?.component);
  };
  const movable = (id: string) => items.some((i) => i.id === id && i.move);
  /** What a drag of `id` moves: the selection's bodies with it, when it's one of them. */
  const moving = (id: string) => (p.selection.includes(id) ? [...new Set([id, ...p.selection.filter(movable)])] : [id]);
  const moveTo = (ids: string[], to: string | null) =>
    p.onMoveInto?.(
      ids.filter((x) => (ownerOf(x) ?? null) !== to && x !== to),
      to,
    );
  const dropInto = (id: string, row: string) => {
    const f = folderOf(row);
    moveTo(moving(id), row === ROW.root ? null : f ? (f.c ?? null) : row);
  };
  const moveEntries = (id: string): MenuEntry[] => {
    if (!movable(id) || !p.onMoveInto) return [];
    const now = ownerOf(id);
    const inside = new Set([id, ...o.inside(id)]);
    return [
      ...(now ? [{ id: "move-model", label: `Move to ${model.name}`, icon: "layers" as const, onSelect: () => moveTo(moving(id), null) }] : []),
      ...o.comps
        .filter((c) => c.id !== now && !inside.has(c.id))
        .map((c) => ({ id: `move-${c.id}`, label: `Move into ${c.name}`, icon: "component" as const, onSelect: () => moveTo(moving(id), c.id) })),
    ];
  };
  const shown = menu ? menuFor(menu.id) : null;
  const extra = menu ? moveEntries(menu.id) : [];
  const open = shown && extra.length ? { ...shown, entries: [...shown.entries, { kind: "separator" as const, id: "move-sep" }, ...extra] } : shown;

  return (
    <>
      <h2 className="bc-sr-only">Browser</h2>
      <PartsTree
        label="Browser"
        items={items}
        selection={other ? [...p.selection, other] : p.selection}
        onSelect={select}
        onRename={rename}
        onToggle={toggle}
        onReorder={(id, before) => model.parts.some((x) => x.id === id) && p.onReorder(id, before)}
        onDropInto={p.onMoveInto && !model.readOnly ? dropInto : undefined}
        toggles={["hidden", "ghost", "highlight"]}
        renameId={p.renameId}
        onRenameIdChange={p.onRenameIdChange}
        onContextMenu={(id, at) => setMenu({ id, at })}
        onOpen={(id) =>
          id === ROW.schematic || id === ROW.pcb
            ? (p.onElectronics?.(id === ROW.pcb ? "pcb" : "schematic"), true)
            : !model.readOnly &&
              (model.drawings?.some((x) => x.id === id)
                ? (p.onDrawing?.("open", id), true)
                : model.sections?.some((x) => x.id === id)
                  ? (p.onEditSection?.(id), true)
                  : !!model.canvases?.some((x) => x.id === id) && (p.onCanvas?.(id, "edit"), true))
        }
      />
      {/* The how-to tips live in the tips card (Help → Tips); only the empty model keeps a first step here. */}
      {model.parts.length === 0 && <p className="bc-note">Double-click the name to rename your model. Add a shape from the Library, or start a sketch (K).</p>}
      <ContextMenu
        at={open && open.entries.length ? menu!.at : null}
        onClose={() => setMenu(null)}
        label="Browser actions"
        title={open?.title}
        entries={open?.entries ?? []}
      />
    </>
  );
}
