import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { FeaturePanel, FeatureRow, NumberField, PanelNote } from "@bettercad/ui";
import type { BodyMesh } from "@bettercad/kernel";
import { continuity, type EdgeRating } from "@bettercad/kernel/continuity";
import type { View3DHandle } from "../viewport/View3D";
import { ContinuityOverlay } from "./overlay";

const RATINGS: { id: EdgeRating; label: string; title: string }[] = [
  { id: "open", label: "Open", title: "A face on one side only: the skin has a gap here" },
  { id: "touching", label: "Touching", title: "The two faces meet at an angle: an edge you can feel" },
  { id: "tangent", label: "Tangent", title: "The faces meet smoothly, but one curves more than the other" },
  { id: "curvature", label: "Curvature", title: "The curve carries across the edge: you cannot tell where it is" },
];

const edges = (n: number) => (n === 1 ? "1 edge" : `${n.toLocaleString("en-GB")} edges`);

/** What the panel says about a result, in plain words. */
export function continuitySummary(counts: Record<EdgeRating, number> | null, skipped: number, sharpest: number): string {
  if (!counts)
    return skipped ? "An imported mesh has no edges of its own to rate. Zebra stripes show how it flows." : "Nothing here to check. Show a body first.";
  const total = counts.open + counts.touching + counts.tangent + counts.curvature;
  if (!total) return "This body has no edges between faces.";
  const parts: string[] = [];
  if (counts.open) parts.push(`${edges(counts.open)} open`);
  if (counts.touching) parts.push(`${edges(counts.touching)} where faces meet at a kink, the sharpest at ${Math.round(sharpest * 10) / 10}°`);
  if (!parts.length) return total === 1 ? "The edge is smooth: its faces meet with no kink." : `All ${edges(total)} are smooth: the faces meet with no kink.`;
  const smooth = total - counts.open - counts.touching;
  return `${parts.join(", and ")}.${smooth ? ` The other ${edges(smooth)} ${smooth === 1 ? "is" : "are"} smooth.` : ""}`;
}

export interface ContinuityToolProps {
  /** The bodies on show, as they are drawn. */
  bodies: { id: string; mesh: BodyMesh }[];
  view: RefObject<View3DHandle>;
  onClose: () => void;
}

/**
 * Edge continuity (#905): rates every edge of the bodies on show by how its two faces meet, and draws each in its
 * rating's colour. It changes nothing. Loaded the first time it is opened; the maths runs on the drawn mesh.
 */
export function ContinuityTool({ bodies, view, onClose }: ContinuityToolProps) {
  const [angle, setAngle] = useState(1);
  const [match, setMatch] = useState(15);
  const result = useMemo(() => {
    const counts: Record<EdgeRating, number> = { open: 0, touching: 0, tangent: 0, curvature: 0 };
    const lines: { body: string; rating: EdgeRating; segs: number[] }[] = [];
    let rated = 0;
    let skipped = 0;
    let sharpest = 0;
    for (const b of bodies) {
      const r = continuity(b.mesh, { angle, curvature: match / 100 });
      if (!r) {
        skipped++;
        continue;
      }
      rated++;
      const by: Record<EdgeRating, number[]> = { open: [], touching: [], tangent: [], curvature: [] };
      for (const e of r.edges) {
        counts[e.rating]++;
        if (e.rating === "touching" && e.angle > sharpest) sharpest = e.angle;
        for (let i = b.mesh.edgeSegs[e.edge]! * 6; i < b.mesh.edgeSegs[e.edge + 1]! * 6; i++) by[e.rating].push(b.mesh.edgePositions[i]!);
      }
      for (const rating of Object.keys(by) as EdgeRating[]) lines.push({ body: b.id, rating, segs: by[rating] });
    }
    return { counts: rated ? counts : null, lines, skipped, sharpest };
  }, [bodies, angle, match]);

  const overlay = useRef<ContinuityOverlay | null>(null);
  useEffect(() => {
    const eng = view.current?.engine();
    if (!eng) return;
    const o = new ContinuityOverlay(eng);
    overlay.current = o;
    return () => {
      o.dispose();
      overlay.current = null;
    };
  }, [view]);
  useEffect(() => {
    const eng = view.current?.engine();
    if (!eng) return;
    overlay.current?.show(
      result.lines.flatMap((l) => {
        const placed = eng.bodyMesh(l.body);
        return placed ? [{ rating: l.rating, segs: l.segs, matrix: placed.matrix }] : [];
      }),
    );
  }, [result, view]);

  return (
    <FeaturePanel title="Edge continuity" icon="continuity" cancel={{ label: "Close", title: "Put the check away", onClick: onClose }}>
      {RATINGS.map((r) => (
        <FeatureRow key={r.id} label={r.label}>
          <span title={r.title}>
            <span className="bc-edge-key" data-rating={r.id} aria-hidden="true" />
            {result.counts ? edges(result.counts[r.id]) : "None"}
          </span>
        </FeatureRow>
      ))}
      <NumberField id="bc-continuity-angle" label="Kink over" unit="°" value={angle} min={0.1} max={30} onCommit={(v) => setAngle(v)} />
      <NumberField id="bc-continuity-match" label="Curve within" unit="%" value={match} min={1} max={100} onCommit={(v) => setMatch(v)} />
      <PanelNote>
        <span role="status">{continuitySummary(result.counts, result.skipped, result.sharpest)}</span>
      </PanelNote>
      <PanelNote>
        Each edge is drawn in its colour. Faces that turn more than the kink angle only touch; smooth ones are tangent, or curvature when both sides curve
        alike.
      </PanelNote>
    </FeaturePanel>
  );
}
