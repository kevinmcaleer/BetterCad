import { MeshStepTool, notMesh, type MeshStep, type MeshToolProps } from "./MeshStepTool";
import type { Part } from "../state/document";

export type RemeshToolProps = MeshToolProps;

/** Why Remesh can't rebuild this body, or null when it can: it works on an imported mesh or a body after Tessellate. */
export function remeshRefusal(p: Part): string | null {
  return notMesh(p);
}

const STEP: MeshStep = {
  type: "remesh",
  title: "Remesh",
  icon: "remesh",
  row: "Mesh",
  ask: "Click a mesh",
  refusal: remeshRefusal,
  field: { id: "bc-remesh-edge", label: "Edge", unit: "mm", start: 2, min: 0.1, max: 50 },
  help: ["Click a mesh to rebuild.", "Set how long the edges should be, then OK."],
  okTitle: "Rebuild the mesh",
  cancelTitle: "Leave the mesh as it is",
  said: (name, value) => `Rebuilt ${name} in even triangles, edges about ${value} mm`,
  note: "Rebuilds the mesh in even triangles with edges about this long: shorter is finer and slower. Sharp edges and open edges keep their line. Do this before Smooth on a mesh of long thin triangles. A fine mesh can take a minute.",
};

/**
 * Remesh (#889): a mesh's triangles rebuilt at one edge length. Loaded the first time it is opened; the rebuilding
 * runs in the kernel worker when the step is built.
 */
export function RemeshTool(props: RemeshToolProps) {
  return <MeshStepTool step={STEP} {...props} />;
}
