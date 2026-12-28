import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { ESC, useEscape } from "@bettercad/ui";
import { toSketch, toWorld, type Frame, type Vec2 } from "@bettercad/sketch";
import { addCoil, COIL_DEFAULTS, newId, updateCoil, type CoilFeature, type CoilParams, type ModelDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";
import type { Engine } from "../viewport/engine";

/**
 * The Coil tool (#1073): click a flat face or the ground where the coil's centre goes; the step is on the timeline from
 * that click, so the coil shows as its sizes change. Another click moves it.
 */
export interface CoilDeps {
  store: {
    get(): ModelDoc;
    edit(fn: (d: ModelDoc) => ModelDoc, label: string, coalesceKey?: string): void;
    seal(): void;
    discard(key: string): void;
  };
  record: (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string, coalesceKey?: string) => void;
  doc: ModelDoc;
  parts: Part[];
  view: RefObject<View3DHandle>;
  active: boolean;
  onClose: () => void;
  say: (text: string, error?: boolean) => void;
}

const KEY = (id: string) => `coil:${id}`;
/** The centre lands on a 0.5 mm grid on the face or the ground. */
const SNAP = 0.5;
const snap = (p: Vec2): Vec2 => [Math.round(p[0] / SNAP) * SNAP + 0, Math.round(p[1] / SNAP) * SNAP + 0];
const GROUND: Frame = { origin: [0, 0, 0], x: [1, 0, 0], normal: [0, 0, 1] };

/** Sizes carried from one coil to the next. */
type Settings = Omit<CoilParams, "frame" | "operation" | "target" | "targets">;

export function useCoil(d: CoilDeps) {
  const deps = useRef(d);
  deps.current = d;
  const { store } = d;
  const [session, setSession] = useState<{ id: string; isNew: boolean } | null>(null);
  const [last, setLast] = useState<Settings>(() => {
    const { operation: _op, ...rest } = COIL_DEFAULTS;
    void _op;
    return rest;
  });
  const feature = (d.doc.features.find((f) => f.id === session?.id && f.type === "coil") as CoilFeature | undefined) ?? null;
  const live = useRef({ session, feature, last });
  live.current = { session, feature, last };
  const engineOf = useCallback((): Engine | null => d.view.current?.engine() ?? null, [d.view]);

  useEffect(() => {
    if (session && !feature) setSession(null);
  }, [session, feature]);

  useEffect(() => {
    if (!d.active && live.current.session) {
      store.seal();
      setSession(null);
    }
  }, [d.active, store]);

  const change = useCallback(
    (c: Partial<CoilParams>) => {
      const s = live.current.session;
      if (!s) return;
      const kept: Partial<Settings> = {};
      for (const k of ["diameter", "turns", "height", "section", "size", "hand"] as const) if (k in c) Object.assign(kept, { [k]: c[k] });
      if (Object.keys(kept).length) setLast((l) => ({ ...l, ...kept }));
      store.edit((doc) => updateCoil(doc, s.id, c), s.isNew ? "Coil" : "Edit coil", KEY(s.id));
    },
    [store],
  );

  useEffect(() => {
    const eng = engineOf();
    if (!d.active || !eng) return;
    /** Where a click puts the coil: on a flat face, standing out of it, or on the ground. */
    const placeAt = (x: number, y: number): { frame: Frame; body?: string } | string | null => {
      const hit = eng.pick(x, y, "face");
      if (hit) {
        const info = eng.faceInfo(hit.body, hit.index);
        if (!info?.flat) return "A coil goes on a flat face or the ground";
        const len = Math.hypot(...info.edge) || 1;
        const face: Frame = { origin: info.centroid, x: info.edge.map((v) => v / len) as Frame["x"], normal: info.normal };
        const w = eng.rayPlane(x, y, face.origin, face.normal);
        const at = snap(w ? toSketch(face, w) : [0, 0]);
        return { frame: { ...face, origin: toWorld(face, at) }, body: hit.body };
      }
      const w = eng.rayPlane(x, y, GROUND.origin, GROUND.normal);
      if (!w) return null;
      return { frame: { ...GROUND, origin: toWorld(GROUND, snap(toSketch(GROUND, w))) } };
    };
    eng.setInput({
      move: (p, _m, pressed) => {
        if (pressed) return;
        eng.showHover(eng.pick(p.x, p.y, "face"));
      },
      down: (p) => {
        const at = placeAt(p.x, p.y);
        if (!at) return false;
        if (typeof at === "string") {
          deps.current.say(at, true);
          return true;
        }
        const f = live.current.feature;
        if (f) {
          // Another click moves it; on another body, a join or cut follows the body clicked.
          const keep = f.operation === "new" || !at.body ? {} : { targets: [at.body] };
          change({ frame: at.frame, ...keep });
          return true;
        }
        const id = newId("f");
        const params: CoilParams = { frame: at.frame, ...live.current.last, operation: "new", ...(at.body ? { targets: [at.body] } : {}) };
        deps.current.record((doc, at) => addCoil(doc, params, id, newId(), at), "Coil", KEY(id));
        setSession({ id, isNew: true });
        eng.showHover(null);
        return true;
      },
      leave: () => eng.showHover(null),
    });
    return () => {
      eng.setInput(null);
      eng.showHover(null);
    };
  }, [d.active, engineOf, change]);

  const done = useCallback(() => {
    const s = live.current.session;
    const f = s && (store.get().features.find((x) => x.id === s.id) as CoilFeature | undefined);
    if (s && f) {
      store.seal();
      const verb = f.operation === "new" ? "Made" : f.operation === "join" ? "Joined" : "Cut";
      deps.current.say(`${s.isNew ? verb : "Changed"} a coil of ${f.turns} ${f.turns === 1 ? "turn" : "turns"}, ${f.diameter} mm across`);
    }
    setSession(null);
    deps.current.onClose();
  }, [store]);

  const cancel = useCallback(() => {
    const s = live.current.session;
    if (s) store.discard(KEY(s.id));
    setSession(null);
    deps.current.onClose();
  }, [store]);

  /** Opens an existing step to change it (the timeline's Edit coil). */
  const edit = useCallback(
    (id: string) => {
      store.seal();
      setSession({ id, isNew: false });
    },
    [store],
  );

  useEscape(!!session, cancel, ESC.tool + 1);

  const help = !d.active
    ? null
    : session
      ? "Set its sizes, or click somewhere else to move it. Enter keeps it, Esc takes it back."
      : "Click a flat face or the ground where the coil's centre goes.";

  return { session, feature, change, done, cancel, edit, help };
}

export type CoilSession = ReturnType<typeof useCoil>;
