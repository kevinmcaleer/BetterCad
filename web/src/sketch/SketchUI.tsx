import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type MutableRefObject,
} from "react";
import {
  ArmedBar,
  Button,
  ContextMenu,
  MenuButton,
  RibbonButton,
  RibbonGroup,
  cx,
  NumberField,
  evaluate,
  isExpression,
  ToolButton,
  Toolbar,
  useNameComplete,
  type IconName,
  type MenuEntry,
  type Scope,
} from "@bettercad/ui";
import { pinnedTools, setPinnedTools } from "../editor/ribbonPrefs";
import {
  CONSTRAINT_LABEL,
  SketchIndex,
  add,
  constraintRefs,
  edgesPossible,
  formatDimension,
  norm,
  perp,
  scale,
  sub,
  toSketch,
  toWorld,
  type Constraint,
  type Dimension,
  type Id,
  type Sketch,
  type Vec2,
} from "@bettercad/sketch";
import { ORIGIN, SNAP_LABEL } from "./snap";
import { loupeBox, loupeHint } from "./loupe";
import { anchorOf, dimensionArt, offsetTo } from "./dimensions";
import {
  CONSTRAINT_TOOLS,
  SKETCH_TOOLS,
  constraintToolById,
  isDrawTool,
  isPointPick,
  levelOrUpright,
  levelOrUprightPoints,
  toolById,
  type SketchToolId,
} from "./tools";
import type { SketchSession } from "./useSketch";
import { SketchPatternPanel } from "./SketchPatternPanel";
import { findGaps, gapLabel, type Gap } from "@bettercad/sketch/gaps";

/** Sketch tools whose line icon is also a model tool's: their colour icon is drawn flat. */
const SKETCH_COLOUR: Partial<Record<SketchToolId, string>> = {
  fillet: "sk-fillet",
  mirror: "sk-mirror",
  pattern: "sk-pattern",
  extend: "sk-extend",
  break: "sk-break",
  scale: "sk-scale",
};

/** One button on the Sketch tab: a tool, a constraint or AutoConstrain. */
interface SketchItem {
  id: string;
  label: string;
  icon: IconName;
  colour: string | boolean;
  short?: string;
  keys?: string;
  pressed?: boolean;
  run: () => void;
}

/** The Sketch tab's groups as they start: every tool in each drop-down, and the ones shown big until you pin others. */
const SKETCH_GROUPS: { id: string; label: string; all: string[]; pins: string[] }[] = [
  {
    id: "draw",
    label: "Draw",
    all: ["select", "line", "rectangle", "circle", "arc", "slot", "ellipse", "spline", "polygon", "point", "text"],
    pins: ["line", "rectangle", "circle", "arc", "slot", "spline", "text"],
  },
  {
    id: "change",
    label: "Change",
    all: ["fillet", "trim", "extend", "break", "scale", "offset", "mirror", "pattern", "project"],
    pins: ["trim", "offset", "mirror", "pattern", "project"],
  },
  {
    id: "constrain",
    label: "Constrain",
    all: ["dimension", "auto", ...CONSTRAINT_TOOLS.map((c) => c.id)],
    pins: ["dimension", "coincident", "horizontalVertical", "parallel", "tangent", "equal", "fix"],
  },
];

/**
 * The ribbon's Sketch tab (desktop): draw, change, constrain, then Finish sketch. Each group's drop-down lists all its
 * tools, and pins any of them big on the ribbon, kept with the model tabs' pins.
 */
export function SketchRibbon({ s }: { s: SketchSession }) {
  const [pins, setPins] = useState(pinnedTools);
  const tool = toolById(s.stool);
  const on = (id: SketchToolId) => (s.stool === id || tool.modeOf === id) && !s.ctool;
  const pick = (id: SketchToolId) => s.pickTool(tool.modeOf === id ? s.stool : id);
  const itemOf = (id: string): SketchItem | undefined => {
    if (id === "auto") return { id, label: "AutoConstrain", icon: "constraint", colour: "sk-auto", run: s.autoConstrain };
    const c = CONSTRAINT_TOOLS.find((x) => x.id === id);
    if (c)
      return {
        id,
        label: c.label,
        icon: "constraint",
        colour: `sk-${c.id}`,
        short: c.id === "horizontalVertical" ? c.tag : undefined,
        pressed: s.ctool === c.id,
        run: () => s.constrain(c.id),
      };
    const t = SKETCH_TOOLS.find((x) => x.id === id);
    return (
      t && {
        id,
        label: t.label,
        icon: t.icon,
        colour: SKETCH_COLOUR[t.id] ?? true,
        keys: t.key.toUpperCase(),
        pressed: on(t.id),
        run: () => pick(t.id),
      }
    );
  };
  const togglePin = (key: string, now: string[], id: string) => {
    const next = { ...pins, [key]: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] };
    setPins(next);
    setPinnedTools(next);
  };
  return (
    <>
      {SKETCH_GROUPS.map((g) => {
        const key = `sketch.${g.id}`;
        const shown = pins[key] ?? g.pins;
        const items = g.all.map(itemOf).filter((it): it is SketchItem => !!it);
        return (
          <RibbonGroup
            key={g.id}
            label={g.label}
            entries={items.map<MenuEntry>((it) => ({
              id: it.id,
              label: it.label,
              icon: it.icon,
              colour: it.colour,
              keys: it.keys,
              pin: { on: shown.includes(it.id), onToggle: () => togglePin(key, shown, it.id) },
              onSelect: it.run,
            }))}
          >
            {/* In the drop-down's order, so a pin lands beside its neighbours. */}
            {items
              .filter((it) => shown.includes(it.id))
              .map((it) => (
                <RibbonButton
                  key={it.id}
                  icon={it.icon}
                  colour={it.colour}
                  label={it.label}
                  short={it.short}
                  shortcut={it.keys}
                  pressed={it.pressed}
                  onPress={it.run}
                />
              ))}
          </RibbonGroup>
        );
      })}
      <RibbonGroup label="Finish" entries={[]}>
        <RibbonButton icon="finish" colour={false} done label="Finish sketch" shortcut="Enter" onPress={() => s.finish()} />
      </RibbonGroup>
    </>
  );
}

/**
 * The sketch tool bar and the armed tool's strip, in place of the model bars while a sketch is open. With the ribbon
 * the tools are on its Sketch tab, so only the strip shows.
 */
export function SketchBars({ s, ribbon }: { s: SketchSession; ribbon?: boolean }) {
  const tool = toolById(s.stool);
  const drawing = isDrawTool(s.stool);
  const onFieldKey = (e: ReactKeyboardEvent) => {
    if (e.key !== "Enter") return;
    // The shape is made with what the field holds now, which its own commit has not rendered yet.
    const el = e.target as HTMLInputElement;
    const i = Number(el.closest("[data-field]")?.getAttribute("data-field"));
    let v: number | undefined;
    try {
      v = el.value.trim() ? evaluate(el.value, s.scope) : undefined;
    } catch {
      return;
    }
    const typed = Number.isInteger(i) && v !== undefined && v > 0 ? Object.assign([...s.typed], { [i]: v }) : undefined;
    // Now, not after a timeout: an Esc pressed straight after would clear the shape first.
    s.commitTyped(typed);
  };
  return (
    <>
      {!ribbon && (
        <Toolbar label="Sketch tools">
          {SKETCH_TOOLS.filter((t) => !t.modeOf).map((t) => (
            <ToolButton
              key={t.id}
              icon={t.icon}
              colour={SKETCH_COLOUR[t.id] ?? true}
              label={t.label}
              shortcut={t.key.toUpperCase()}
              pressed={(s.stool === t.id || tool.modeOf === t.id) && !s.ctool}
              showLabel
              // A tool in one of its modes puts down the same as the tool itself.
              onPress={() => s.pickTool(tool.modeOf === t.id ? s.stool : t.id)}
            />
          ))}
          <Toolbar.Separator />
          <MenuButton
            label="Constraints"
            entries={[
              { id: "auto", label: "AutoConstrain", onSelect: s.autoConstrain },
              ...CONSTRAINT_TOOLS.map((c) => ({ id: c.id, label: c.label, onSelect: () => s.constrain(c.id) })),
            ]}
            trigger={(p) => (
              <Button {...p} icon="constraint" label="Constrain" on={!!s.ctool} title="Pick a constraint, then click the geometry. Esc puts it down." />
            )}
          />
          <Toolbar.Separator />
          <Button kind="done" icon="finish" label="Finish sketch" title="Finish the sketch" shortcut="Enter" onClick={() => s.finish()} />
        </Toolbar>
      )}
      {s.stool === "pattern" && !s.ctool ? (
        <SketchPatternPanel s={s} />
      ) : (
        <ArmedBar title={s.ctool ? constraintToolById(s.ctool).label : tool.label} icon={s.ctool ? "constraint" : tool.icon}>
          {drawing && tool.fields.length > 0 && (
            <span className="bc-sk-fields" onKeyDown={onFieldKey}>
              {tool.fields.map((f, i) => (
                <span key={`${s.stool}-${f}`} data-field={i}>
                  <NumberField
                    key={`${s.stool}-${f}`}
                    id={`bc-sk-field-${i}`}
                    label={f}
                    value={s.typed[i] ?? (s.clicks.length ? round(s.previewValues[i]) : null)}
                    min={0.001}
                    scope={s.scope}
                    onCommit={(v) => s.setTyped((t) => Object.assign([...t], { [i]: v }))}
                  />
                </span>
              ))}
            </span>
          )}
          {s.stool === "fillet" && <NumberField label="Radius" value={s.filletR} min={0.01} scope={s.scope} onCommit={(v) => s.setFilletR(v)} />}
          {s.stool === "offset" && (
            <>
              <NumberField label="Distance" value={s.offsetD} min={0.01} scope={s.scope} onCommit={(v) => s.setOffsetD(v)} />
              <Button label="Both sides" title="Copy to both sides at once" on={s.offsetBoth} onClick={() => s.setOffsetBoth((b) => !b)} />
            </>
          )}
          {(s.stool === "mirror" || s.stool === "scale") && (
            <span className="bc-sk-modes" role="group" aria-label={`${tool.label} picks`}>
              <Button
                label={s.sel.length ? `Shapes (${s.sel.length})` : "Shapes"}
                title="Click the shapes"
                on={s.mirrorStage === "shapes"}
                onClick={() => s.setMirrorStage("shapes")}
              />
              <Button
                label={s.stool === "scale" ? "Base point" : "Mirror line"}
                title={s.stool === "scale" ? "Click the point to scale the shapes about" : "Click a line or an axis to mirror the shapes across"}
                on={s.mirrorStage === "line"}
                disabled={!s.sel.length}
                onClick={() => s.setMirrorStage("line")}
              />
              {s.stool === "scale" && <NumberField label="Scale" unit="none" value={s.scaleK} min={0.001} scope={s.scope} onCommit={(v) => s.setScaleK(v)} />}
            </span>
          )}
          {s.stool === "project" && (
            <>
              <span className="bc-sk-modes" role="group" aria-label="Bring in">
                <Button
                  label="Edges"
                  title="Click a face to bring its edges into the sketch"
                  on={!s.projectSection}
                  onClick={() => s.setProjectSection(false)}
                />
                <Button
                  label="Section"
                  title="Click a body to bring in the outline where the sketch plane cuts it. Works on imported meshes"
                  on={s.projectSection}
                  onClick={() => s.setProjectSection(true)}
                />
              </span>
              {s.projectSection && (
                <Button
                  label="Trace"
                  title="Bring the outline in as lines and arcs of your own to dimension and change, not held to the body"
                  on={s.projectTrace}
                  onClick={() => s.setProjectTrace(!s.projectTrace)}
                />
              )}
              {!(s.projectSection && s.projectTrace) && (
                <Button
                  label="As construction"
                  title="Projected edges guide the sketch without making shapes"
                  on={s.projectGuide}
                  onClick={() => s.setProjectGuide(!s.projectGuide)}
                />
              )}
            </>
          )}
          {!s.ctool && (tool.modes ?? []).length > 1 && (
            <span className="bc-sk-modes" role="group" aria-label={`${tool.label} kind`}>
              {tool.modes!.map((m) => (
                <Button key={m.id} label={m.mode ?? m.label} on={s.stool === m.id} onClick={() => s.stool !== m.id && s.pickTool(m.id)} />
              ))}
            </span>
          )}
          {s.stool === "polygon" && (
            <NumberField label="Sides" unit="none" value={s.sides} min={3} max={12} step={1} precision={0} onCommit={(v) => s.setSides(Math.round(v))} />
          )}
          <span className="bc-armed-note">{s.status}</span>
        </ArmedBar>
      )}
    </>
  );
}

/** The plane picker's strip while the Sketch tool waits for a plane or face. */
export function SketchPickBar({ onCancel }: { onCancel: () => void }) {
  return (
    <ArmedBar title="Sketch" icon="sketch">
      <span className="bc-armed-note">Click a face or a plane to sketch on it.</span>
      <Button kind="cancel" label="Cancel" title="Put the tool down" shortcut="Esc" onClick={onCancel} />
    </ArmedBar>
  );
}

export const DIM_LABEL: Record<Dimension["kind"], string> = {
  length: "Length",
  distance: "Distance",
  distanceX: "Across",
  distanceY: "Up",
  radius: "Radius",
  diameter: "Diameter",
  angle: "Angle",
  pattern: "Pattern",
};

const round = (v: number | undefined) => (v === undefined ? null : Math.round(v * 100) / 100);

const GLYPH: Partial<Record<Constraint["type"], string>> = {
  horizontal: "H",
  vertical: "V",
  parallel: "∥",
  perpendicular: "⊥",
  collinear: "⋯",
  tangent: "T",
  equal: "=",
  concentric: "◎",
  midpoint: "M",
  fix: "F",
  symmetric: "S",
  curvature: "κ",
};

/** An arrowhead 9 px long and 6 px wide, its tip at `tip`, pointing away from `back` (a pixel behind it). */
function arrowHead(tip: { x: number; y: number }, back: { x: number; y: number }): string {
  let dx = tip.x - back.x;
  let dy = tip.y - back.y;
  const l = Math.hypot(dx, dy) || 1;
  dx /= l;
  dy /= l;
  const bx = tip.x - dx * 9;
  const by = tip.y - dy * 9;
  return `${tip.x},${tip.y} ${bx - dy * 3},${by + dx * 3} ${bx + dy * 3},${by - dx * 3}`;
}

/**
 * Typing a size into a dimension's pill: a number, a sum ("width * 2", "(depth + 3) / 2") or a parameter, offered by
 * name as it is typed. Enter or leaving the field sets it; Esc closes the names first, then (through the Esc stack)
 * cancels.
 */
export function DimInput({
  x,
  y,
  label,
  value,
  scope,
  onDone,
  edges,
  insert,
}: {
  x: number;
  y: number;
  label: string;
  value: string;
  scope?: Scope;
  onDone: (text: string | null) => void;
  /** Filled in with a way to put a name at the caret: clicking another size while typing links to it, as in Fusion. */
  insert?: MutableRefObject<((name: string) => void) | null>;
  /** A distance to a circle: whether it runs to the edge, and how to switch it (the box opens again after). */
  edges?: { on: boolean; set: (on: boolean) => void };
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [text, setText] = useState(value);
  const names = useNameComplete(scope, ref, setText);
  useEffect(() => {
    // After the click that opened it has finished moving focus to the view.
    const t = setTimeout(() => {
      ref.current?.focus();
      ref.current?.select();
    }, 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!insert) return;
    insert.current = (name) => {
      const el = ref.current;
      if (!el) return;
      const a = el.selectionStart ?? el.value.length;
      const b = el.selectionEnd ?? a;
      const out = el.value.slice(0, a) + name + el.value.slice(b);
      setText(out);
      names.update(out, null);
      el.focus();
      // After React has put the new text in. Not once more has been typed: the caret is already past it, and moving
      // it back would put the next keys in the middle (clicking d1 then typing " / 2" quickly gave "d12 / ").
      setTimeout(() => {
        if (el.value === out) el.setSelectionRange(a + name.length, a + name.length);
      }, 0);
    };
    return () => {
      insert.current = null;
    };
  });
  const finish = (text: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(text);
  };
  return (
    <span
      className="bc-dim-edit"
      style={{ left: x, top: y }}
      onBlur={(e) => {
        // Moving between the value and the Centres / Edges switch keeps the box open.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) finish(ref.current?.value ?? text);
      }}
    >
      {edges && (
        <span role="group" aria-label="Measure to" className="bc-segmented bc-dim-to">
          {(
            [
              [false, "Centres", "Size between the centres"],
              [true, "Edges", "Size the gap between the edges"],
            ] as const
          ).map(([on, name, title]) => (
            <Button
              key={name}
              label={name}
              title={title}
              size="dense"
              on={edges.on === on}
              // The value keeps the focus, so a click here does not close the box.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                if (edges.on === on) return;
                done.current = true;
                edges.set(on);
                // Still here when the switch was refused: the box stays open as it was.
                queueMicrotask(() => (done.current = false));
              }}
            />
          ))}
        </span>
      )}
      <input
        ref={ref}
        className="bc-dim bc-dim-input"
        style={{ width: `${Math.max(9, text.length + 3)}ch` }}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        value={text}
        {...names.inputProps}
        onChange={(e) => {
          setText(e.currentTarget.value);
          names.update(e.currentTarget.value, e.currentTarget.selectionStart);
        }}
        onKeyDown={(e) => {
          if (names.onKeyDown(e)) return;
          if (e.key === "Enter") finish(e.currentTarget.value);
        }}
      />
      {names.list}
    </span>
  );
}

/** The labels over the sketch: dimension pills (double-click to type a size), constraint marks and the snap label. */
export function SketchLabels({ s }: { s: SketchSession }) {
  const eng = s.engineOf();
  /** A size pill held down: where it was grabbed, and whether it has moved far enough to count as a drag. */
  const grab = useRef<{ id: Id; cx: number; cy: number; x: number; y: number; moved: boolean; offset?: Vec2 } | null>(null);
  /** The click that ends a drag does not pick the size. */
  const dragged = useRef(false);
  /** While a size is being typed, clicking another puts its name in (d1), linking the two. */
  const insertName = useRef<((name: string) => void) | null>(null);
  if (!s.sketch || !s.frame || !eng) return null;
  const frame = s.frame;
  const px = eng.pixelSize(frame.origin);
  const at = (xy: Vec2) => eng.project(toWorld(frame, xy));
  const idx = new SketchIndex(s.sketch);
  const pts = s.sketch.entities.flatMap((e) => (e.kind === "point" ? [[e.x, e.y] as Vec2] : []));
  const centre: Vec2 = pts.length ? scale(pts.reduce(add, [0, 0] as Vec2), 1 / pts.length) : [0, 0];
  const conflicting = new Set(s.result?.conflicting ?? []);
  const pick = (id: Id, e: ReactMouseEvent) => s.setSel((sel) => (e.shiftKey ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : [id]));

  // Sizes hide with the palette's Dimensions option, except one being typed into or picked.
  // An offset's sizes are one distance (#266): only the first of them shows.
  const firstOfGroup = new Map<Id, Id>();
  for (const d of s.sketch.dimensions) if (d.group && !firstOfGroup.has(d.group)) firstOfGroup.set(d.group, d.id);
  // A pattern's sizes are its numbers, set in its panel, with nothing on the sketch to measure.
  const dims = s.sketch.dimensions
    .filter((d) => d.kind !== "pattern")
    .filter((d) => !d.group || firstOfGroup.get(d.group) === d.id || s.dimEdit === d.id || s.sel.includes(d.id))
    .filter((d) => s.options.dimensions || s.dimEdit === d.id || s.sel.includes(d.id))
    .map((d) => ({ d, art: dimensionArt(idx, d, px, centre), on: s.sel.includes(d.id) || conflicting.has(d.id) }));
  // A size being placed follows the pointer until a click puts it down.
  const placing = s.placing ? { d: s.placing.dim, art: dimensionArt(new SketchIndex(s.placing.sketch), s.placing.dim, px, centre) } : null;

  // Dragging a size's pill moves its label, and with it the dimension line, as in Fusion.
  const onGrab = (d: Dimension, e: ReactPointerEvent<HTMLElement>, x: number, y: number) => {
    if (e.button !== 0) return;
    grab.current = { id: d.id, cx: e.clientX, cy: e.clientY, x, y, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onDrag = (d: Dimension, e: ReactPointerEvent<HTMLElement>) => {
    const g = grab.current;
    if (!g || g.id !== d.id) return;
    const dx = e.clientX - g.cx;
    const dy = e.clientY - g.cy;
    if (!g.moved && Math.hypot(dx, dy) < 4) return;
    const w = eng.rayPlane(g.x + dx, g.y + dy, frame.origin, frame.normal);
    if (!w) return;
    g.moved = true;
    g.offset = offsetTo(idx, d, toSketch(frame, w));
    s.moveLabel(d.id, g.offset);
  };
  const onLetGo = (d: Dimension) => {
    const g = grab.current;
    grab.current = null;
    if (!g || g.id !== d.id || !g.moved || !g.offset) return;
    dragged.current = true;
    s.moveLabel(d.id, g.offset, true);
  };

  // While a constraint or the dimension tool is armed, marks let clicks through to the geometry under them.
  const armed = !!s.ctool || s.stool === "dimension";
  const placed = new Map<string, number>();
  const glyphs = s.showConstraints
    ? s.sketch.constraints.flatMap((c) => {
        const g = GLYPH[c.type];
        const e = idx.get(constraintRefs(c)[c.type === "midpoint" ? 1 : 0]!);
        if (!g || !e) return [];
        // Projected geometry is held where the model puts it; a Fix mark on every point of it is only clutter.
        if (c.type === "fix" && e.projectedFrom) return [];
        const key = e.id;
        const n = placed.get(key) ?? 0;
        placed.set(key, n + 1);
        // On a line the marks sit inside the shape, away from its size pill, in a row along it.
        let xy = anchorOf(idx, e);
        if (e.kind === "line") {
          const a = idx.xy(e.a);
          const dir = norm(sub(idx.xy(e.b), a));
          const nrm = perp(dir);
          const inward = nrm[0] * (centre[0] - xy[0]) + nrm[1] * (centre[1] - xy[1]) > 0 ? 1 : -1;
          xy = add(add(xy, scale(nrm, inward * 14 * px)), scale(dir, (n * 18 - 10) * px));
        } else xy = add(xy, [(10 + n * 18) * px, -12 * px]);
        const p = at(xy);
        return [{ c, g, x: p.x, y: p.y }];
      })
    : [];

  return (
    <div className="bc-snaps" data-tick={s.camTick}>
      {s.gapsOn && <GapMarks gaps={findGaps(s.sketch).gaps} at={at} />}
      {(dims.length > 0 || placing) && (
        <svg className="bc-dim-art" aria-hidden="true">
          {[...dims, ...(placing ? [{ ...placing, on: true }] : [])].map(({ d, art, on }) => (
            <g key={d.id} className={cx("bc-dim-mark", on && "bc-on", !d.driving && "bc-driven")}>
              {art.lines.map(([a, b], i) => {
                const p = at(a);
                const q = at(b);
                return <line key={i} x1={p.x} y1={p.y} x2={q.x} y2={q.y} />;
              })}
              {art.arrows.map(({ tip, dir }, i) => {
                const t = at(tip);
                const back = at(add(tip, scale(dir, -px)));
                return <polygon key={`a${i}`} points={arrowHead(t, back)} />;
              })}
            </g>
          ))}
        </svg>
      )}
      {dims.map(({ d, art, on }) => {
        const p = at(art.text);
        if (s.dimEdit === d.id) {
          return (
            <DimInput
              key={`${d.id}:${!!d.edges}`}
              x={p.x}
              y={p.y}
              label={d.kind === "angle" ? "Angle in degrees" : "Size in mm"}
              value={d.expression}
              scope={s.scope}
              edges={edgesPossible(idx, d) ? { on: !!d.edges, set: (on) => s.setDimensionEdges(d.id, on) } : undefined}
              insert={insertName}
              onDone={(text) => {
                if (text !== null) s.setDimension(d.id, text);
                s.setDimEdit(null);
              }}
            />
          );
        }
        const shown = d.driving ? formatDimension(d) : `(${formatDimension(d)})`;
        // Another size is being typed: this one offers its name, and a click puts it in.
        if (s.dimEdit && d.name) {
          const use = (e: { preventDefault: () => void }) => {
            // The size being typed keeps the focus, so the box stays open.
            e.preventDefault();
            insertName.current?.(d.name!);
          };
          return (
            <button
              key={d.id}
              type="button"
              className={`bc-dim bc-dim-pill bc-dim-named${d.driving ? "" : " bc-driven"}`}
              style={{ left: p.x, top: p.y }}
              title={`Use ${d.name} in the size you're typing`}
              aria-label={`Use ${d.name}, ${formatDimension(d)}`}
              onPointerDown={use}
              onMouseDown={(e) => e.preventDefault()}
            >
              <span className="bc-dim-name">{d.name}</span> {shown}
            </button>
          );
        }
        const named = d.name ? `${d.name}. ` : "";
        return (
          <button
            key={d.id}
            type="button"
            className={`bc-dim bc-dim-pill${on ? " bc-on" : ""}${d.driving ? "" : " bc-driven"}`}
            style={{ left: p.x, top: p.y }}
            title={
              named +
              (!d.driving
                ? "A reference size: it follows the geometry. Drag to move it"
                : isExpression(d.expression)
                  ? `= ${d.expression}. Double-click to change it, drag to move it`
                  : "Double-click to type a size, drag to move it")
            }
            onPointerDown={(e) => onGrab(d, e, p.x, p.y)}
            onPointerMove={(e) => onDrag(d, e)}
            onPointerUp={() => onLetGo(d)}
            onPointerCancel={() => onLetGo(d)}
            onClick={(e) => {
              if (dragged.current) {
                dragged.current = false;
                return;
              }
              pick(d.id, e);
            }}
            onDoubleClick={() => s.setDimEdit(d.id)}
          >
            {shown}
          </button>
        );
      })}
      {placing &&
        (() => {
          const p = at(placing.art.text);
          return (
            <div
              className="bc-dim bc-dim-pill bc-on bc-placing"
              style={{ left: p.x, top: p.y }}
              aria-label={`${DIM_LABEL[placing.d.kind]} ${formatDimension(placing.d)}. Click to place it`}
            >
              {formatDimension(placing.d)}
            </div>
          );
        })()}
      {glyphs.map(({ c, g, x, y }) => (
        <button
          key={c.id}
          type="button"
          className={`bc-glyph${armed ? " bc-pass" : ""}${s.sel.includes(c.id) ? " bc-on" : ""}${conflicting.has(c.id) ? " bc-bad" : ""}${c.suppressed ? " bc-off" : ""}`}
          style={{ left: x, top: y }}
          title={CONSTRAINT_LABEL[c.type]}
          aria-label={`${CONSTRAINT_LABEL[c.type]} constraint`}
          onClick={(e) => pick(c.id, e)}
        >
          {g}
        </button>
      ))}
      {s.hover === ORIGIN && s.origin && !s.cursor && (
        <span className="bc-snap-label" style={{ left: at(s.origin).x, top: at(s.origin).y }}>
          {SNAP_LABEL.origin}
        </span>
      )}
      {s.ctool && s.pointer && (
        <span className="bc-snap-label bc-tool-tag" aria-hidden="true" style={{ left: s.pointer.x, top: s.pointer.y }}>
          {toolTag(s)}
        </span>
      )}
      {s.loupe && <SketchLoupe s={s} view={eng.size} />}
      {s.cursor && s.cursor.kind !== "free" && (
        <span className="bc-snap-label" style={{ left: at(s.cursor.xy).x, top: at(s.cursor.xy).y }}>
          {s.cursor.label || SNAP_LABEL[s.cursor.kind]}
        </span>
      )}
      {s.pickList && <SketchPickList s={s} />}
    </div>
  );
}

/** Find open ends: a ring on every open end, a dashed line across each gap, and a pill naming it. */
function GapMarks({ gaps, at }: { gaps: Gap[]; at: (xy: Vec2) => { x: number; y: number } }) {
  return (
    <>
      <svg className="bc-gap-art" aria-hidden="true">
        {gaps.map((g, i) => {
          const p = at(g.from);
          if (g.kind === "overlap") {
            const q = at(g.to);
            return <line key={i} className="bc-gap-overlap" x1={p.x} y1={p.y} x2={q.x} y2={q.y} />;
          }
          const q = g.kind === "open" || g.kind === "touch" ? null : at(g.to);
          return (
            <g key={i}>
              <circle cx={p.x} cy={p.y} r={9} />
              {q && <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} />}
              {g.kind === "ends" && q && <circle cx={q.x} cy={q.y} r={9} />}
            </g>
          );
        })}
      </svg>
      {gaps.map((g, i) => {
        const p = at(g.from);
        const q = g.kind === "open" || g.kind === "touch" ? p : at(g.to);
        return (
          <span key={i} className="bc-gap-label" style={{ left: (p.x + q.x) / 2, top: Math.min(p.y, q.y) }}>
            {gapLabel(g)}
          </span>
        );
      })}
    </>
  );
}

/** How an item reads in the long-press list: what it is, with its size, so two lines on top of each other can be told apart. */
export function pickLabel(sketch: Sketch, id: Id): string {
  if (id === ORIGIN) return "Origin";
  const e = sketch.entities.find((x) => x.id === id);
  if (!e) return "Item";
  const n = (v: number) => `${Math.round(v * 100) / 100}`;
  const idx = new SketchIndex(sketch);
  const kind = e.projectedFrom ? "Projected " : e.construction ? "Construction " : "";
  const name = (base: string) => (kind ? kind + base.toLowerCase() : base);
  switch (e.kind) {
    case "line": {
      const [a, b] = [idx.xy(e.a), idx.xy(e.b)];
      return `${name("Line")} ${n(Math.hypot(b[0] - a[0], b[1] - a[1]))} mm`;
    }
    case "circle":
      return `${name("Circle")} ⌀ ${n(e.r * 2)} mm`;
    case "arc":
      return `${name("Arc")} R ${n(e.r)} mm`;
    case "ellipse":
      return name("Ellipse");
    case "spline":
      return name("Spline");
    default: {
      const centre = sketch.entities.some((x) => (x.kind === "circle" || x.kind === "arc" || x.kind === "ellipse") && x.c === id);
      const end = sketch.entities.some(
        (x) => ((x.kind === "line" || x.kind === "arc") && (x.a === id || x.b === id)) || (x.kind === "spline" && x.pts.includes(id)),
      );
      return name(centre ? "Centre point" : end ? "End point" : "Point");
    }
  }
}

/**
 * A long press with Select where things lie on top of each other: everything under the pointer in a list, as Fusion's
 * Select other. Pointing at a row lights its item; clicking it picks it (Shift adds it to the picks).
 */
function SketchPickList({ s }: { s: SketchSession }) {
  const l = s.pickList!;
  const sketch = s.sketch!;
  const r = s.engineOf()!.canvas.getBoundingClientRect();
  const close = () => {
    s.setPickList(null);
    s.setHover(null);
  };
  const entries: MenuEntry[] = l.items.map((id, i) => ({
    id: `${id}:${i}`,
    label: pickLabel(sketch, id),
    onHover: () => s.setHover(id),
    onSelect: (mods) => s.setSel(l.add || mods?.shift ? [...l.before.filter((x) => x !== id), id] : [id]),
  }));
  return (
    <ContextMenu
      at={{ x: l.at.x + r.left, y: l.at.y + r.top }}
      entries={entries}
      label="Pick what's under the pointer"
      title="Pick one"
      onClose={close}
      onLeave={() => s.setHover(null)}
    />
  );
}

/**
 * The armed constraint's tag by the pointer. Over a line, Horizontal/Vertical says which one that line would get;
 * over a second point, which way the two points would line up.
 */
function toolTag(s: SketchSession): string {
  const t = constraintToolById(s.ctool!);
  if (t.id === "horizontalVertical" && s.hover && s.sketch) {
    const first = s.sel.length === 1 && s.sel[0] !== s.hover && isPointPick(s.sketch, s.sel[0]!) ? s.sel[0]! : null;
    const k =
      first && isPointPick(s.sketch, s.hover) ? levelOrUprightPoints(s.sketch, first, s.hover, s.origin ?? undefined) : levelOrUpright(s.sketch, s.hover);
    if (k) return CONSTRAINT_LABEL[k];
  }
  return t.tag ?? t.label;
}

/**
 * The magnifier loupe: the sketch near the pointer, zoomed in, above the pointer (below it near the top of the view).
 * The session draws into its canvas; this places it and says how far it zooms.
 */
/** About where the top bar and the sketch tool bars end, in view pixels. */
const TOOLBARS_BOTTOM = 140;

function SketchLoupe({ s, view }: { s: SketchSession; view: { width: number; height: number } }) {
  const l = s.loupe!;
  // Keep clear of the top bar and the sketch's tool bars, which float over the top of the view.
  const box = loupeBox(l.anchor, { ...view, top: TOOLBARS_BOTTOM });
  return (
    <div className={cx("bc-loupe", box.below && "bc-below")} style={{ left: box.left, top: box.top }} aria-hidden="true">
      <canvas ref={s.loupeCanvas} />
      <span className="bc-loupe-zoom">{l.zoom}×</span>
      {loupeHint(l.why) && <span className="bc-loupe-hint">{loupeHint(l.why)}</span>}
    </div>
  );
}
