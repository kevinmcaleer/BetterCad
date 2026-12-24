import { SketchIndex, angleOf, ellipseGeo, sampleArc, sampleEllipse, sampleSpline, splineGeo, sub, type Sketch, type Vec2 } from "@bettercad/sketch";
import type { ScreenPoint } from "../viewport/engine";

/** The points along a sketch's line, arc or circle, for drawing it and finding it under the pointer. */
export function curvePoints(sk: Sketch, id: string): Vec2[] | null {
  const idx = new SketchIndex(sk);
  const e = idx.get(id);
  if (e?.kind === "line") return [idx.xy(e.a), idx.xy(e.b)];
  if (e?.kind === "circle") return sampleArc(idx.xy(e.c), e.r, 0, 2 * Math.PI, 72);
  if (e?.kind === "ellipse") return sampleEllipse(ellipseGeo(idx, e));
  if (e?.kind === "spline") return sampleSpline(splineGeo(idx, e));
  if (e?.kind === "arc") {
    const c = idx.xy(e.c);
    return sampleArc(c, e.r, angleOf(sub(idx.xy(e.a), c)), angleOf(sub(idx.xy(e.b), c)));
  }
  return null;
}

/** How far a screen point is from a screen polyline, px. */
export function toPolyline(p: ScreenPoint, pts: ScreenPoint[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y));
  }
  return best;
}
