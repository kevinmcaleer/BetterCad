import { MeshStepTool, type MeshStep, type MeshToolProps } from "./MeshStepTool";
import type { Part } from "../state/document";

export type TessellateToolProps = MeshToolProps;

/** Why Tessellate can't work on this body, or null when it can: it makes a mesh of a body that is not one yet. */
export function tessellateRefusal(p: Part): string | null {
  if (p.imported?.mesh || p.ops?.some((o) => o.op === "tessellate")) return `${p.name} is already a mesh`;
  return null;
}

const STEP: MeshStep = {
  type: "tessellate",
  title: "Tessellate",
  icon: "tessellate",
  row: "Body",
  ask: "Click a body",
  refusal: tessellateRefusal,
  field: { id: "bc-tessellate-within", label: "Within", unit: "mm", start: 0.1, min: 0.01, max: 5 },
  help: ["Click a body to make a mesh of.", "Set how close the mesh keeps to the body, then OK."],
  okTitle: "Make the body a mesh",
  cancelTitle: "Leave the body as it is",
  said: (name, value) => `Made ${name} a mesh, within ${value} mm`,
  note: "Turns the body into flat triangles that stay this close to its shape: smaller is finer and slower. After this, Smooth and Reduce work on it; fillets and other exact tools do not. The mesh follows the body when earlier steps change.",
};

/**
 * Tessellate (#896): a solid or surface turned into a mesh of flat triangles, for Smooth and Reduce to work on. Loaded
 * the first time it is opened; the meshing runs in the kernel worker when the step is built.
 */
export function TessellateTool(props: TessellateToolProps) {
  return <MeshStepTool step={STEP} {...props} />;
}
