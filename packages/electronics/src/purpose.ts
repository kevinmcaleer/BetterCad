/**
 * WHAT EACH PART IS FOR, AND WHETHER THE BOARD DOES WHAT WAS ASKED
 * =============================================================================
 *
 * Kev (2026-12-22): to make a board Ask AI builds easy to check, every part says what it is there for, the request is
 * ticked off need by need against the parts and nets that deliver it, and a few plain design checks catch what a
 * beginner's board most often gets wrong. The words are kept in the design (`Part.note`, `PlacedBlock.notes`,
 * `ElectronicsDesign.brief`), so a datasheet for the board can print them too.
 *
 * Pure: every function reads a design and returns words or a new design.
 */
import type { BriefNeed, ElectronicsDesign, Id, Part } from "./model";
import { netlist } from "./nets";

/** A part's line in the parts list. */
export interface PartLine {
  id: Id;
  ref: string;
  value: string;
  /** The component's name ("AMS1117-3.3"). */
  name: string;
  /** The block it came in, as "REG1 (3.3 V regulator)". */
  block?: string;
  /** What it is there for. None: nobody said. */
  purpose?: string;
  /** The nets its pins are on, ground last. */
  nets: string[];
}

/** Parts that are real parts: on a sheet and not a supply symbol. */
export function realParts(d: ElectronicsDesign): Part[] {
  const onSheet = new Set(d.sheets.flatMap((s) => s.symbols.map((x) => x.part)));
  return d.parts.filter((p) => onSheet.has(p.id) && !d.defs[p.def]?.symbol.power);
}

/** Each block's parts, by part id: the block's tag and name, and its note on the part. */
function blockParts(d: ElectronicsDesign): Map<Id, { tag: string; name: string; note?: string; group: Id }> {
  const out = new Map<Id, { tag: string; name: string; note?: string; group: Id }>();
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? []) {
      if (!g.block) continue;
      const members = new Set(g.members);
      for (const s of sheet.symbols) if (members.has(s.id)) out.set(s.part, { tag: g.block.tag, name: g.name, note: g.block.notes?.[s.part], group: g.id });
    }
  return out;
}

const GROUND = /^(gnd|0v|vss|agnd|dgnd)$/i;

/** Every real part with what it is for and the nets it is on, in reference order. */
export function partLines(d: ElectronicsDesign): PartLine[] {
  const nl = netlist(d);
  const blocks = blockParts(d);
  return realParts(d)
    .map((p) => {
      const b = blocks.get(p.id);
      const nets = [...new Set(nl.nets.filter((n) => n.pins.some((x) => x.part === p.id)).map((n) => n.name))].sort(
        (x, y) => Number(GROUND.test(x)) - Number(GROUND.test(y)) || x.localeCompare(y),
      );
      const purpose = (b?.note ?? p.note)?.trim();
      return {
        id: p.id,
        ref: p.ref,
        value: p.value,
        name: d.defs[p.def]?.name ?? p.value,
        ...(b ? { block: `${b.tag} (${b.name})` } : {}),
        ...(purpose ? { purpose } : {}),
        nets,
      };
    })
    .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
}

/** Sets what a part is for. */
export const setPartNote = (d: ElectronicsDesign, part: Id, note: string): ElectronicsDesign => ({
  ...d,
  parts: d.parts.map((p) => (p.id === part ? { ...p, note: note.trim() } : p)),
});

// ---------------------------------------------------------------- plain design checks

export interface IntentFinding {
  id: "no-purpose" | "led-resistor" | "reverse-battery" | "decoupling";
  parts: Id[];
  text: string;
  fix: string;
}

const isLed = (d: ElectronicsDesign, p: Part) => {
  const def = d.defs[p.def];
  return (
    !!def && (/\bled\b/i.test(def.name) || (def.keywords ?? []).some((k) => k.toLowerCase() === "led")) && def.symbol.pins.filter((x) => !x.hidden).length === 2
  );
};
const isResistor = (d: ElectronicsDesign, p: Part) => d.defs[p.def]?.prefix === "R";
const isCapacitor = (d: ElectronicsDesign, p: Part) => d.defs[p.def]?.prefix === "C";
/** A module or connector brings its own capacitors, or none are needed. */
const bringsOwn = (d: ElectronicsDesign, p: Part) => /pico|module|arduino|raspberry|header|connector|socket/i.test(d.defs[p.def]?.name ?? "");
const isBattery = (d: ElectronicsDesign, p: Part) => {
  const def = d.defs[p.def];
  return !!def && def.prefix.startsWith("J") && (/batter|lipo|cell/i.test(def.name) || (def.keywords ?? []).some((k) => /batter|lipo/i.test(k)));
};

/**
 * What a beginner's board most often gets wrong that the rules check doesn't look for: a part nobody gave a reason
 * for, an LED with nothing to limit its current, a battery with nothing to stop it going in backwards, and a chip
 * with no capacitor on its supply. A block's own parts follow their datasheet, so only loose parts are checked for
 * the last.
 */
export function intentChecks(d: ElectronicsDesign): IntentFinding[] {
  const out: IntentFinding[] = [];
  const parts = realParts(d);
  const nl = netlist(d);
  const blocks = blockParts(d);
  const byId = new Map(d.parts.map((p) => [p.id, p]));
  const netsOf = (id: Id) => nl.nets.filter((n) => n.pins.some((x) => x.part === id));
  const lines = new Map(partLines(d).map((l) => [l.id, l]));

  const unsaid = parts.filter((p) => !lines.get(p.id)?.purpose);
  if (unsaid.length)
    out.push({
      id: "no-purpose",
      parts: unsaid.map((p) => p.id),
      text: `Nobody has said what ${unsaid.map((p) => p.ref).join(", ")} ${unsaid.length === 1 ? "is" : "are"} for.`,
      fix: "Say what each is for, or take it out if nothing needs it.",
    });

  for (const led of parts.filter((p) => isLed(d, p))) {
    const limited = netsOf(led.id).some((n) => n.pins.some((x) => x.part !== led.id && isResistor(d, byId.get(x.part)!)));
    if (!limited)
      out.push({
        id: "led-resistor",
        parts: [led.id],
        text: `${led.ref} is an LED with no resistor in series, so nothing limits its current and it can burn out.`,
        fix: "Put a resistor (330 Ω to 1 kΩ) between it and the pin or supply that drives it.",
      });
  }

  const batteries = parts.filter((p) => isBattery(d, p) || blocks.get(p.id)?.name.match(/batter/i));
  const guarded = [...blocks.values()].some((b) => /reverse/i.test(b.name)) || parts.some((p) => /reverse|polarity/i.test(lines.get(p.id)?.purpose ?? ""));
  if (batteries.length && !guarded)
    out.push({
      id: "reverse-battery",
      parts: batteries.map((p) => p.id),
      text: `Nothing protects the board if the battery on ${batteries.map((p) => p.ref).join(", ")} is plugged in backwards. Battery leads are often wired either way round.`,
      fix: "Put the Reverse battery protection block between the battery and the rest of the board.",
    });

  for (const chip of parts.filter((p) => d.defs[p.def]?.prefix === "U" && !blocks.has(p.id) && !bringsOwn(d, p))) {
    const supplies = nl.nets.filter((n) => !GROUND.test(n.name) && n.pins.some((x) => x.part === chip.id && x.type === "power_in"));
    if (supplies.length && !supplies.some((n) => n.pins.some((x) => isCapacitor(d, byId.get(x.part)!))))
      out.push({
        id: "decoupling",
        parts: [chip.id],
        text: `${chip.ref} has no capacitor on its supply (${supplies.map((n) => n.name).join(", ")}), so it may reset or misbehave when the supply dips.`,
        fix: "Put a 100 nF capacitor from its supply pin to ground, close to the chip.",
      });
  }
  return out;
}

// ---------------------------------------------------------------- ticking off the request

/** How a need stands: delivered, nothing delivers it yet, or a part that delivered it is gone or joined to nothing. */
export type NeedState = "met" | "missing" | "broken";

export function needState(d: ElectronicsDesign, need: BriefNeed): NeedState {
  if (!need.parts.length) return "missing";
  const nl = netlist(d);
  const live = new Set(realParts(d).map((p) => p.id));
  for (const id of need.parts) {
    if (!live.has(id)) return "broken";
    const joined = nl.nets.some((n) => n.pins.some((x) => x.part === id) && (n.named || n.pins.some((x) => x.part !== id)));
    if (!joined) return "broken";
  }
  const names = new Set(nl.nets.flatMap((n) => n.names.concat(n.name)));
  if ((need.nets ?? []).some((n) => !names.has(n))) return "broken";
  return "met";
}

/** A need as the AI gives it: parts and blocks by name (R7, MD1). */
export interface NeedInput {
  need: string;
  parts?: string[];
  nets?: string[];
  how?: string;
}

/**
 * Sets the design's brief from the request and the AI's list of needs. Names a part by its reference or a block by
 * its tag (which means all its parts). Throws on a name that is neither, so the AI can correct it.
 */
export function tickOff(d: ElectronicsDesign, asked: string, needs: NeedInput[]): ElectronicsDesign {
  const parts = realParts(d);
  const blocks = blockParts(d);
  const resolve = (name: string): Id[] => {
    const n = name.trim().toLowerCase();
    const part = parts.find((p) => p.ref.toLowerCase() === n);
    if (part) return [part.id];
    const inBlock = [...blocks.entries()].filter(([, b]) => b.tag.toLowerCase() === n).map(([id]) => id);
    if (inBlock.length) return inBlock;
    throw new Error(`There is no part or block called ${name}.`);
  };
  const list: BriefNeed[] = needs
    .filter((x) => x.need?.trim())
    .map((x) => {
      const ids = [...new Set((x.parts ?? []).flatMap(resolve))];
      const nets = (x.nets ?? []).map((n) => n.trim()).filter(Boolean);
      return { text: x.need.trim(), parts: ids, ...(nets.length ? { nets } : {}), ...(x.how?.trim() ? { how: x.how.trim() } : {}) };
    });
  return { ...d, brief: { asked: asked.trim(), needs: list, ...(d.brief?.review ? { review: d.brief.review } : {}) } };
}

/** Refs of a need's parts, with a block's parts named by the block's tag. */
export function needParts(d: ElectronicsDesign, need: BriefNeed): string[] {
  const blocks = blockParts(d);
  const refs = new Map(d.parts.map((p) => [p.id, p.ref]));
  const out: string[] = [];
  const tagsDone = new Set<string>();
  for (const id of need.parts) {
    const b = blocks.get(id);
    const all = b && [...blocks.entries()].filter(([, x]) => x.group === b.group).map(([pid]) => pid);
    if (b && all && all.every((x) => need.parts.includes(x))) {
      if (!tagsDone.has(b.tag)) out.push(b.tag);
      tagsDone.add(b.tag);
    } else out.push(refs.get(id) ?? "a removed part");
  }
  return out;
}

// ---------------------------------------------------------------- in words

/** The parts list in words: what each part is for and what it is joined to. */
export function partsInWords(d: ElectronicsDesign): string {
  const lines = partLines(d);
  if (!lines.length) return "There are no parts yet.";
  return lines
    .map(
      (l) =>
        `${l.ref} ${l.name}${l.value && l.value !== l.name ? ` ${l.value}` : ""}${l.block ? `, in ${l.block}` : ""}: ${l.purpose ?? "NO REASON GIVEN"}. Nets: ${l.nets.join(", ") || "none"}.`,
    )
    .join("\n");
}

/**
 * The finished circuit as a second reader sees it: each part and block by name and value, and every net with the
 * pins on it. Nobody's reasons, so the reader judges from the circuit alone.
 */
export function circuitForReview(d: ElectronicsDesign): string {
  const nl = netlist(d);
  const parts = partLines(d)
    .map((l) => `${l.ref}: ${l.name}${l.value && l.value !== l.name ? `, ${l.value}` : ""}${l.block ? `, part of block ${l.block}` : ""}`)
    .join("\n");
  const nets = nl.nets
    .filter((n) => n.pins.length)
    .map((n) => `${n.name}: ${n.pins.map((p) => `${p.ref}.${p.name && p.name !== "~" ? p.name : p.pin}`).join(", ")}`)
    .join("\n");
  const board = d.board
    ? `\nBoard: ${d.board.outline.length ? "outline set" : "no outline"}${d.board.standard ? `, built to plug into a host (${d.board.standard.id})` : ""}.`
    : "";
  return `Parts:\n${parts || "none"}\n\nNets (pins on each):\n${nets || "none"}${board}`;
}
