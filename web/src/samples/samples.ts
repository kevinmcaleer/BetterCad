import { SAMPLE_CARDS, type SampleCard } from "@bettercad/kernel/sample-list";

/**
 * The sample models (#99) the app ships in public/samples/: <id>.bcad and a <id>.png thumbnail, written by
 * `npm run build:samples`. Opening one loads it as a new, unsaved model.
 */
export type Sample = SampleCard;
const ALL: readonly Sample[] = SAMPLE_CARDS;
/** The ones on the sample cards; the hole calibration coupon opens from the Print panel. */
export const SAMPLE_LIST: readonly Sample[] = ALL.filter((s) => s.card !== false);
/** The welcome card's "More to explore", shown until there are community projects. */
export const MORE_SAMPLES: readonly Sample[] = ["pico-servo-board", "track-wheels", "fit-calibration", "hole-calibration"]
  .map((id) => ALL.find((s) => s.id === id))
  .filter((s): s is Sample => !!s);

const base = () => import.meta.env.BASE_URL ?? "./";
export const sampleUrl = (id: string) => `${base()}samples/${id}.bcad`;
export const sampleThumb = (id: string) => `${base()}samples/${id}.png`;
export const isSample = (id: string) => ALL.some((s) => s.id === id);
