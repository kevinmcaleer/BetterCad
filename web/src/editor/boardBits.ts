import type { ModelDoc } from "../state/document";

/**
 * The bodies that stand for the board's components (#1083). Hide them and the bare board shows, with its copper and
 * silkscreen, as the board house will make it. The board itself and a host board under it are left out.
 */
export function componentBodies(doc: Pick<ModelDoc, "features" | "electronics">, bodies: readonly { id: string }[]): string[] {
  const step = doc.features.find((f) => f.type === "board")?.id;
  const parts = doc.electronics?.parts ?? [];
  if (!step || !parts.length) return [];
  // A STEP file with several solids makes a body for each: "step/part", "step/part.1"…
  const own = (id: string) =>
    parts.some((p) => id === `${step}/${p.id}` || (id.startsWith(`${step}/${p.id}.`) && /^\d+$/.test(id.slice(step.length + p.id.length + 2))));
  return bodies.map((b) => b.id).filter(own);
}
