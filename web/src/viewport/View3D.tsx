import type { Material } from "three";
import {
  Suspense,
  forwardRef,
  lazy,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ViewCube, type MenuEntry } from "@bettercad/ui";
import { primitiveMesh, type BodyMesh, type KernelState } from "@bettercad/kernel";
import type { BuiltConstruct, Part } from "../state/document";
import type { Placement } from "../decal/place";
import type { EngineCanvas } from "./canvases";
import { DEFAULT_CAMERA, viewRotation, type CameraState, type Preset, type V3 } from "./camera";
import { Engine, canDraw3D, type BodyDrag, type PreviewBody, type RenderStyle, type Section, type Stats, type WorldPlaneName } from "./engine";
import { milestone } from "../perf";
import type { KernelPerf } from "./PerfOverlay";
import { quickKey, quickMeshes } from "./quickMeshes";

// The performance overlay (#42) is for developers: it loads only when it's turned on.
const PerfOverlay = lazy(() => import("./PerfOverlay").then((m) => ({ default: m.PerfOverlay })));
import type { Pick, SelectFilter } from "./ids";
import { rebuildNote } from "./rebuildNote";

export type ViewMode = "select" | "move" | "turn" | "section" | "none";

export interface View3DHandle {
  preset(p: Preset): void;
  fit(ids?: string[]): void;
  /** Go home: to `camera`, or the corner view fitted. */
  home(camera?: CameraState | null): void;
  camera(): CameraState;
  setCamera(c: CameraState, animate?: boolean): void;
  /** The engine, for tools that draw over the view or take the pointer (sketching). */
  engine(): Engine | null;
}

export interface View3DProps {
  parts: Part[];
  /** Meshes the kernel built, by part id, already in place. Parts without one draw the JS primitive. */
  meshes?: Map<string, { mesh: BodyMesh }>;
  /** The geometry engine's state, for the loading note. */
  engine?: KernelState;
  /** Steps done and to do while a long rebuild runs (#76). */
  rebuilding?: [number, number] | null;
  /** The last build's timings, for the performance overlay (#42). */
  kernelPerf?: KernelPerf | null;
  /** Whole parts picked (body filter), and faces, edges and vertices picked (the other filters). */
  picks: Pick[];
  /** The bodies that go with a body the gizmo moves: its rigid group, and the other picked parts. */
  matesOf?: (id: string) => string[];
  filter: SelectFilter;
  mode: ViewMode;
  style: RenderStyle;
  /** Whether the floor grid shows (the view menu); on when left out. */
  grid?: boolean;
  /** Colour cycling (Shift+N): each component, or body in none, drawn in its own colour. View only. */
  colourCycle?: boolean;
  ortho: boolean;
  /** The standard view the camera is in ("front", "top"…), or null once you turn away. Shown as data-view for tests. */
  view?: string | null;
  section: Section | null;
  stats: boolean;
  /** For screen readers: what is in the view. */
  description: string;
  onPick: (pick: Pick | null, mods: { shift: boolean; mod: boolean }) => void;
  onTransform: (id: string, position: V3, rotation: V3) => void;
  onTransforming?: (id: string, position: V3, rotation: V3) => void;
  onSection: (s: Section) => void;
  /** A left drag starting on a body, in Select (#173): a handler that poses its joint, or null to orbit. */
  onBodyDrag?: (pick: Pick, at: { x: number; y: number }) => BodyDrag | null;
  /** A click that takes a point on a body (the tool point, #176) instead of selecting: true when it was taken. */
  onPoint?: (hit: { body: string; point: V3 } | null) => boolean;
  onCamera?: (c: CameraState) => void;
  /** A long press with a finger, or a right click without a drag: what was under it and where to open a menu. */
  onMenu?: (pick: Pick | null, at: { x: number; y: number }, face?: Pick | null) => void;
  /** The printer's bed to draw (#100), or null for none. */
  bed?: { x: number; y: number; z: number; origin: "centre" | "corner"; label?: string } | null;
  /** Bodies off the bed, tinted warn. */
  warn?: Set<string>;
  /** While clash results show (#178): bodies that overlap, in red; bodies that only touch, tinted warn; the rest ghosted. */
  clash?: { overlap: Set<string>; touch: Set<string> } | null;
  /** Bodies outside the active component: drawn faint, still picked. */
  faded?: Set<string>;
  /** A print check's per-vertex tint by body (#101, #102). */
  check?: Map<string, Float32Array> | null;
  /** A material every body is drawn with in place of its own, for an analysis (zebra stripes, #901). */
  skin?: Material | null;
  /** Origin planes on show from the browser, and the one chosen there. */
  /** Origin planes on show and the one picked, and whether the origin point shows. */
  originPlanes?: { shown: WorldPlaneName[]; chosen: WorldPlaneName | null; point?: boolean };
  /** Whether to show the empty-model hint (off while sketching). */
  emptyHint?: boolean;
  /** The view cube's Go home button and its menu. */
  onHome?: () => void;
  /** Fit, from the button by the view cube. */
  onFit?: () => void;
  cubeMenu?: MenuEntry[];
  /** A step's result while its tool is open: drawn in place of the bodies it changes. */
  preview?: PreviewBody[] | null;
  /** Decals (#263): pictures on bodies' faces, drawn once the kernel has built the body. */
  decals?: ViewDecal[];
  /** Canvases (#248): pictures on planes to trace over, with the construction steps as built for their planes. */
  canvases?: { list: EngineCanvas[]; construct: BuiltConstruct[] };
  /** Labels drawn over the canvas (the sketch's sizes and marks). */
  children?: ReactNode;
}

/** A decal for the view: the face it sits on now (by number), where on it, and its picture as a data: URL. */
export interface ViewDecal {
  id: string;
  part: string;
  face: number;
  at: Placement;
  image: string;
}

/** Meshes by shape and size, so a part's triangles are made once. The kernel worker replaces this with #4. */
const meshCache = new Map<string, BodyMesh>();
function meshFor(p: Part): BodyMesh | null {
  // An STL or 3MF being imported shows its own triangles until the kernel has built it.
  if (p.imported) return quickMeshes.get(quickKey(p.imported.blob, p.imported.index)) ?? null;
  // A body from a sketch has no quick mesh: it shows once the kernel has built it.
  if (p.kind !== "box" && p.kind !== "cylinder" && p.kind !== "sphere") return null;
  const key = `${p.kind}:${p.size.x}:${p.size.y}:${p.size.z}`;
  let m = meshCache.get(key);
  if (!m) {
    m = primitiveMesh(p.kind, p.size);
    if (meshCache.size > 500) meshCache.clear();
    meshCache.set(key, m);
  }
  return m;
}

/** Space kept between the framed model and a floating bar, in CSS px. */
const FLOAT_GAP = 8;

/** The resolved theme on <html>, followed as it changes. */
function useDocumentTheme(): string {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "light");
  useEffect(() => {
    const el = document.documentElement;
    const obs = new MutationObserver(() => setTheme(el.dataset.theme ?? "light"));
    obs.observe(el, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return theme;
}

/** The 3D view: the WebGL canvas, the view cube that turns with it, and (in dev) the frame-time overlay. */
export const View3D = forwardRef<View3DHandle, View3DProps>(function View3D(props, ref) {
  const { parts, meshes, engine: kernelState, picks, filter, mode, style, ortho, view, section, stats, description } = props;
  const host = useRef<HTMLDivElement>(null);
  const safe = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);
  const [supported] = useState(canDraw3D);
  const [rotation, setRotation] = useState(() => viewRotation(DEFAULT_CAMERA));
  const [frame, setFrame] = useState<Stats | null>(null);
  const theme = useDocumentTheme();
  const events = useRef(props);
  events.current = props;

  useImperativeHandle(
    ref,
    () => ({
      preset: (p) => engine.current?.preset(p),
      fit: (ids) => engine.current?.fit(ids),
      home: (c) => engine.current?.home(c),
      camera: () => engine.current?.goal ?? DEFAULT_CAMERA,
      setCamera: (c, animate = true) => engine.current?.setCamera(c, animate),
      engine: () => engine.current,
    }),
    [],
  );

  // One engine for the life of the view.
  useLayoutEffect(() => {
    if (!supported || !canvas.current) return;
    let lastRot = "";
    const e = new Engine(canvas.current, {
      camera: (c) => {
        const r = viewRotation(c);
        const key = r.map((v) => v.toFixed(4)).join();
        if (key !== lastRot) {
          lastRot = key;
          setRotation(r);
        }
        // The camera's real projection, for tests: it must always match the view cube's menu.
        host.current?.setAttribute("data-projection", c.ortho ? "orthographic" : "perspective");
        events.current.onCamera?.(c);
      },
      click: (pick, mods, at) => {
        const p = events.current;
        if (p.mode === "section") {
          const hit = engine.current?.surfaceAt(at.x, at.y);
          if (hit) p.onSection({ origin: hit.point, normal: hit.normal, offset: 0 });
          return;
        }
        if (p.onPoint && p.onPoint(engine.current?.surfaceAt(at.x, at.y) ?? null)) return;
        p.onPick(pick, mods);
      },
      menu: (pick, at, face) => {
        const p = events.current;
        if (p.mode !== "section") p.onMenu?.(pick, at, face);
      },
      transform: (id, pos, rot) => events.current.onTransform(id, pos, rot),
      transforming: (id, pos, rot) => events.current.onTransforming?.(id, pos, rot),
      section: (offset) => {
        const s = events.current.section;
        if (s) events.current.onSection({ ...s, offset });
      },
      bodyDrag: (pick, at) => (events.current.mode === "select" ? (events.current.onBodyDrag?.(pick, at) ?? null) : null),
      stats: (s) => setFrame(s),
    });
    engine.current = e;
    // Fit frames the model in the part of the view the floating panels leave clear: the probe's box (the
    // --bc-view-* insets), less the bars that float along the top and the bottom (marked data-floats).
    e.setSafeArea(() => {
      const h = host.current;
      const s = safe.current;
      if (!h || !s) return null;
      const hr = h.getBoundingClientRect();
      const sr = s.getBoundingClientRect();
      let top = sr.top;
      let bottom = sr.bottom;
      const mid = hr.top + hr.height / 2;
      for (const el of h.parentElement?.querySelectorAll<HTMLElement>(":scope > [data-floats] > *") ?? []) {
        const r = el.getBoundingClientRect();
        if (!r.height) continue;
        if (r.top + r.height / 2 < mid) top = Math.max(top, r.bottom + FLOAT_GAP);
        else bottom = Math.min(bottom, r.top - FLOAT_GAP);
      }
      return { left: sr.left - hr.left, top: top - hr.top, width: sr.width, height: bottom - top };
    });
    milestone("shell");
    // Test builds can ask where a world point lands on screen (the gizmo's handles, a face).
    if (import.meta.env.DEV || import.meta.env.VITE_GALLERY) (window as unknown as { __bcView?: Engine }).__bcView = e;
    const ro = new ResizeObserver(() => {
      const r = host.current!.getBoundingClientRect();
      e.setSize(r.width, r.height);
    });
    ro.observe(host.current!);
    const r = host.current!.getBoundingClientRect();
    e.setSize(r.width, r.height);
    return () => {
      ro.disconnect();
      e.dispose();
      engine.current = null;
    };
  }, [supported]);

  const bodies = useMemo(
    () =>
      parts
        .filter((p) => !p.hidden)
        .flatMap((p) => {
          const built = meshes?.get(p.id);
          const mesh = built?.mesh ?? meshFor(p);
          if (!mesh) return [];
          return {
            id: p.id,
            mesh,
            world: !!built,
            position: p.position,
            rotation: p.rotation,
            ghost: p.ghost || (props.clash ? !props.clash.overlap.has(p.id) && !props.clash.touch.has(p.id) : undefined),
            reference: p.reference && !p.pcb,
            highlight: p.highlight,
            colour: p.colour && /^#[0-9a-f]{6}$/i.test(p.colour) ? p.colour : undefined,
            warn: props.warn?.has(p.id) || (props.clash?.touch.has(p.id) && !props.clash.overlap.has(p.id)),
            clash: props.clash?.overlap.has(p.id),
            faded: props.faded?.has(p.id),
            cycle: p.link ?? p.id,
          };
        }),
    [parts, meshes, props.warn, props.clash, props.faded],
  );

  // Frame the model when the first part arrives (a new model, an opened file). A lone first part is framed loosely,
  // with room round it for the next one; Fit frames tightly.
  // A plain box or cylinder draws before the kernel has built anything, so a model that also has other shapes is framed
  // again once they are all here, unless the view was moved meanwhile.
  const hadBodies = useRef(false);
  const early = useRef<CameraState | null>(null);
  const expected = useMemo(() => parts.filter((p) => !p.hidden).length, [parts]);
  useEffect(() => {
    const e = engine.current;
    e?.setBodies(bodies);
    if (e && bodies.length && !hadBodies.current) {
      e.fit(undefined, expected === 1);
      early.current = bodies.length < expected ? e.goal : null;
    } else if (e && early.current && bodies.length >= expected) {
      if (e.goal === early.current) e.fit();
      early.current = null;
    }
    hadBodies.current = bodies.length > 0;
  }, [bodies, expected]);
  useEffect(() => engine.current?.setSelection(picks), [picks]);
  useEffect(() => engine.current?.setFilter(mode === "section" ? "face" : filter), [filter, mode]);
  useEffect(() => engine.current?.setHoverEnabled(mode === "select" || mode === "section" || mode === "move" || mode === "turn"), [mode]);
  useEffect(() => engine.current?.setTheme(theme === "holoroom"), [theme]);
  useEffect(() => engine.current?.setStyle(style), [style]);
  const grid = props.grid ?? true;
  useEffect(() => engine.current?.setGridShown(grid), [grid]);
  const colourCycle = !!props.colourCycle;
  useEffect(() => engine.current?.setColourCycle(colourCycle), [colourCycle]);
  const check = props.check ?? null;
  useEffect(() => engine.current?.setCheck(check), [check, bodies]);
  const skin = props.skin ?? null;
  useEffect(() => engine.current?.setSkin(skin), [skin, bodies]);
  const preview = props.preview ?? null;
  useEffect(() => engine.current?.setPreview(preview), [preview, bodies]);
  const decals = props.decals;
  useEffect(() => {
    const shown = new Set(bodies.map((b) => b.id));
    // Only on the kernel's own mesh: its faces are the ones the decal's face is numbered on.
    const list = (decals ?? []).flatMap((d) => {
      const mesh = shown.has(d.part) ? meshes?.get(d.part)?.mesh : undefined;
      return mesh ? [{ id: d.id, body: d.part, mesh, face: d.face, at: d.at, image: d.image }] : [];
    });
    engine.current?.setDecals(list);
  }, [decals, bodies, meshes]);
  const canvases = props.canvases;
  useEffect(() => engine.current?.setCanvases(canvases?.list ?? [], canvases?.construct), [canvases]);
  const bed = props.bed;
  const bedKey = bed ? `${bed.x},${bed.y},${bed.z},${bed.origin},${bed.label ?? ""}` : "";
  useEffect(() => {
    engine.current?.setBed(bed ?? null);
    // Only a different bed redraws it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bedKey]);
  const origin = props.originPlanes;
  const originKey = origin ? `${origin.shown.join(",")}|${origin.chosen ?? ""}|${origin.point ? 1 : 0}` : "";
  useEffect(() => {
    engine.current?.setOriginPlanes(origin?.shown ?? [], origin?.chosen ?? null, origin?.point ?? false);
    // Redrawn when the planes change, and with the bodies, so they keep to the model's size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originKey, bodies]);
  useEffect(() => engine.current?.setOrtho(ortho), [ortho]);
  useEffect(() => engine.current?.setSection(section, mode === "section"), [section, mode]);
  useEffect(() => engine.current?.showStats(stats), [stats]);
  useEffect(() => {
    if (!stats) setFrame(null);
  }, [stats]);
  // The gizmo sits on the parts picked while Move or Turn is armed: several move and turn as one.
  const gizmoPart = (mode === "move" || mode === "turn") && picks.length > 0 && picks.every((p) => p.kind === "body") ? picks[0]!.body : null;
  const mates = (gizmoPart && props.matesOf?.(gizmoPart).join(" ")) || "";
  useEffect(
    () => engine.current?.setGizmo(gizmoPart, mode === "turn" ? "rotate" : "translate", mates ? mates.split(" ") : []),
    [gizmoPart, mode, bodies, mates],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    if (engine.current?.key(e.nativeEvent)) e.preventDefault();
  };

  return (
    <div
      id="bc-view"
      ref={host}
      className="bc-frame bc-viewport"
      tabIndex={0}
      role="application"
      aria-label={`3D view. ${description}`}
      aria-roledescription="3D view"
      aria-describedby="bc-view-keys"
      data-view={view ?? "free"}
      data-grid={grid ? "on" : "off"}
      data-colour-cycle={colourCycle ? "on" : "off"}
      data-style={style}
      data-pick={filter}
      onKeyDown={onKeyDown}
    >
      <div ref={safe} className="bc-view-safe" aria-hidden="true" />
      <span id="bc-view-keys" className="bc-sr-only">
        Arrow keys turn the view, Shift and the arrow keys move it, plus and minus zoom.
      </span>
      {supported ? (
        <canvas ref={canvas} className="bc-canvas bc-view-canvas" data-testid="view-canvas" />
      ) : (
        <div className="bc-empty-view">
          <strong>Your browser cannot draw 3D here</strong>
          <span>Turn on hardware acceleration in your browser settings, or try another browser.</span>
        </div>
      )}
      {props.children}
      <ViewCube
        rotation={rotation}
        onPick={(d) => engine.current?.lookFrom(d)}
        onOrbit={(dx, dy) => engine.current?.orbitBy(dx, dy)}
        onRoll={(dir) => engine.current?.roll(dir)}
        onHome={props.onHome}
        onFit={props.onFit}
        menu={props.cubeMenu}
      />
      {supported && parts.length === 0 && props.emptyHint !== false && (
        <div className="bc-view-hint" aria-hidden="true">
          Add a shape from the Library to start.
        </div>
      )}
      {kernelState?.status === "loading" && parts.length > 0 ? (
        <div className="bc-view-engine" role="status">
          Loading the geometry engine ({Math.round(kernelState.fraction * 100)}%)
        </div>
      ) : (
        props.rebuilding && (
          <div className="bc-view-engine" role="status">
            {rebuildNote(props.rebuilding)}
          </div>
        )
      )}
      {frame && (
        <Suspense fallback={null}>
          <PerfOverlay frame={frame} kernel={props.kernelPerf} />
        </Suspense>
      )}
    </div>
  );
});
