import { useEffect, type KeyboardEvent, type MutableRefObject } from "react";
import { Button, FeaturePanel, FeaturePicker, FeatureRow, NumberField, PanelNote, evaluate, type IconName } from "@bettercad/ui";
import type { FinishFeature, SurfaceFeature, ThickenSide } from "../state/document";
import type { PreviewBody } from "../viewport/engine";
import type { Pick } from "../viewport/ids";
import { usePreview, type PreviewView } from "../kernel/usePreview";
import type { KernelView } from "../kernel/useKernel";
import { useSurface, type SurfaceDeps, type SurfaceSession } from "./useSurface";

const SIDES: { id: ThickenSide; label: string; title: string }[] = [
  { id: "out", label: "Out", title: "Add the wall on the side the surface faces" },
  { id: "in", label: "In", title: "Add the wall behind the surface" },
  { id: "both", label: "Both", title: "Half the wall on each side" },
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
  return <SurfacePanel x={x} preview={preview} onCancel={deps.onClose} />;
}

/** The panel for Offset surface and Thicken: what is picked, the size and side, Cancel and OK. */
export function SurfacePanel({ x, preview, onCancel }: { x: SurfaceSession; preview?: PreviewView; onCancel: () => void }) {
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
