import { realParts } from "../edit";
import type { ElectronicsDesign, Id } from "../model";
import { byRef } from "../nets";
import { commonFor, type CommonPart } from "./commonParts";
import { ownSupplier, setSupplier } from "./parts";

/**
 * Common parts with their LCSC numbers (#661): the everyday resistors, capacitors and LEDs a board house keeps loaded. The
 * list is data, read from each part's own page, with the day it was read. A number is only ever offered for a part
 * whose kind, value and package all match, and only where the part has none: a wrong number orders the wrong part.
 */
export { COMMON_CHECKED, COMMON_PARTS, commonFor, type CommonPart } from "./commonParts";

export interface CommonMatch {
  part: Id;
  ref: string;
  common: CommonPart;
}

/**
 * The parts whose number is a common part's (#937): no number of their own, their package's or their component's,
 * and a common part that matches. The parts list and the order use that number as a suggestion; these are the parts
 * to tell the user about. In name order.
 */
export function commonMatches(d: ElectronicsDesign): CommonMatch[] {
  return realParts(d)
    .sort((a, b) => byRef(a.ref, b.ref))
    .flatMap((p) => {
      const own = ownSupplier(d, p);
      const common = own.lcsc || own.mpn || own.manufacturer ? undefined : commonFor(d, p);
      return common ? [{ part: p.id, ref: p.ref, common }] : [];
    });
}

/** Makes every suggested common part the part's own, so it stays if the list changes. Parts with a number are left alone. */
export function fillCommon(d: ElectronicsDesign): ElectronicsDesign {
  return commonMatches(d).reduce((next, m) => setSupplier(next, [m.part], { lcsc: m.common.lcsc, mpn: m.common.mpn, manufacturer: m.common.manufacturer }), d);
}
