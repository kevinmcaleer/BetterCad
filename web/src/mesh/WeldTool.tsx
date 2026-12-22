import { MeshStepTool, notMesh, type MeshStep, type MeshToolProps } from "./MeshStepTool";
import type { Part } from "../state/document";

export type WeldToolProps = MeshToolProps;

/** Why Weld can't work on this body, or null when it can: it works on an imported mesh or a body after Tessellate. */
export function weldRefusal(p: Part): string | null {
  return notMesh(p);
}

const STEP: MeshStep = {
  type: "weld",
  title: "Weld",
  icon: "weld",
  row: "Mesh",
  ask: "Click a mesh",
  refusal: weldRefusal,
  field: { id: "bc-weld-within", label: "Within", unit: "mm", start: 0.01, min: 0.001, max: 5 },
  help: ["Click a mesh to weld.", "Set how far apart corners may be, then OK."],
  okTitle: "Weld the mesh",
  cancelTitle: "Leave the mesh as it is",
  said: (name, value) => `Welded ${name}: corners within ${value} mm are one`,
  note: "Corners this close together become one corner, so seams that almost meet close up. Nothing moves further than this. Start small: too far and thin walls or fine detail close up too.",
};

/**
 * Weld (#865): corners within a distance of each other made one, so seams that almost meet close and the mesh can
 * become a solid. Loaded the first time it is opened; the welding runs in the kernel worker when the step is built.
 */
export function WeldTool(props: WeldToolProps) {
  return <MeshStepTool step={STEP} {...props} />;
}
