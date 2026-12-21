/**
 * Rules that follow a part (#990, #991): a track width and a gap of their own round one part's courtyard, as KiCad's
 * `A.intersectsCourtyard('U1')` gives. Apart from the rules file reader, so Push to PCB can add them without it.
 */
import { eid, packageOf, type Board, type BoardRule, type ElectronicsDesign, type Id, type P2 } from "../model";
import { footprintBox } from "../sync";

const withRules = (b: Board, rules: BoardRule[]): Board => ({ ...b, customRules: rules });

/** A part's courtyard as an area in its own coordinates (#990), grown by `margin` mm. None for a part with no footprint. */
export function courtyardArea(d: ElectronicsDesign, part: Id, margin = 0): P2[] | undefined {
  const p = d.parts.find((x) => x.id === part);
  const pkg = p && packageOf(d, p);
  if (!pkg) return undefined;
  const b = footprintBox(pkg.footprint);
  const [x1, y1, x2, y2] = [b.x1 - margin, b.y1 - margin, b.x2 + margin, b.y2 + margin];
  return [
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2],
  ];
}

/**
 * Adds a rule round one part that moves with it (#990, #991), as KiCad's `A.intersectsCourtyard('U1')`: a track
 * width and a clearance of its own round the part's courtyard. A rule of the same name on that part is replaced.
 */
export function addPartRule(d: ElectronicsDesign, part: Id, name: string, values: { trackWidth?: number; clearance?: number }, margin = 0): ElectronicsDesign {
  const area = courtyardArea(d, part, margin);
  const b = d.board;
  if (!area || !b) return d;
  const kept = (b.customRules ?? []).filter((r) => !(r.part === part && r.name === name));
  return { ...d, board: withRules(b, [...kept, { id: eid("rule"), name, kind: "area", area, part, ...values }]) };
}

/** Pins this close together, mm, or closer, are fine pitch: the board's usual tracks and gaps do not fit between them. */
const FINE_PITCH = 0.5;
/** The gap every board house preset in presets.json makes (PCBWay and JLCPCB both list 0.15 mm). */
const FINE_GAP = 0.15;

/**
 * A fan-out rule round each fine-pitch part on the board that has none (#991): an RP2350 or RP2040 with 0.4 mm pins,
 * a USB-C socket with 0.5 mm ones. Its tracks are the narrowest the board's rules allow and its gap 0.15 mm, so tracks
 * neck down to leave the pins and widen once clear, as a KiCad `intersectsCourtyard` rule does. Returns a new design.
 */
export function addFanOutRules(d: ElectronicsDesign): ElectronicsDesign {
  const b = d.board;
  if (!b) return d;
  let next = d;
  for (const at of b.placements) {
    if (b.customRules?.some((r) => r.part === at.part)) continue;
    const part = d.parts.find((p) => p.id === at.part);
    const pads = (part && packageOf(d, part)?.footprint.pads) ?? [];
    let pitch = Infinity;
    for (let i = 0; i < pads.length; i += 1)
      for (let j = i + 1; j < pads.length; j += 1)
        if (pads[i]!.number !== pads[j]!.number) pitch = Math.min(pitch, Math.hypot(pads[i]!.x - pads[j]!.x, pads[i]!.y - pads[j]!.y));
    if (pitch > FINE_PITCH + 1e-6) continue;
    const r = b.rules;
    next = addPartRule(next, at.part, `${part!.ref} fan-out`, { trackWidth: r.minTrackWidth, clearance: Math.min(r.clearance, FINE_GAP) }, 1);
  }
  return next;
}
