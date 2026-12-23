/**
 * Draft analysis (#903): which of a body's faces are too steep to a pull direction to come out of a mould, or to
 * print without dragging. The overhang check from another side, on the same triangle maths (`print/checks.ts`).
 * Pure maths on the drawn mesh, so it runs on the main thread, loaded with the tool.
 */
import { group, tri, type CheckMesh, type CheckResult } from "../print/checks";

export interface DraftResult extends CheckResult {
  /** The whole skin's area, mm², to say what share of it is flagged. */
  whole: number;
  /** The least draft found on any face, degrees: 0 is a wall that runs along the pull direction. */
  least: number;
}

/**
 * Faces whose draft is under `limit` degrees. A face's draft is the angle between it and the pull direction: 90° for a
 * face square to the pull, 0° for a wall that runs along it. Which way the face looks does not matter, since the two
 * halves of a mould pull opposite ways. `direction` need not be a unit vector.
 */
export function draft(m: CheckMesh, direction: [number, number, number], limit = 3): DraftResult {
  const len = Math.hypot(direction[0], direction[1], direction[2]);
  const values = new Float32Array(m.positions.length / 3);
  if (!(len > 0) || !(limit > 0)) return { values, areas: [], area: 0, whole: 0, least: 90 };
  const d = [direction[0] / len, direction[1] / len, direction[2] / len];
  const flagged: number[] = [];
  let total = 0;
  let whole = 0;
  let least = 90;
  for (let t = 0; t < m.indices.length / 3; t++) {
    const { n, area } = tri(m, t);
    if (!(area > 0)) continue;
    whole += area;
    const angle = (Math.asin(Math.min(1, Math.abs(n[0] * d[0]! + n[1] * d[1]! + n[2] * d[2]!))) * 180) / Math.PI;
    if (angle < least) least = angle;
    if (angle >= limit - 1e-6) continue;
    // Steeper is worse: a wall dead along the pull is tinted strongest.
    const v = 0.35 + 0.65 * (1 - angle / limit);
    for (let k = 0; k < 3; k++) {
      const i = m.indices[t * 3 + k]!;
      values[i] = Math.max(values[i]!, v);
    }
    flagged.push(t);
    total += area;
  }
  return { values, areas: group(m, flagged), area: total, whole, least };
}
