import { useEffect, useMemo, useState } from "react";
import { Button, FeaturePanel, FeatureRow, NumberField, PanelNote } from "@bettercad/ui";
import type { BodyMesh } from "@bettercad/kernel";
import { draft } from "@bettercad/kernel/draft";

type Axis = "x" | "y" | "z";
const AXES: { id: Axis; label: string; title: string; dir: [number, number, number] }[] = [
  { id: "x", label: "X", title: "Pull along X, left to right", dir: [1, 0, 0] },
  { id: "y", label: "Y", title: "Pull along Y, front to back", dir: [0, 1, 0] },
  { id: "z", label: "Z", title: "Pull straight up, along Z", dir: [0, 0, 1] },
];

const mm2 = (v: number) => `${Math.round(v).toLocaleString("en-GB")} mm²`;

/** What the panel says about a result, in plain words. */
export function draftSummary(area: number, areas: number, whole: number, least: number, limit: number): string {
  if (!(whole > 0)) return "Nothing here to check. Show a body first.";
  if (!areas) return `Every face has at least ${limit}° of draft. The least is ${Math.round(least * 10) / 10}°.`;
  const share = Math.max(1, Math.round((area / whole) * 100));
  return `${mm2(area)} in ${areas === 1 ? "1 area" : `${areas} areas`} has under ${limit}° of draft: ${share}% of the surface. Those faces are tinted.`;
}

export interface DraftToolProps {
  /** The bodies on show, as they are drawn. */
  bodies: { id: string; mesh: BodyMesh }[];
  /** Hands the tint for each body to the view; null takes it off. */
  onValues: (values: Map<string, Float32Array> | null) => void;
  onClose: () => void;
}

/**
 * Draft analysis (#903): tints the faces of every body on show that have less than a set angle of draft to a pull
 * direction. It changes nothing. Loaded the first time it is opened; the maths is the overhang check's, on the drawn mesh.
 */
export function DraftTool({ bodies, onValues, onClose }: DraftToolProps) {
  const [axis, setAxis] = useState<Axis>("z");
  const [limit, setLimit] = useState(3);
  const result = useMemo(() => {
    const dir = AXES.find((a) => a.id === axis)!.dir;
    const values = new Map<string, Float32Array>();
    let area = 0;
    let whole = 0;
    let areas = 0;
    let least = 90;
    for (const b of bodies) {
      const r = draft(b.mesh, dir, limit);
      values.set(b.id, r.values);
      area += r.area;
      whole += r.whole;
      areas += r.areas.length;
      least = Math.min(least, r.least);
    }
    return { values, area, whole, areas, least };
  }, [bodies, axis, limit]);
  useEffect(() => {
    onValues(result.values);
    return () => onValues(null);
  }, [result, onValues]);
  return (
    <FeaturePanel title="Draft analysis" icon="draft" cancel={{ label: "Close", title: "Put the analysis away", onClick: onClose }}>
      <FeatureRow label="Pull along">
        <span role="group" aria-label="Pull along" className="bc-segmented">
          {AXES.map((a) => (
            <Button key={a.id} label={a.label} title={a.title} on={axis === a.id} onClick={() => setAxis(a.id)} />
          ))}
        </span>
      </FeatureRow>
      <NumberField id="bc-draft-angle" label="At least" unit="°" value={limit} min={0.5} max={45} onCommit={(v) => setLimit(v)} />
      <PanelNote>
        <span role="status">{draftSummary(result.area, result.areas, result.whole, result.least, limit)}</span>
      </PanelNote>
      <PanelNote>Draft is the lean of a wall away from the pull direction. A wall with none drags on the mould as the part comes out.</PanelNote>
    </FeaturePanel>
  );
}
