import type { Frame } from "@bettercad/sketch";

/** A coil's cross-section: a round wire or a square one. */
export type CoilSection = "circle" | "square";
/** Which way it winds, looking along its axis: right-handed like a normal screw thread, or left. */
export type CoilHand = "right" | "left";

/**
 * Coil (#1073): a round or square section wound round an axis, like a spring or a thread. `frame` puts it in the world:
 * its axis runs from `origin` along `normal`, and the first turn starts out along `x`.
 */
export interface CoilSpec {
  frame: Frame;
  /** Across the coil, to the middle of the section, mm. */
  diameter: number;
  /** How many times round, which may be part of a turn. */
  turns: number;
  /** From the first turn to the last along the axis, mm. Negative winds the other way along the axis. */
  height: number;
  section: CoilSection;
  /** The section's diameter, or the square's side, mm. */
  size: number;
  hand: CoilHand;
}

/** Why a coil can't be made, or null. */
export function coilProblem(c: Pick<CoilSpec, "diameter" | "turns" | "height" | "size">): string | null {
  if (!(c.diameter > 0)) return "Give the coil a diameter more than 0 mm";
  if (!(c.turns > 0)) return "Give the coil more than 0 turns";
  if (!(c.size > 0)) return "Give the section a size more than 0 mm";
  if (c.size >= c.diameter) return "The section is as wide as the coil. Make the section smaller or the coil wider.";
  if (c.turns > 200) return "That's more than 200 turns. Use fewer.";
  // Turns that touch would make the wire run into itself.
  const pitch = Math.abs(c.height) / c.turns;
  if (c.turns > 1 && pitch < c.size)
    return `The turns overlap: they are ${round(pitch)} mm apart and the section is ${round(c.size)} mm. Make it taller or use fewer turns.`;
  return null;
}

/** How far apart the turns are along the axis, mm. */
export const coilPitch = (c: Pick<CoilSpec, "turns" | "height">): number => (c.turns > 0 ? c.height / c.turns : 0);

const round = (n: number) => Math.round(n * 100) / 100;

/** A point on the coil's centre line at `t` (0 to 1), in the world. */
export function coilPoint(c: CoilSpec, t: number): [number, number, number] {
  const { origin: o, x, normal: n } = c.frame;
  const y = cross(n, x);
  const a = (c.hand === "left" ? -1 : 1) * 2 * Math.PI * c.turns * t;
  const r = c.diameter / 2;
  const h = c.height * t;
  return [0, 1, 2].map((i) => o[i]! + r * Math.cos(a) * x[i]! + r * Math.sin(a) * y[i]! + h * n[i]!) as [number, number, number];
}

const cross = (a: readonly number[], b: readonly number[]): [number, number, number] => [
  a[1]! * b[2]! - a[2]! * b[1]!,
  a[2]! * b[0]! - a[0]! * b[2]!,
  a[0]! * b[1]! - a[1]! * b[0]!,
];
