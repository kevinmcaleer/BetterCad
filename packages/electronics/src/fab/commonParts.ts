import { tidyValue } from "../edit";
import { packageOf, type ElectronicsDesign, type Part } from "../model";
import data from "./common.json";

export interface CommonPart {
  /** The reference prefix of the kind of part: R or C. */
  prefix: string;
  /** The value as BetterCad writes it: "10 kΩ", "100 nF". */
  value: string;
  /** The package's size code: "0603". */
  package: string;
  lcsc: string;
  mpn: string;
  manufacturer: string;
  /** What the value does not say: tolerance, power or voltage, dielectric. */
  spec: string;
  /** The board house's library type when it was read. */
  type: string;
  source: string;
  /** The day this row was read, where it is not the list's own day. */
  read?: string;
}

export const COMMON_PARTS: readonly CommonPart[] = data.parts;
/** The day the list was read from the supplier's pages. */
export const COMMON_CHECKED: string = data.checked;

/**
 * A package's size code, from the footprint's name: "R_0603_1608Metric" is "0603", and a radial can is its width and
 * lead spacing, "CP_Radial_D8.0mm_P3.50mm" is "D8.0mm_P3.50mm".
 */
const sizeOf = (footprint: string): string | undefined =>
  /(?:^|[_ ])(\d{4})(?:[_ ]|$)/.exec(footprint)?.[1] ?? /Radial_(D[\d.]+mm_P[\d.]+mm)/.exec(footprint)?.[1];

/** The common part that is this part exactly: same kind, value and package. */
export function commonFor(d: ElectronicsDesign, part: Part): CommonPart | undefined {
  const prefix = d.defs[part.def]?.prefix ?? "";
  const size = sizeOf(packageOf(d, part)?.footprint.name ?? "");
  if (!size) return undefined;
  const value = tidyValue(part.value, prefix);
  return COMMON_PARTS.find((c) => c.prefix === prefix && c.package === size && c.value === value);
}
