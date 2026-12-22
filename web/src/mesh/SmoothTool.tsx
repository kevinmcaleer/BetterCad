import { MeshStepTool, notMesh, type MeshStep, type MeshToolProps } from "./MeshStepTool";
import type { Part } from "../state/document";

export type SmoothToolProps = MeshToolProps;

/** Why Smooth can't work on this body, or null when it can: it works on an imported mesh or a body after Tessellate. */
export function smoothRefusal(p: Part): string | null {
  return notMesh(p);
}

const STEP: MeshStep = {
  type: "smooth",
  title: "Smooth",
  icon: "smooth",
  row: "Mesh",
  ask: "Click a mesh",
  refusal: smoothRefusal,
  field: { id: "bc-smooth-strength", label: "Strength", unit: "%", start: 50, min: 1, max: 100 },
  help: ["Click a mesh to smooth.", "Set the strength, then OK."],
  okTitle: "Smooth the mesh",
  cancelTitle: "Leave the mesh as it is",
  said: (name, value) => `Smoothed ${name}, strength ${value}%`,
  note: "Evens out bumps and layer lines without shrinking the part. Sharp corners soften too, so start low. Open edges stay where they are.",
};

/**
 * Smooth (#890): bumps and layer lines evened out without the part shrinking. Loaded the first time it is opened; the
 * smoothing itself runs in the kernel worker when the step is built.
 */
export function SmoothTool(props: SmoothToolProps) {
  return <MeshStepTool step={STEP} {...props} />;
}
