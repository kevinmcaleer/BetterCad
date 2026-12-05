/** Below this, in mm, a model counts as on the floor: an STL's rounding never moves it. */
const SLACK = 0.001;

/**
 * How far the model's lowest point is above the floor (Z = 0), in mm, from each part's lowest point: negative when
 * it hangs under the floor, 0 when it already rests on it, null when no part is showing.
 */
export function floorGap(lows: readonly (number | null)[]): number | null {
  let low = Infinity;
  for (const z of lows) if (z !== null && Number.isFinite(z) && z < low) low = z;
  if (low === Infinity) return null;
  return Math.abs(low) < SLACK ? 0 : low;
}
