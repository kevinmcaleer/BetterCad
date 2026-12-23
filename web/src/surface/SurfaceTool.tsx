import { useEffect, useState, type KeyboardEvent, type MutableRefObject } from "react";
import { Button, FeatureCheck, FeaturePanel, FeaturePicker, FeatureRow, NumberField, PanelNote, evaluate, type IconName } from "@bettercad/ui";
import type { ExtendHow, FinishFeature, SurfaceFeature, ThickenSide } from "../state/document";
import type { PreviewBody } from "../viewport/engine";
import type { Pick } from "../viewport/ids";
import { usePreview, type PreviewView } from "../kernel/usePreview";
import type { KernelView } from "../kernel/useKernel";
import { useSurface, type Gap, type SurfaceDeps, type SurfaceSession } from "./useSurface";

const SIDES: { id: ThickenSide; label: string; title: string }[] = [
  { id: "out", label: "Out", title: "Add the wall on the side the surface faces" },
  { id: "in", label: "In", title: "Add the wall behind the surface" },
  { id: "both", label: "Both", title: "Half the wall on each side" },
];

const GAPS: { id: Gap; label: string; title: string }[] = [
  { id: "heal", label: "Heal", title: "The faces beside them grow to close the gap" },
  { id: "fill", label: "Fill", title: "A flat patch covers the gap. Use this on a mesh" },
  { id: "smooth", label: "Smooth", title: "A patch that carries on the curve of the mesh covers the gap" },
  { id: "open", label: "Open", title: "The body is left open there and becomes a surface" },
];

const HOWS: { id: ExtendHow; label: string; title: string }[] = [
  { id: "natural", label: "Natural", title: "Carry the surface on as it curves" },
  { id: "tangent", label: "Tangent", title: "Leave the edge in a straight line" },
  { id: "perpendicular", label: "Square", title: "Turn square to the surface. A minus distance turns the other way" },
];

/** What the tool has picked and would make, for the editor to hand to the view. */
export interface SurfaceShow {
  picks: Pick[];
  preview: PreviewBody[] | null;
}

/**
 * Offset surface and Thicken (#842) with their panel, loaded when one of them is first picked. The editor keeps a
 * handle for Enter and the help line, shows the picks and the preview, and passes in a step to edit from the timeline.
 */
export function SurfaceTool({
  deps,
  call,
  edit,
  onEdited,
  onHelp,
  onShow,
  api,
}: {
  deps: SurfaceDeps;
  call: KernelView["call"];
  edit: SurfaceFeature | FinishFeature | null;
  onEdited: () => void;
  onHelp: (help: string | null) => void;
  onShow: (show: SurfaceShow | null) => void;
  api: MutableRefObject<{ done(): void } | null>;
}) {
  const x = useSurface(deps);
  const preview = usePreview(call, x.preview);
  api.current = x;
  useEffect(() => {
    if (!edit) return;
    x.edit(edit);
    onEdited();
  }, [edit, x, onEdited]);
  useEffect(() => onHelp(x.help), [x.help, onHelp]);
  useEffect(() => onShow({ picks: x.picks, preview: preview.bodies }), [x.picks, preview.bodies, onShow]);
  useEffect(
    () => () => {
      onHelp(null);
      onShow(null);
      api.current = null;
    },
    [onHelp, onShow, api],
  );
  // Close holes: how big each hole of the picked body is, so the panel can count the ones a size takes in (#864).
  const [holes, setHoles] = useState<number[] | null>(null);
  const counting = x.tool === "closeHoles" ? x.part : null;
  useEffect(() => {
    setHoles(null);
    if (!counting) return;
    const c = call("check", { doc: deps.doc, upTo: deps.at, body: counting });
    if (!c) return;
    let live = true;
    c.then(
      (r) => {
        if (!live) return;
        const across = (b: { min: number[]; max: number[] }) => Math.hypot(b.max[0]! - b.min[0]!, b.max[1]! - b.min[1]!, b.max[2]! - b.min[2]!);
        setHoles((r.problems.find((p) => p.kind === "hole")?.groups ?? []).map((g) => across(g.box)));
      },
      () => {},
    );
    return () => {
      live = false;
      c.cancel();
    };
  }, [call, counting, deps.doc, deps.at]);
  return <SurfacePanel x={x} preview={preview} holes={holes} onCancel={deps.onClose} />;
}

/** The panel for Offset surface and Thicken: what is picked, the size and side, Cancel and OK. */
export function SurfacePanel({
  x,
  preview,
  holes,
  onCancel,
}: {
  x: SurfaceSession;
  preview?: PreviewView;
  /** Close holes: each hole's size across, mm, once the body has been checked. */
  holes?: number[] | null;
  onCancel: () => void;
}) {
  // Enter in the size field keeps what it holds now, then makes the step.
  const onFieldEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!x.part) return;
    try {
      x.done(evaluate((e.target as HTMLInputElement).value));
    } catch {
      // Not a number yet: the field says so.
    }
  };
  const error = preview?.error ? <PanelNote tone="error">{preview.error}</PanelNote> : null;
  const cancel = { title: "Put the tool down", onClick: onCancel };
  const n = x.refs.length;
  if (x.tool === "deleteFace") {
    return (
      <FeaturePanel title="Delete face" icon="deleteFace" cancel={cancel} ok={{ title: "Delete the faces", disabled: !n, onClick: () => x.done() }}>
        <FeaturePicker
          label="Faces"
          count={n}
          empty="Click faces"
          picking
          title="Click faces in the view to add them"
          onPick={() => {}}
          onClear={x.clear}
          clearTitle="Take every face out"
        />
        {x.isMesh ? (
          <>
            <NumberField id="bc-surface-grow" label="Up to" unit="°" value={x.growAngle} min={0} max={180} onCommit={(v) => x.setGrowAngle(v)} />
            <FeatureRow label="Smooth area">
              <Button label="Grow" title="Take in every face joined to the picked ones by a turn no sharper than the angle" disabled={!n} onClick={x.grow} />
            </FeatureRow>
          </>
        ) : null}
        <FeatureRow label="Gap">
          <span role="group" aria-label="Gap" className="bc-segmented">
            {GAPS.filter((g) => g.id !== "smooth" || x.canSmooth).map((g) => (
              <Button key={g.id} label={g.label} title={g.title} on={x.gap === g.id} onClick={() => x.setGap(g.id)} />
            ))}
          </span>
        </FeatureRow>
        <PanelNote>
          {x.gap === "smooth"
            ? "Erases the faces and covers the gap with a patch that follows the curve round it. For a bump on a rounded mesh."
            : x.gap === "fill"
              ? "Erases the faces and covers the gap with a flat patch. The way to take a bump or a logo off a mesh."
              : "Takes a fillet, a chamfer, a boss or a hole off a body. Pick every face of the feature."}
        </PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "replaceFace") {
    return (
      <FeaturePanel
        title="Replace face"
        icon="replaceFace"
        cancel={cancel}
        ok={{ title: "Replace the faces", disabled: !n || !x.others.length, onClick: () => x.done() }}
      >
        <FeaturePicker
          label="Faces"
          count={n}
          empty="Click faces"
          picking={!x.others.length}
          title="Click faces of a solid in the view to add them"
          onPick={() => {}}
          onClear={x.clear}
          clearTitle="Take every face out"
        />
        <FeatureRow label="Surface">
          <span>{x.otherName ?? "Click a surface"}</span>
        </FeatureRow>
        <FeatureCheck
          label="Extend the surface"
          title="Carry the surface on past its own edges, so it reaches right across the body"
          on={x.stretch}
          onChange={x.setStretch}
        />
        <PanelNote>The faces beside them grow or are cut back to meet the surface. The surface stays as it is.</PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "boundaryFill") {
    const count = x.part ? 1 + x.others.length : 0;
    return (
      <FeaturePanel title="Boundary fill" icon="boundaryFill" cancel={cancel} ok={{ title: "Fill the space", disabled: count < 2, onClick: () => x.done() }}>
        <FeaturePicker
          label="Walls"
          count={count}
          empty="Click bodies"
          picking
          title="Click surfaces and bodies in the view to add them"
          onPick={() => {}}
          onClear={x.clear}
          clearTitle="Take every wall out"
        />
        <PanelNote>Makes a solid of each space the walls close off between them. The walls stay as they are.</PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "patch" || x.tool === "unstitch" || x.tool === "stitch") {
    const patching = x.tool === "patch";
    const stitching = x.tool === "stitch";
    const count = stitching ? (x.part ? 1 + x.others.length : 0) : n;
    const title = patching ? "Patch" : stitching ? "Stitch" : "Unstitch";
    const what = stitching ? "surfaces" : patching ? "edges" : "faces";
    return (
      <FeaturePanel
        title={title}
        icon={x.tool as IconName}
        onFieldEnter={stitching ? onFieldEnter : undefined}
        cancel={cancel}
        ok={{
          title: patching ? "Fill the gap" : stitching ? "Join the surfaces" : "Take the faces off",
          disabled: stitching ? count < 2 : !n,
          onClick: () => x.done(),
        }}
      >
        <FeaturePicker
          label={stitching ? "Surfaces" : patching ? "Edges" : "Faces"}
          count={count}
          empty={`Click ${what}`}
          picking={!x.editing}
          title={`Click ${what} in the view to add them`}
          onPick={() => {}}
          onClear={x.editing ? undefined : x.clear}
          clearTitle={`Take every ${what.slice(0, -1)} out`}
        />
        {patching && (
          <FeatureRow label="Edge">
            <span role="group" aria-label="How the patch meets its edges" className="bc-segmented">
              <Button label="Touching" title="The patch meets the edges, with a crease" on={!x.tangent} onClick={() => x.setTangent(false)} />
              <Button label="Tangent" title="The patch leaves each edge in line with the face beside it" on={x.tangent} onClick={() => x.setTangent(true)} />
            </span>
          </FeatureRow>
        )}
        {stitching && <NumberField id="bc-surface-size" label="Tolerance" unit="mm" value={x.tolerance} min={0.001} onCommit={x.setTolerance} />}
        <PanelNote>
          {patching
            ? "One click on an open edge finds the whole loop round the gap. A flat loop gets a flat face."
            : stitching
              ? "Edges closer than the tolerance join. With no edge left open, the result is a solid."
              : "The faces become a surface of their own, and the body is left open where they were."}
        </PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "trim") {
    const k = x.drop.length;
    return (
      <FeaturePanel
        title="Trim"
        icon="trimSurface"
        cancel={cancel}
        ok={{ title: "Remove the picked pieces", disabled: !x.part || !x.others.length || !k, onClick: () => x.done() }}
      >
        <FeatureRow label="Surface">
          <span>{x.partName ?? "Click a surface"}</span>
        </FeatureRow>
        <FeatureRow label="Cut with">
          <span>{x.otherName ?? (x.part ? "Click a body" : "")}</span>
        </FeatureRow>
        <FeaturePicker
          label="Remove"
          count={k}
          empty="Click pieces"
          picking={!!x.others.length}
          title="Click pieces of the surface in the view to remove them"
          onPick={() => {}}
          onClear={k ? x.restore : undefined}
          clearTitle="Put every piece back"
        />
        <PanelNote>The surface is cut where the other body crosses it. The cutting body stays as it is.</PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "ruled") {
    return (
      <FeaturePanel
        title="Ruled surface"
        icon="ruled"
        onFieldEnter={onFieldEnter}
        cancel={cancel}
        ok={{ title: "Make the surface", disabled: !n, onClick: () => x.done() }}
      >
        <FeaturePicker
          label="Edges"
          count={n}
          empty="Click edges"
          picking={!x.editing}
          title={x.editing ? "The edges this surface stands on" : "Click edges in the view to add them"}
          onPick={() => {}}
          onClear={x.editing ? undefined : x.clear}
          clearTitle="Take every edge out"
        />
        <NumberField id="bc-surface-size" label="Distance" unit="mm" value={x.reach} onCommit={x.setReach} />
        <FeatureRow label="Type">
          <span role="group" aria-label="Type" className="bc-segmented">
            <Button label="Square" title="Stand square to the face beside the edge" on={x.rule === "normal"} onClick={() => x.setRule("normal")} />
            <Button label="Along" title="Carry on along the face beside the edge" on={x.rule === "tangent"} onClick={() => x.setRule("tangent")} />
          </span>
        </FeatureRow>
        <NumberField id="bc-surface-angle" label="Angle" unit="°" value={x.angle} min={-89} max={89} onCommit={x.setAngle} />
        <PanelNote>A straight strip out from each edge, on a solid or a surface. A minus distance goes the other way.</PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "untrim") {
    return (
      <FeaturePanel title="Untrim" icon="untrim" cancel={cancel} ok={{ title: "Take the holes out", disabled: !n, onClick: () => x.done() }}>
        <FeaturePicker
          label="Holes"
          count={n}
          empty="Click an edge"
          picking
          title="Click an edge of each hole in the view"
          onPick={() => {}}
          onClear={x.clear}
          clearTitle="Take every edge out"
        />
        <PanelNote>One edge of a hole is enough. The face is made whole there, as if the hole had never been cut.</PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "closeHoles") {
    return (
      <FeaturePanel title="Close holes" icon="closeHoles" cancel={cancel} ok={{ title: "Close the holes", disabled: !x.part, onClick: () => x.done() }}>
        <FeatureRow label="Body">
          <span>{x.partName ?? "Click a body"}</span>
        </FeatureRow>
        <NumberField id="bc-surface-size" label="Up to" unit="mm" value={x.holeSize} min={0} onCommit={(v) => x.setHoleSize(v)} />
        {holes && holes.length > 0 ? (
          <FeatureRow label="Holes">
            <span role="status">
              {x.holeSize > 0
                ? `${holes.filter((h) => h <= x.holeSize).length} of ${holes.length} closed`
                : holes.length === 1
                  ? "1, closed"
                  : `All ${holes.length} closed`}
            </span>
          </FeatureRow>
        ) : null}
        {x.canSmooth ? (
          <FeatureRow label="Fill">
            <span role="group" aria-label="Fill" className="bc-segmented">
              <Button
                label="Flat"
                title="A flat face, or flat triangles from the middle of the hole"
                on={!x.smoothHoles}
                onClick={() => x.setSmoothHoles(false)}
              />
              <Button
                label="Smooth"
                title="A patch that carries on the curve of the mesh round the hole"
                on={x.smoothHoles}
                onClick={() => x.setSmoothHoles(true)}
              />
            </span>
          </FeatureRow>
        ) : null}
        <PanelNote>
          Up to 0 mm closes every hole; a size closes only the holes that big across or smaller. A flat hole gets one face, any other flat triangles from its
          middle. When none is left, the body becomes a solid.
        </PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "mergeFaces") {
    const merged = preview?.bodies?.find((b) => b.id === x.part)?.mesh;
    const after = merged ? merged.faceTris.length - 1 : 0;
    const count = (n: number) => (n === 1 ? "1 face" : `${n.toLocaleString("en-GB")} faces`);
    return (
      <FeaturePanel title="Merge faces" icon="mergeFaces" cancel={cancel} ok={{ title: "Merge the faces", disabled: !x.part, onClick: () => x.done() }}>
        <FeatureRow label="Body">
          <span>{x.partName ?? "Click a body"}</span>
        </FeatureRow>
        <PanelNote>Faces side by side on the same plane, cylinder or other surface become one face. Works on solids and surfaces.</PanelNote>
        {x.part && x.faces > 0 ? (
          <FeatureRow label="Faces">
            <span role="status">{after > 0 && after < x.faces ? `${count(x.faces)} now, ${count(after)} after` : `${count(x.faces)} now`}</span>
          </FeatureRow>
        ) : null}
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "extend") {
    return (
      <FeaturePanel
        title="Extend"
        icon="extendSurface"
        onFieldEnter={onFieldEnter}
        cancel={cancel}
        ok={{ title: "Extend the surface", disabled: !n, onClick: () => x.done() }}
      >
        <FeaturePicker
          label="Edges"
          count={n}
          empty="Click open edges"
          picking={!x.editing}
          title={x.editing ? "The edges this step extends" : "Click open edges in the view to add them"}
          onPick={() => {}}
          onClear={x.editing ? undefined : x.clear}
          clearTitle="Take every edge out"
        />
        <NumberField id="bc-surface-size" label="Distance" unit="mm" value={x.reach} onCommit={x.setReach} />
        <FeatureRow label="Type">
          <span role="group" aria-label="Type" className="bc-segmented">
            {HOWS.map((h) => (
              <Button key={h.id} label={h.label} title={h.title} on={x.how === h.id} onClick={() => x.setHow(h.id)} />
            ))}
          </span>
        </FeatureRow>
        <PanelNote>An open edge is one where the surface stops. Each edge picked grows by the distance.</PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  if (x.tool === "offsetSurface") {
    return (
      <FeaturePanel
        title="Offset surface"
        icon="offsetSurface"
        onFieldEnter={onFieldEnter}
        cancel={cancel}
        ok={{ title: "Make the surface", disabled: !n, onClick: () => x.done() }}
      >
        <FeaturePicker
          label="Faces"
          count={n}
          empty="Click faces"
          picking={!x.editing}
          title={x.editing ? "The faces this surface was made from" : "Click faces in the view to add them"}
          onPick={() => {}}
          onClear={x.editing ? undefined : x.clear}
          clearTitle="Take every face out"
        />
        <NumberField id="bc-surface-size" label="Distance" unit="mm" value={x.distance} onCommit={x.setDistance} />
        <PanelNote>
          {x.part ? `${n === 1 ? "1 face" : `${n} faces`} on ${x.partName}. ` : "Click the faces to copy. "}0 mm copies them where they are; a minus distance
          goes inwards.
        </PanelNote>
        {error}
      </FeaturePanel>
    );
  }
  return (
    <FeaturePanel
      title="Thicken"
      icon="thicken"
      onFieldEnter={onFieldEnter}
      cancel={cancel}
      ok={{ title: "Thicken the surface", disabled: !x.part, onClick: () => x.done() }}
    >
      <FeatureRow label="Surface">
        <span>{x.partName ?? "Click a surface"}</span>
      </FeatureRow>
      <NumberField id="bc-surface-size" label="Thickness" unit="mm" value={x.thickness} min={0.05} onCommit={x.setThickness} />
      <FeatureRow label="Side">
        <span role="group" aria-label="Side" className="bc-segmented">
          {SIDES.map((s) => (
            <Button key={s.id} label={s.label} title={s.title} on={x.side === s.id} onClick={() => x.setSide(s.id)} />
          ))}
        </span>
      </FeatureRow>
      <PanelNote>
        {x.part ? "The surface becomes a solid you can print, combine and shell." : "A surface has no inside. Thicken gives it a wall, so it can be printed."}
      </PanelNote>
      {error}
    </FeaturePanel>
  );
}
