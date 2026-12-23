import { Group, Matrix4 } from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { EdgeRating } from "@bettercad/kernel/continuity";
import type { Engine } from "../viewport/engine";
import { readPalette, type ViewColour } from "../viewport/colours";

/** The view colour each rating is drawn in; the panel's key uses the same tokens. */
export const RATING_COLOUR: Record<EdgeRating, ViewColour> = { open: "danger", touching: "warn", tangent: "snap", curvature: "muted" };

/** Edge continuity's edges drawn over the model (#905), each in its rating's colour, seen through the bodies. */
export class ContinuityOverlay {
  private group = new Group();
  private made: { dispose(): void }[] = [];
  /** One line style a rating, made once: the engine keeps their resolution in step with the canvas. */
  private mats = Object.fromEntries(
    (Object.keys(RATING_COLOUR) as EdgeRating[]).map((r) => [
      r,
      new LineMaterial({ linewidth: r === "curvature" ? 2 : 4, worldUnits: false, depthTest: false, transparent: true }),
    ]),
  ) as Record<EdgeRating, LineMaterial>;

  constructor(private engine: Engine) {
    engine.addOverlay(this.group);
    for (const m of Object.values(this.mats)) engine.lineMat(m);
  }

  /** `lines`: for each rating, segments as x, y, z pairs in a body's own space, with the matrix that places the body. */
  show(lines: { rating: EdgeRating; segs: number[]; matrix: number[] }[]): void {
    this.clear();
    const palette = readPalette();
    for (const l of lines) {
      if (!l.segs.length) continue;
      const m = this.mats[l.rating];
      m.color.copy(palette[RATING_COLOUR[l.rating]]);
      const g = new LineSegmentsGeometry();
      g.setPositions(l.segs);
      const o = new LineSegments2(g, m);
      o.applyMatrix4(new Matrix4().fromArray(l.matrix));
      o.renderOrder = 30;
      o.frustumCulled = false;
      this.group.add(o);
      this.made.push(g);
    }
    this.engine.invalidate();
  }

  private clear(): void {
    for (const c of [...this.group.children]) this.group.remove(c);
    for (const m of this.made) m.dispose();
    this.made = [];
  }

  dispose(): void {
    this.clear();
    this.engine.removeOverlay(this.group);
    for (const m of Object.values(this.mats)) m.dispose();
    this.engine.invalidate();
  }
}
