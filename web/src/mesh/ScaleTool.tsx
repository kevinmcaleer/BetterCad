import { MeshStepTool, notMesh, type MeshStep, type MeshToolProps } from "./MeshStepTool";
import type { Part } from "../state/document";

export type ScaleToolProps = MeshToolProps;

/** Why Scale can't work on this body, or null when it can: it works on an imported mesh or a body after Tessellate. */
export function scaleRefusal(p: Part): string | null {
  return notMesh(p);
}

const STEP: MeshStep = {
  type: "scale",
  title: "Scale",
  icon: "meshScale",
  row: "Mesh",
  ask: "Click a mesh",
  refusal: scaleRefusal,
  field: { id: "bc-scale-by", label: "Size", unit: "%", start: 2540, min: 1, max: 10000 },
  help: ["Click a mesh to scale.", "Set the new size as a share of the old, then OK."],
  okTitle: "Scale the mesh",
  cancelTitle: "Leave the mesh as it is",
  said: (name, value) => `Scaled ${name} to ${value}% of its size`,
  note: "STL files carry no units. 2540% turns a part drawn in inches into millimetres, 1000% one drawn in centimetres. The mesh grows from the middle of its base, so it stays where it stands.",
};

/**
 * Scale (#894, #160): a mesh made bigger or smaller by one factor, for imports that arrive in inches or centimetres.
 * Loaded the first time it is opened; the scaling runs in the kernel worker when the step is built.
 */
export function ScaleTool(props: ScaleToolProps) {
  return <MeshStepTool step={STEP} {...props} />;
}
