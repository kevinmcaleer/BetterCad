import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  addFinish,
  addSurface,
  newId,
  updateFinish,
  updateSurface,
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
 * The Surface tab's first tools (#842). Offset surface (#873, #876): click faces of one body, set how far off them,
 * and they become a surface body of their own. Thicken (#874): click a surface, set the wall and the side, and it
 * becomes a solid. Nothing goes on the timeline until Enter; until then `preview` asks the kernel for the result.
 */
export type SurfaceToolId = "offsetSurface" | "thicken";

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

const faces = (n: number) => (n === 1 ? "1 face" : `${n} faces`);

export function useSurface(d: SurfaceDeps) {
  const deps = useRef(d);
  deps.current = d;
  const [part, setPart] = useState<string | null>(null);
  const [refs, setRefs] = useState<number[]>([]);
  const [distance, setDistance] = useState(0);
  const [thickness, setThickness] = useState(2);
  const [side, setSide] = useState<ThickenSide>("out");
  /** A step opened from the timeline: its sizes change, its picks stay. */
  const [editId, setEditId] = useState<string | null>(null);
  const live = useRef({ part, refs, distance, thickness, side, editId });
  live.current = { part, refs, distance, thickness, side, editId };
  const offsetting = d.tool === "offsetSurface";
  const engineOf = useCallback((): Engine | null => d.view.current?.engine() ?? null, [d.view]);

  // Swapping between the two tools starts again.
  useEffect(() => {
    setPart(null);
    setRefs([]);
    setEditId(null);
  }, [d.tool]);

  // The body goes away (undo, delete): start again.
  useEffect(() => {
    if (part && !d.parts.some((p) => p.id === part)) {
      setPart(null);
      setRefs([]);
    }
  }, [part, d.parts]);

  useEffect(() => {
    const eng = engineOf();
    if (!eng || editId) return;
    const kind = offsetting ? "face" : "body";
    const isSurface = (id: string) => !!deps.current.meshes?.get(id)?.mesh.open;
    const nameOf = (id: string) => deps.current.parts.find((x) => x.id === id)?.name ?? "that body";
    eng.setInput({
      move: (p, _m, pressed) => {
        if (pressed) return;
        const hit = eng.pick(p.x, p.y, kind);
        const L = live.current;
        eng.showHover(hit && (offsetting ? !L.part || hit.body === L.part : isSurface(hit.body)) ? hit : null);
      },
      down: (p) => {
        const hit = eng.pick(p.x, p.y, kind);
        if (!hit) return false;
        const L = live.current;
        if (!offsetting) {
          if (!isSurface(hit.body)) deps.current.say(`${nameOf(hit.body)} is solid already. Click a surface to thicken`, true);
          else setPart(hit.body);
          return true;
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
  }, [offsetting, editId, engineOf]);

  const picks = useMemo<Pick[]>(
    () =>
      !part || editId
        ? []
        : offsetting
          ? refs.map((index) => ({ body: part, kind: "face" as const, index }))
          : [{ body: part, kind: "body" as const, index: 0 }],
    [part, refs, offsetting, editId],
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
    setEditId(null);
    D.onClose();
  }, []);

  /** Opens a step from the timeline to change its sizes. */
  const edit = useCallback((f: SurfaceFeature | FinishFeature) => {
    setEditId(f.id);
    setPart(f.part);
    setRefs(f.refs);
    if (f.type === "surface") setDistance(f.distance);
    else {
      setThickness(f.size);
      setSide(f.side ?? "out");
    }
  }, []);

  const clear = useCallback(() => {
    setPart(null);
    setRefs([]);
    engineOf()?.showHover(null);
  }, [engineOf]);

  /** The step as it would be with these picks and sizes, for the kernel to build and the view to show. */
  const preview = useMemo<PreviewRequest | null>(() => {
    if (!part) return null;
    const i = editId ? d.doc.features.findIndex((f) => f.id === editId) : -1;
    if (editId && i < 0) return null;
    if (offsetting) {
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
  }, [d.doc, d.at, part, refs, distance, thickness, side, editId, offsetting]);

  const partName = part ? (d.parts.find((p) => p.id === part)?.name ?? null) : null;
  const help = editId
    ? "Change the size. Enter keeps it, Esc leaves it as it was."
    : offsetting
      ? part
        ? `Click more faces of ${partName}, or a picked one to drop it. Enter makes the surface.`
        : "Click the faces to copy as a surface."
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
    editing: !!editId,
    done,
    edit,
    clear,
    preview,
    help,
  };
}

export type SurfaceSession = ReturnType<typeof useSurface>;
