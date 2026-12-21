import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, Points, PointsMaterial } from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { MeshProblem, MeshProblemGroup } from "@bettercad/kernel/check";
import type { Engine } from "../viewport/engine";
import { readPalette, type ViewColour } from "../viewport/colours";

/**
 * Check geometry's problems drawn on the model (#861): open and over-shared edges as thick lines, faces at fault
 * filled, pinched corners as dots, all seen through the body. The group being looked at is drawn in the pick colour.
 */
export class CheckOverlay {
  private group = new Group();
  private made: { dispose(): void }[] = [];
  /** The two line styles, made once: the engine keeps their resolution in step with the canvas. */
  private thin = new LineMaterial({ linewidth: 3, worldUnits: false, depthTest: false, transparent: true });
  private thick = new LineMaterial({ linewidth: 5, worldUnits: false, depthTest: false, transparent: true });

  constructor(private engine: Engine) {
    engine.addOverlay(this.group);
    engine.lineMat(this.thin);
    engine.lineMat(this.thick);
  }

  show(problems: MeshProblem[], lit: MeshProblemGroup | null): void {
    this.clear();
    const palette = readPalette();
    const lines = (segs: number[], colour: ViewColour, m: LineMaterial) => {
      if (!segs.length) return;
      m.color.copy(palette[colour]);
      const g = new LineSegmentsGeometry();
      g.setPositions(segs);
      const l = new LineSegments2(g, m);
      l.renderOrder = 30;
      l.frustumCulled = false;
      this.group.add(l);
      this.made.push(g);
    };
    const fill = (mesh: number[], colour: ViewColour, opacity: number) => {
      if (!mesh.length) return;
      const m = new MeshBasicMaterial({ color: palette[colour], side: DoubleSide, depthTest: false, transparent: true, opacity });
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(mesh), 3));
      const x = new Mesh(g, m);
      x.renderOrder = 29;
      x.frustumCulled = false;
      this.group.add(x);
      this.made.push(m, g);
    };
    const dots = (points: number[], colour: ViewColour, size: number) => {
      if (!points.length) return;
      const m = new PointsMaterial({ color: palette[colour], size, sizeAttenuation: false, depthTest: false, transparent: true });
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
      const x = new Points(g, m);
      x.renderOrder = 31;
      x.frustumCulled = false;
      this.group.add(x);
      this.made.push(m, g);
    };
    const all = problems.flatMap((p) => p.groups.filter((g) => g !== lit));
    lines(
      all.flatMap((g) => g.segs ?? []),
      "danger",
      this.thin,
    );
    fill(
      all.flatMap((g) => g.mesh ?? []),
      "warn",
      0.55,
    );
    dots(
      all.flatMap((g) => g.points ?? []),
      "danger",
      9,
    );
    if (lit) {
      lines(lit.segs ?? [], "picked", this.thick);
      fill(lit.mesh ?? [], "picked", 0.8);
      dots(lit.points ?? [], "picked", 13);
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
    this.thin.dispose();
    this.thick.dispose();
    this.engine.invalidate();
  }
}
