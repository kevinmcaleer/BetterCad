import { MeshStepTool, notMesh, type MeshStep, type MeshToolProps } from "./MeshStepTool";
import type { Part } from "../state/document";

export type ReduceToolProps = MeshToolProps;

/** Why Reduce can't thin this body, or null when it can: it works on an imported mesh or a body after Tessellate. */
export function reduceRefusal(p: Part): string | null {
  return notMesh(p);
}

const STEP: MeshStep = {
  type: "reduce",
  title: "Reduce",
  icon: "reduce",
  row: "Mesh",
  ask: "Click a mesh",
  refusal: reduceRefusal,
  field: { id: "bc-reduce-keep", label: "Keep", unit: "%", start: 50, min: 1, max: 99 },
  help: ["Click a mesh to thin.", "Set how much to keep, then OK."],
  okTitle: "Thin the mesh",
  cancelTitle: "Leave the mesh as it is",
  after: (now, value) => (now * value) / 100,
  said: (name, value) => `Thinned ${name} to ${value}% of its triangles`,
  note: "Fewer triangles in the same shape, so a heavy mesh is lighter to work with. Open edges stay where they are. A big mesh takes a few seconds.",
};

/**
 * Reduce (#888): fewer triangles in the same shape, so a heavy mesh is lighter to work with. Loaded the first time it
 * is opened; the thinning itself runs in the kernel worker when the step is built.
 */
export function ReduceTool(props: ReduceToolProps) {
  return <MeshStepTool step={STEP} {...props} />;
}
