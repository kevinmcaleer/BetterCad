import { growFaces } from "./grow";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  addFinish,
  addStitch,
  addSurface,
  addTrim,
  newId,
  trimPoint,
  updateFinish,
  updateSurface,
  type ExtendHow,
  type FinishFeature,
  type ModelDoc,
  type Part,
  type SurfaceFeature,
  type ThickenSide,
} from "../state/document";
import type { BodyMesh } from "@bettercad/kernel";
import type { View3DHandle } from "../viewport/View3D";
import type { Engine } from "../viewport/engine";
import type { Pick } from "../viewport/ids";
import { PREVIEW_ID, type PreviewRequest } from "../kernel/usePreview";
import { pickNames } from "../finish/names";

/**
 * The Surface tab's tools (#842). Offset surface (#873, #876): click faces of one body, set how far off them, and
 * they become a surface body of their own. Thicken (#874): click a surface, set the wall and the side, and it becomes
 * a solid. Patch (#871): click an edge of a gap and it is filled with a new surface. Stitch (#880): click surfaces
 * whose edges meet and they become one body, a solid when nothing is left open. Unstitch: click faces and they leave
 * their body as a surface. Trim (#877): click a surface, the body that cuts it, then the pieces to remove. Extend
 * (#879): click open edges of a surface and set how far to carry it on. Untrim (#878): click an edge of a hole in a
 * face and the face is whole there again. Ruled surface (#872): click edges of any body and a straight strip stands
 * out from them. Merge faces (#881): click a body and its faces on the same surface become one. Nothing goes on the timeline until Enter; until then `preview` asks the kernel for the
 * result.
 */
export type SurfaceToolId =
  | "offsetSurface"
  | "thicken"
  | "patch"
  | "stitch"
  | "unstitch"
  | "trim"
  | "extend"
  | "untrim"
  | "mergeFaces"
  | "closeHoles"
  | "ruled"
  | "boundaryFill"
  | "deleteFace"
  | "replaceFace";

/** What each tool picks in the view. */
const PICKS: Record<SurfaceToolId, "face" | "edge" | "body"> = {
  offsetSurface: "face",
  unstitch: "face",
  deleteFace: "face",
  replaceFace: "face",
  patch: "edge",
  extend: "edge",
  untrim: "edge",
  ruled: "edge",
  mergeFaces: "body",
  closeHoles: "body",
  thicken: "body",
  stitch: "body",
  trim: "body",
  boundaryFill: "body",
};

export interface SurfaceDeps {
  tool: SurfaceToolId;
  record: (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string) => void;
  /** Changes the document in place, as one undo step (a step opened from the timeline). */
  update: (fn: (d: ModelDoc) => ModelDoc, label: string) => void;
  doc: ModelDoc;
  at: number;
  parts: Part[];
  meshes?: Map<string, { mesh: BodyMesh; names?: { faces: string[]; edges: string[] } }>;
  view: RefObject<View3DHandle>;
  onClose: () => void;
  say: (text: string, error?: boolean) => void;
}

/** The body the preview of a new surface is drawn as, before it has one of its own. */
const PREVIEW_BODY = "preview-surface";

/** What Delete face does with the gap the faces leave. */
export type Gap = "heal" | "fill" | "smooth" | "open";
const GAP: Record<Gap, { open?: true; fill?: true; smooth?: true }> = {
  heal: {},
  fill: { fill: true },
  smooth: { fill: true, smooth: true },
  open: { open: true },
};

const faces = (n: number) => (n === 1 ? "1 face" : `${n} faces`);
const surfaces = (n: number) => (n === 1 ? "1 surface" : `${n} surfaces`);

export function useSurface(d: SurfaceDeps) {
  const deps = useRef(d);
  deps.current = d;
  const [part, setPart] = useState<string | null>(null);
  const [refs, setRefs] = useState<number[]>([]);
  const [distance, setDistance] = useState(0);
  const [thickness, setThickness] = useState(2);
  const [side, setSide] = useState<ThickenSide>("out");
  const [tangent, setTangent] = useState(false);
  const [tolerance, setTolerance] = useState(0.01);
  /** Close holes: the biggest hole to close, mm across; 0 closes every one (#864). */
  const [holeSize, setHoleSize] = useState(0);
  /** Close holes: a patch that follows the curve of the mesh, on an import held as triangles (#864). */
  const [smoothHoles, setSmoothHoles] = useState(false);
  /** Delete face on a mesh: how sharp a join Grow stops at, in degrees (#857). */
  const [growAngle, setGrowAngle] = useState(30);
  /**
   * Delete face: the faces beside grow to close the gap, a flat patch fills it (#891), or the body is left open.
   * Until you choose, a mesh is filled, since its faces can't grow, and any other body is healed.
   */
  const [chosenGap, setGap] = useState<Gap | null>(null);
  const picked = d.parts.find((p) => p.id === part);
  const gap: Gap = chosenGap ?? (picked && (picked.imported?.mesh || picked.ops?.some((o) => o.op === "tessellate")) ? "fill" : "heal");
  /** Replace face: the surface is carried on past its own edges, so it reaches across the body. */
  const [stretch, setStretch] = useState(false);
  /** Stitch: the surfaces joined to the first one picked (`part`). */
  const [others, setOthers] = useState<string[]>([]);
  /** Trim: a point on each piece to remove, in the surface's own coordinates. */
  const [drop, setDrop] = useState<[number, number, number][]>([]);
  /** Extend: how far, and how the surface leaves its edge. */
  const [reach, setReach] = useState(5);
  const [how, setHow] = useState<ExtendHow>("natural");
  /** Ruled surface: square to the face beside the edge or along it, and how far it leans, in degrees. */
  const [rule, setRule] = useState<"normal" | "tangent">("normal");
  const [angle, setAngle] = useState(0);
  /** A step opened from the timeline: its sizes change, its picks stay. */
  const [editId, setEditId] = useState<string | null>(null);
  const live = useRef({
    part,
    refs,
    distance,
    thickness,
    side,
    editId,
    tangent,
    tolerance,
    others,
    drop,
    reach,
    how,
    rule,
    angle,
    gap,
    stretch,
    holeSize,
    smoothHoles,
  });
  live.current = {
    part,
    refs,
    distance,
    thickness,
    side,
    editId,
    tangent,
    tolerance,
    others,
    drop,
    reach,
    how,
    rule,
    angle,
    gap,
    stretch,
    holeSize,
    smoothHoles,
  };
  const kind = PICKS[d.tool];
  const engineOf = useCallback((): Engine | null => d.view.current?.engine() ?? null, [d.view]);

  // Swapping between the two tools starts again.
  useEffect(() => {
    setPart(null);
    setRefs([]);
    setOthers([]);
    setDrop([]);
    setEditId(null);
  }, [d.tool]);

  // The body goes away (undo, delete): start again.
  useEffect(() => {
    if (part && !d.parts.some((p) => p.id === part)) {
      setPart(null);
      setRefs([]);
      setOthers([]);
      setDrop([]);
    }
  }, [part, d.parts]);

  useEffect(() => {
    const eng = engineOf();
    if (!eng || editId) return;
    const tool = deps.current.tool;
    const isSurface = (id: string) => !!deps.current.meshes?.get(id)?.mesh.open;
    // Close holes: a surface, or an imported mesh. A mesh with gaps is not drawn open, so the kernel says when it has none.
    const holed = (id: string) => isSurface(id) || !!deps.current.parts.find((x) => x.id === id)?.imported?.mesh;
    const nameOf = (id: string) => deps.current.parts.find((x) => x.id === id)?.name ?? "that body";
    eng.setInput({
      move: (p, _m, pressed) => {
        if (pressed) return;
        const hit = eng.pick(p.x, p.y, kind);
        const L = live.current;
        // Trim: a surface first, then any other body to cut it with, then the surface again for its pieces.
        const fits =
          tool === "trim"
            ? !L.part
              ? isSurface(hit?.body ?? "")
              : L.others.length
                ? hit?.body === L.part
                : hit?.body !== L.part
            : tool === "mergeFaces" || tool === "boundaryFill" || tool === "replaceFace"
              ? true
              : tool === "closeHoles"
                ? holed(hit?.body ?? "")
                : kind === "body"
                  ? isSurface(hit?.body ?? "")
                  : (!L.part || hit?.body === L.part) && ((tool !== "extend" && tool !== "untrim") || isSurface(hit?.body ?? ""));
        eng.showHover(hit && fits ? hit : null);
      },
      down: (p) => {
        const hit = eng.pick(p.x, p.y, kind);
        if (!hit) return false;
        const L = live.current;
        if (tool === "trim") {
          if (!L.part) {
            if (isSurface(hit.body)) setPart(hit.body);
            else deps.current.say(`${nameOf(hit.body)} is a solid. Trim cuts surfaces: use Combine or Split body for solids`, true);
          } else if (!L.others.length) {
            if (hit.body === L.part) deps.current.say(`Now click the body that cuts ${nameOf(L.part)}`, true);
            else setOthers([hit.body]);
          } else {
            const at = eng.surfaceAt(p.x, p.y);
            const own = deps.current.parts.find((x) => x.id === L.part);
            if (!at || at.body !== L.part || !own) deps.current.say(`Click a piece of ${nameOf(L.part)} to remove it`, true);
            else setDrop((ds) => [...ds, trimPoint(own, at.point)]);
          }
          return true;
        }
        if (tool === "extend" && !isSurface(hit.body)) {
          deps.current.say(`${nameOf(hit.body)} is a solid. Extend grows surfaces: use Push/pull for solids`, true);
          return true;
        }
        if (tool === "untrim" && !isSurface(hit.body)) {
          deps.current.say(`${nameOf(hit.body)} is a solid. Untrim fills holes in surfaces`, true);
          return true;
        }
        if (tool === "mergeFaces") {
          setPart(hit.body);
          return true;
        }
        if (tool === "closeHoles") {
          if (!holed(hit.body)) deps.current.say(`${nameOf(hit.body)} is a closed solid. It has no holes to close`, true);
          else setPart(hit.body);
          return true;
        }
        // Boundary fill: any body is a wall, surface or solid. A second click takes one out again.
        if (tool === "boundaryFill") {
          if (!L.part) setPart(hit.body);
          else if (hit.body === L.part) {
            setPart(L.others[0] ?? null);
            setOthers((o) => o.slice(1));
          } else setOthers((o) => (o.includes(hit.body) ? o.filter((x) => x !== hit.body) : [...o, hit.body]));
          return true;
        }
        if (kind === "body") {
          if (!isSurface(hit.body))
            deps.current.say(`${nameOf(hit.body)} is solid already. Click a surface to ${tool === "stitch" ? "stitch" : "thicken"}`, true);
          else if (tool === "thicken" || !L.part) setPart(hit.body);
          // Stitch: the first surface keeps its name; clicking another adds it, or takes it out again.
          else if (hit.body !== L.part) setOthers((o) => (o.includes(hit.body) ? o.filter((x) => x !== hit.body) : [...o, hit.body]));
          return true;
        }
        // Replace face: faces of a solid, then the surface that takes their place.
        if (tool === "replaceFace") {
          if (!L.part && isSurface(hit.body)) {
            deps.current.say(`${nameOf(hit.body)} is a surface. Click the faces to replace on a solid first`, true);
            return true;
          }
          if (L.part && hit.body !== L.part) {
            if (isSurface(hit.body)) setOthers([hit.body]);
            else deps.current.say(`${nameOf(hit.body)} is a solid. Click the surface to put in the faces' place`, true);
            return true;
          }
        }
        if (L.part && hit.body !== L.part) {
          deps.current.say(`One body at a time: pick more on ${nameOf(L.part)}, or press Esc to start again`, true);
          return true;
        }
        setPart(hit.body);
        setRefs((r) => (r.includes(hit.index) ? r.filter((i) => i !== hit.index) : [...r, hit.index]));
        return true;
      },
      leave: () => eng.showHover(null),
    });
    return () => {
      eng.setInput(null);
      eng.showHover(null);
    };
  }, [kind, editId, engineOf]);

  const picks = useMemo<Pick[]>(
    () =>
      !part || editId
        ? []
        : kind === "body"
          ? [part, ...others].map((body) => ({ body, kind: "body" as const, index: 0 }))
          : [
              ...refs.map((index) => ({ body: part, kind, index })),
              ...(d.tool === "replaceFace" ? others.map((body) => ({ body, kind: "body" as const, index: 0 })) : []),
            ],
    [part, refs, others, kind, editId, d.tool],
  );

  const done = useCallback((typed?: number) => {
    const D = deps.current;
    const L = live.current;
    const name = D.parts.find((x) => x.id === L.part)?.name ?? "the body";
    if (D.tool === "offsetSurface") {
      if (!L.part || !L.refs.length) return D.say("Click the faces to copy as a surface", true);
      const by = typed ?? L.distance;
      if (L.editId) D.update((doc) => updateSurface(doc, L.editId!, { distance: by }), "Edit offset surface");
      else {
        const names = pickNames(D.meshes?.get(L.part)?.names, "faces", L.refs);
        const params = { part: L.part, refs: L.refs, names, distance: by };
        D.record((doc, at) => addSurface(doc, params, newId("f"), newId(), at), "Offset surface");
      }
      D.say(
        by
          ? `Made a surface ${Math.abs(by)} mm ${by > 0 ? "outside" : "inside"} ${faces(L.refs.length)} of ${name}`
          : `Copied ${faces(L.refs.length)} of ${name} as a surface`,
      );
    } else if (D.tool === "patch") {
      if (!L.part || !L.refs.length) return D.say("Click an edge of the gap to patch", true);
      if (L.editId) D.update((doc) => updateSurface(doc, L.editId!, { tangent: L.tangent }), "Edit patch");
      else {
        const names = pickNames(D.meshes?.get(L.part)?.names, "edges", L.refs);
        const params = { part: L.part, refs: L.refs, names, distance: 0, how: "patch" as const, tangent: L.tangent };
        D.record((doc, at) => addSurface(doc, params, newId("f"), newId(), at), "Patch");
      }
      D.say(`Patched a gap in ${name}. Stitch joins the patch to it`);
    } else if (D.tool === "unstitch") {
      if (!L.part || !L.refs.length) return D.say("Click the faces to take off", true);
      const names = pickNames(D.meshes?.get(L.part)?.names, "faces", L.refs);
      const params = { part: L.part, refs: L.refs, names, distance: 0, how: "unstitch" as const };
      D.record((doc, at) => addSurface(doc, params, newId("f"), newId(), at), "Unstitch");
      D.say(`Took ${faces(L.refs.length)} off ${name} as a surface`);
    } else if (D.tool === "deleteFace") {
      if (!L.part || !L.refs.length) return D.say("Click the faces to delete", true);
      const names = pickNames(D.meshes?.get(L.part)?.names, "faces", L.refs);
      const params = { type: "deleteFace" as const, part: L.part, refs: L.refs, names, size: 0, ...GAP[L.gap] };
      D.record((doc, at) => addFinish(doc, params, newId("f"), at), "Delete face");
      D.say(
        `Deleted ${faces(L.refs.length)} of ${name}${L.gap === "open" ? ", left open" : L.gap === "fill" ? " and filled the gap" : L.gap === "smooth" ? " and filled the gap smooth" : ""}`,
      );
    } else if (D.tool === "replaceFace") {
      if (!L.part || !L.refs.length) return D.say("Click the faces to replace", true);
      const tool = L.others[0];
      if (!tool) return D.say("Click the surface to put in their place", true);
      const names = pickNames(D.meshes?.get(L.part)?.names, "faces", L.refs);
      const params = { type: "replaceFace" as const, part: L.part, refs: L.refs, names, size: 0, tool, ...(L.stretch ? { extend: true as const } : {}) };
      D.record((doc, at) => addFinish(doc, params, newId("f"), at), "Replace face");
      D.say(`Replaced ${faces(L.refs.length)} of ${name} with ${D.parts.find((x) => x.id === tool)?.name ?? "the surface"}`);
    } else if (D.tool === "trim") {
      const [target, cutter, points] = [L.part, L.others[0], L.drop];
      if (!target || !cutter) return D.say("Click a surface, then the body that cuts it", true);
      if (!points.length) return D.say(`Click the pieces of ${name} to remove`, true);
      D.record((doc, at) => addTrim(doc, target, cutter, points, newId("f"), at), "Trim");
      D.say(`Trimmed ${name}`);
    } else if (D.tool === "ruled") {
      if (!L.part || !L.refs.length) return D.say("Click the edges to rule a surface from", true);
      const by = typed ?? L.reach;
      if (!by) return D.say("Type a distance. A minus distance goes the other way", true);
      if (L.editId) D.update((doc) => updateSurface(doc, L.editId!, { distance: by, rule: L.rule, angle: L.angle }), "Edit ruled surface");
      else {
        const names = pickNames(D.meshes?.get(L.part)?.names, "edges", L.refs);
        const params = { part: L.part, refs: L.refs, names, distance: by, how: "ruled" as const, rule: L.rule, angle: L.angle };
        D.record((doc, at) => addSurface(doc, params, newId("f"), newId(), at), "Ruled surface");
      }
      D.say(`Made a ruled surface ${Math.abs(by)} mm wide from ${L.refs.length === 1 ? "1 edge" : `${L.refs.length} edges`} of ${name}`);
    } else if (D.tool === "untrim") {
      if (!L.part || !L.refs.length) return D.say("Click an edge of the hole to take out", true);
      const names = pickNames(D.meshes?.get(L.part)?.names, "edges", L.refs);
      const params = { type: "untrim" as const, part: L.part, refs: L.refs, names, size: 0 };
      D.record((doc, at) => addFinish(doc, params, newId("f"), at), "Untrim");
      D.say(`Took ${L.refs.length === 1 ? "1 hole" : `${L.refs.length} holes`} out of ${name}`);
    } else if (D.tool === "mergeFaces") {
      if (!L.part) return D.say("Click the body whose faces to merge", true);
      const params = { type: "mergeFaces" as const, part: L.part, refs: [], size: 0 };
      D.record((doc, at) => addFinish(doc, params, newId("f"), at), "Merge faces");
      D.say(`Merged the faces of ${name} that lie on the same surface`);
    } else if (D.tool === "closeHoles") {
      if (!L.part) return D.say("Click the body whose holes to close", true);
      const upTo = L.holeSize > 0 ? L.holeSize : 0;
      const curved = L.smoothHoles && !!D.parts.find((x) => x.id === L.part)?.imported?.skin;
      const params = { type: "closeHoles" as const, part: L.part, refs: [], size: upTo, ...(curved ? { smooth: true as const } : {}) };
      D.record((doc, at) => addFinish(doc, params, newId("f"), at), "Close holes");
      D.say(upTo ? `Closed the holes of ${name} up to ${upTo} mm across` : `Closed the holes of ${name}`);
    } else if (D.tool === "extend") {
      if (!L.part || !L.refs.length) return D.say("Click an open edge of a surface to extend", true);
      const size = typed ?? L.reach;
      if (!size || (size < 0 && L.how !== "perpendicular")) return D.say("Type a distance above 0 mm", true);
      if (L.editId) D.update((doc) => updateFinish(doc, L.editId!, { size, how: L.how }), "Edit extend");
      else {
        const names = pickNames(D.meshes?.get(L.part)?.names, "edges", L.refs);
        const params = { type: "extend" as const, part: L.part, refs: L.refs, names, size, how: L.how };
        D.record((doc, at) => addFinish(doc, params, newId("f"), at), "Extend");
      }
      D.say(`Extended ${name} by ${Math.abs(size)} mm`);
    } else if (D.tool === "boundaryFill") {
      if (!L.part || !L.others.length) return D.say("Click two or more surfaces or bodies that close off a space", true);
      const params = { part: L.part, refs: [], distance: 0, how: "fill" as const, walls: L.others };
      D.record((doc, at) => addSurface(doc, params, newId("f"), newId(), at), "Boundary fill");
      D.say(`Filled the space between ${1 + L.others.length} bodies`);
    } else if (D.tool === "stitch") {
      if (!L.part || !L.others.length) return D.say("Click two or more surfaces to stitch", true);
      const within = typed ?? L.tolerance;
      if (!(within > 0)) return D.say("Type a tolerance above 0 mm", true);
      const [target, tools] = [L.part, L.others];
      D.record((doc, at) => addStitch(doc, target, tools, within, newId("f"), at), "Stitch");
      D.say(`Stitched ${surfaces(tools.length)} to ${name}`);
    } else {
      if (!L.part) return D.say("Click the surface to thicken", true);
      const size = typed ?? L.thickness;
      if (!(size > 0)) return D.say("Type a thickness above 0 mm", true);
      if (L.editId) D.update((doc) => updateFinish(doc, L.editId!, { size, side: L.side }), "Edit thicken");
      else {
        const params = { type: "thicken" as const, part: L.part, refs: [], size, side: L.side };
        D.record((doc, at) => addFinish(doc, params, newId("f"), at), "Thicken");
      }
      D.say(`Thickened ${name} to ${size} mm`);
    }
    setPart(null);
    setRefs([]);
    setOthers([]);
    setDrop([]);
    setEditId(null);
    D.onClose();
  }, []);

  /** Opens a step from the timeline to change its sizes. */
  const edit = useCallback((f: SurfaceFeature | FinishFeature) => {
    setEditId(f.id);
    setPart(f.part);
    setRefs(f.refs);
    if (f.type === "surface") {
      setDistance(f.distance);
      setTangent(!!f.tangent);
      if (f.how === "ruled") {
        setReach(f.distance);
        setRule(f.rule ?? "normal");
        setAngle(f.angle ?? 0);
      }
    } else if (f.type === "extend") {
      setReach(f.size);
      setHow(f.how ?? "natural");
    } else {
      setThickness(f.size);
      setSide(f.side ?? "out");
    }
  }, []);

  const clear = useCallback(() => {
    setPart(null);
    setRefs([]);
    setOthers([]);
    setDrop([]);
    engineOf()?.showHover(null);
  }, [engineOf]);

  /** The step as it would be with these picks and sizes, for the kernel to build and the view to show. */
  const preview = useMemo<PreviewRequest | null>(() => {
    if (!part) return null;
    const i = editId ? d.doc.features.findIndex((f) => f.id === editId) : -1;
    if (editId && i < 0) return null;
    if (d.tool === "unstitch") return null;
    if (d.tool === "deleteFace") {
      if (!refs.length) return null;
      const params = { type: "deleteFace" as const, part, refs, size: 0, ...GAP[gap] };
      return { doc: addFinish(d.doc, params, PREVIEW_ID, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [part] };
    }
    if (d.tool === "replaceFace") {
      const tool = others[0];
      if (!refs.length || !tool) return null;
      const params = { type: "replaceFace" as const, part, refs, size: 0, tool, ...(stretch ? { extend: true as const } : {}) };
      return { doc: addFinish(d.doc, params, PREVIEW_ID, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [part], dim: [tool] };
    }
    if (d.tool === "stitch") {
      if (!others.length || !(tolerance > 0)) return null;
      return { doc: addStitch(d.doc, part, others, tolerance, PREVIEW_ID, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [part], dim: others };
    }
    if (d.tool === "boundaryFill") {
      if (!others.length) return null;
      const params = { part, refs: [], distance: 0, how: "fill" as const, walls: others };
      return { doc: addSurface(d.doc, params, PREVIEW_ID, PREVIEW_BODY, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [PREVIEW_BODY], dim: [part, ...others] };
    }
    if (d.tool === "trim") {
      if (!others[0]) return null;
      return { doc: addTrim(d.doc, part, others[0], drop, PREVIEW_ID, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [part] };
    }
    if (d.tool === "ruled") {
      if (!refs.length || !reach || !(Math.abs(angle) < 90)) return null;
      if (editId) {
        const f = d.doc.features[i] as SurfaceFeature;
        return { doc: updateSurface(d.doc, editId, { distance: reach, rule, angle }), upTo: i + 1, step: editId, show: [f.body.id] };
      }
      const params = { part, refs, distance: reach, how: "ruled" as const, rule, angle };
      return { doc: addSurface(d.doc, params, PREVIEW_ID, PREVIEW_BODY, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [PREVIEW_BODY] };
    }
    if (d.tool === "untrim") {
      if (!refs.length) return null;
      return { doc: addFinish(d.doc, { type: "untrim", part, refs, size: 0 }, PREVIEW_ID, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [part] };
    }
    if (d.tool === "closeHoles")
      return {
        doc: addFinish(
          d.doc,
          {
            type: "closeHoles",
            part,
            refs: [],
            size: holeSize > 0 ? holeSize : 0,
            ...(smoothHoles && picked?.imported?.skin ? { smooth: true as const } : {}),
          },
          PREVIEW_ID,
          d.at,
        ),
        upTo: d.at + 1,
        step: PREVIEW_ID,
        show: [part],
      };
    if (d.tool === "mergeFaces")
      return { doc: addFinish(d.doc, { type: "mergeFaces", part, refs: [], size: 0 }, PREVIEW_ID, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [part] };
    if (d.tool === "extend") {
      if (!refs.length || !reach || (reach < 0 && how !== "perpendicular")) return null;
      if (editId) return { doc: updateFinish(d.doc, editId, { size: reach, how }), upTo: i + 1, step: editId, show: [part] };
      const params = { type: "extend" as const, part, refs, size: reach, how };
      return { doc: addFinish(d.doc, params, PREVIEW_ID, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [part] };
    }
    if (d.tool === "patch") {
      if (!refs.length) return null;
      if (editId) {
        const f = d.doc.features[i] as SurfaceFeature;
        return { doc: updateSurface(d.doc, editId, { tangent }), upTo: i + 1, step: editId, show: [f.body.id] };
      }
      const params = { part, refs, distance: 0, how: "patch" as const, tangent };
      return { doc: addSurface(d.doc, params, PREVIEW_ID, PREVIEW_BODY, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [PREVIEW_BODY] };
    }
    if (d.tool === "offsetSurface") {
      if (!refs.length) return null;
      if (editId) {
        const f = d.doc.features[i] as SurfaceFeature;
        return { doc: updateSurface(d.doc, editId, { distance }), upTo: i + 1, step: editId, show: [f.body.id] };
      }
      // A plain copy lies on its faces, which the picks already light up.
      if (!distance) return null;
      return { doc: addSurface(d.doc, { part, refs, distance }, PREVIEW_ID, PREVIEW_BODY, d.at), upTo: d.at + 1, step: PREVIEW_ID, show: [PREVIEW_BODY] };
    }
    if (!(thickness > 0)) return null;
    if (editId) return { doc: updateFinish(d.doc, editId, { size: thickness, side }), upTo: i + 1, step: editId, show: [part] };
    return {
      doc: addFinish(d.doc, { type: "thicken", part, refs: [], size: thickness, side }, PREVIEW_ID, d.at),
      upTo: d.at + 1,
      step: PREVIEW_ID,
      show: [part],
    };
  }, [
    d.tool,
    d.doc,
    d.at,
    part,
    refs,
    others,
    distance,
    thickness,
    side,
    tangent,
    tolerance,
    editId,
    drop,
    reach,
    how,
    rule,
    angle,
    gap,
    stretch,
    holeSize,
    smoothHoles,
    picked,
  ]);

  const partName = part ? (d.parts.find((p) => p.id === part)?.name ?? null) : null;
  const help = editId
    ? "Change the settings. Enter keeps them, Esc leaves it as it was."
    : d.tool === "offsetSurface"
      ? part
        ? `Click more faces of ${partName}, or a picked one to drop it. Enter makes the surface.`
        : "Click the faces to copy as a surface."
      : d.tool === "unstitch"
        ? part
          ? `Click more faces of ${partName}, or a picked one to drop it. Enter takes them off.`
          : "Click the faces to take off their body."
        : d.tool === "deleteFace"
          ? part
            ? `Click more faces of ${partName}, or a picked one to drop it. Enter deletes them.`
            : "Click the faces to delete."
          : d.tool === "replaceFace"
            ? !part
              ? "Click the faces to replace, on a solid."
              : others.length
                ? `Enter ends ${partName} on the surface. Click another surface to use that instead.`
                : `Click more faces of ${partName}, then the surface to put in their place.`
            : d.tool === "patch"
              ? part
                ? `Enter fills the gap in ${partName}. Click more edges if the loop wasn't found from one.`
                : "Click an edge of the gap to patch."
              : d.tool === "boundaryFill"
                ? part
                  ? others.length
                    ? "Click more walls, or a picked one to drop it. Enter fills the space they close off."
                    : "Click the other surfaces and bodies round the space."
                  : "Click the surfaces and bodies round the space to fill."
                : d.tool === "trim"
                  ? !part
                    ? "Click the surface to trim."
                    : !others.length
                      ? `Click the body that cuts ${partName}.`
                      : drop.length
                        ? "Click more pieces to remove. Enter trims the surface."
                        : `Click the pieces of ${partName} to remove.`
                  : d.tool === "ruled"
                    ? part
                      ? `Set how wide and which way. Click more edges of ${partName}, or Enter to make the surface.`
                      : "Click the edges to rule a surface from."
                    : d.tool === "untrim"
                      ? part
                        ? `Enter makes ${partName} whole there. Click an edge of another hole to take that out too.`
                        : "Click an edge of a hole in a surface."
                      : d.tool === "closeHoles"
                        ? part
                          ? `Enter closes every hole of ${partName}.`
                          : "Click a body with holes: a surface, or an import with gaps."
                        : d.tool === "mergeFaces"
                          ? part
                            ? `Enter merges the faces of ${partName} that lie on the same surface.`
                            : "Click the body whose faces to merge."
                          : d.tool === "extend"
                            ? part
                              ? `Set how far and which way. Click more open edges of ${partName}, or Enter to extend it.`
                              : "Click an open edge of a surface to extend."
                            : d.tool === "stitch"
                              ? part
                                ? `Click the surfaces to join to ${partName}. Enter stitches them.`
                                : "Click the first surface to stitch."
                              : part
                                ? `Set how thick and which side. Enter thickens ${partName}.`
                                : "Click the surface to thicken.";

  return {
    tool: d.tool,
    part,
    partName,
    refs,
    picks,
    distance,
    setDistance,
    thickness,
    setThickness,
    side,
    setSide,
    tangent,
    setTangent,
    gap,
    setGap,
    stretch,
    setStretch,
    tolerance,
    setTolerance,
    holeSize,
    setHoleSize,
    smoothHoles,
    setSmoothHoles,
    growAngle,
    setGrowAngle,
    /** Delete face on a mesh: spreads the pick over the smooth area round it, as far as joins sharper than the angle. */
    grow: () => {
      const mesh = part ? d.meshes?.get(part)?.mesh : undefined;
      if (!mesh || !refs.length) return;
      const next = growFaces(mesh, refs, growAngle);
      setRefs(next);
      d.say(next.length === refs.length ? `Nothing more to take in within ${growAngle}°` : `${next.length.toLocaleString("en-GB")} faces picked`);
    },
    /** Delete face: the picked body is a mesh, whose faces are small, so Grow is offered. */
    isMesh: !!picked && !!(picked.imported?.mesh || picked.ops?.some((o) => o.op === "tessellate")),
    /** Close holes: the picked body is a mesh held as triangles, which is what a smooth fill works on. */
    canSmooth: !!picked?.imported?.skin,
    others,
    otherName: others[0] ? (d.parts.find((p) => p.id === others[0])?.name ?? null) : null,
    drop,
    /** Trim: every piece back, the surface and its cutting body still picked. */
    restore: () => setDrop([]),
    reach,
    setReach,
    how,
    setHow,
    rule,
    setRule,
    angle,
    setAngle,
    editing: !!editId,
    /** How many faces the picked body has now, for Merge faces to count from (#881). */
    faces: part ? Math.max(0, (d.meshes?.get(part)?.mesh.faceTris.length ?? 1) - 1) : 0,
    done,
    edit,
    clear,
    preview,
    help,
  };
}

export type SurfaceSession = ReturnType<typeof useSurface>;
