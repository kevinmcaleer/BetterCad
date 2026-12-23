import { useEffect, useMemo, useState } from "react";
import { Button, FeaturePanel, FeatureRow, NumberField, PanelNote } from "@bettercad/ui";
import type { BodyMesh } from "@bettercad/kernel";
import { curvature, type CurvatureKind } from "@bettercad/kernel/curvature";

const KINDS: { id: CurvatureKind; label: string; title: string }[] = [
  { id: "largest", label: "Max", title: "The tighter of the two ways the surface curves at each point" },
  { id: "mean", label: "Mean", title: "The average of the two ways the surface curves" },
  { id: "gaussian", label: "Gauss", title: "Both ways multiplied: nothing where the surface is straight one way, like a tube" },
];

const mm = (v: number) => `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} mm`;
const mm2 = (v: number) => `${Math.round(v).toLocaleString("en-GB")} mm²`;

/** What the panel says about a result, in plain words. */
export function curvatureSummary(area: number, areas: number, whole: number, tightest: number, radius: number): string {
  if (!(whole > 0)) return "Nothing here to check. Show a body first.";
  if (!Number.isFinite(tightest)) return "Nothing here curves: every face is flat.";
  if (!areas) return `Nothing curves tighter than ${mm(radius)}. The tightest curve is about ${mm(tightest)} in radius.`;
  const share = Math.max(1, Math.round((area / whole) * 100));
  return `${mm2(area)} in ${areas === 1 ? "1 area" : `${areas} areas`} curves tighter than ${mm(radius)}: ${share}% of the surface. The tightest is about ${mm(tightest)} in radius.`;
}

export interface CurvatureToolProps {
  /** The bodies on show, as they are drawn. */
  bodies: { id: string; mesh: BodyMesh }[];
  /** Hands the tint for each body to the view; null takes it off. */
  onValues: (values: Map<string, Float32Array> | null) => void;
  onClose: () => void;
}

/**
 * Curvature map (#902): tints every body on show by how tightly it curves, strongest where it curves tighter than a
 * radius you set. It changes nothing. Loaded the first time it is opened; the maths runs on the drawn mesh.
 */
export function CurvatureTool({ bodies, onValues, onClose }: CurvatureToolProps) {
  const [kind, setKind] = useState<CurvatureKind>("largest");
  const [radius, setRadius] = useState(2);
  const result = useMemo(() => {
    const values = new Map<string, Float32Array>();
    let area = 0;
    let whole = 0;
    let areas = 0;
    let tightest = Infinity;
    for (const b of bodies) {
      const r = curvature(b.mesh, radius, kind);
      values.set(b.id, r.values);
      area += r.area;
      whole += r.whole;
      areas += r.areas.length;
      tightest = Math.min(tightest, r.tightest);
    }
    return { values, area, whole, areas, tightest };
  }, [bodies, radius, kind]);
  useEffect(() => {
    onValues(result.values);
    return () => onValues(null);
  }, [result, onValues]);
  return (
    <FeaturePanel title="Curvature map" icon="curvature" cancel={{ label: "Close", title: "Put the map away", onClick: onClose }}>
      <FeatureRow label="Show">
        <span role="group" aria-label="Show" className="bc-segmented">
          {KINDS.map((k) => (
            <Button key={k.id} label={k.label} title={k.title} on={kind === k.id} onClick={() => setKind(k.id)} />
          ))}
        </span>
      </FeatureRow>
      <NumberField id="bc-curvature-radius" label="Tighter than" unit="mm" value={radius} min={0.1} max={1000} onCommit={(v) => setRadius(v)} />
      <PanelNote>
        <span role="status">{curvatureSummary(result.area, result.areas, result.whole, result.tightest, radius)}</span>
      </PanelNote>
      <PanelNote>
        The stronger the tint, the tighter the curve. Set the radius to your cutter or nozzle to see where it cannot follow. Edges are not counted.
      </PanelNote>
    </FeaturePanel>
  );
}
