/**
 * Check results gathered by cause (#940): one line for each rule that found something, worst first, with the results
 * inside it, and a fix where one is known. Both checks use it: the schematic's rules and the board's.
 */
import { addNoConnect } from "./edit";
import type { CheckResult } from "./erc";
import type { ComponentDef, ElectronicsDesign, Id } from "./model";
import { addPullUps } from "./pullups";
import { applyChanges, type Change } from "./sync";
import { copperKey, copperOf } from "./pcb/copper";
import { plainBoard, setBoardBox } from "./pcb/resize";
import { widenForAmps } from "./pcb/robot";
import type { BuiltBlock } from "./blocks";
import { restoreStandard } from "./standards/checks";
import { addGuard, addIdBlock, addShifter, blockForFix, rehomeSignals } from "./standards/fixes";

type Result = CheckResult<string>;

/** A fix the card can make for a whole cause. "route" opens Autoroute; the others change the design in one step. */
export type FixId =
  "route" | "move-on" | "widen" | "widen-amps" | "not-connected" | "grow-board" | "pull-ups" | "put-back" | "re-home" | "add-id" | "add-shifter" | "add-guard";

export interface CheckGroup {
  rule: string;
  level: "error" | "warning";
  /** One line for the whole cause. For a single result, its own words. */
  title: string;
  /** What to do about it. */
  hint: string;
  results: Result[];
  fix?: FixId;
}

/** A cause's line when it found more than one thing. */
const MANY: Record<string, (n: number) => string> = {
  short: (n) => `Copper on two nets touches in ${n} places`,
  clearance: (n) => `Copper is too close together in ${n} places`,
  unrouted: (n) => `The board is not routed yet: ${n} nets to join`,
  behind: (n) => `The board is behind the schematic: ${n} changes`,
  edge: (n) => `Copper is too close to the edge in ${n} places`,
  "off-board": (n) => `${n} things are off the board`,
  "track-width": (n) => `${n} tracks are too narrow`,
  "hole-size": (n) => `${n} holes are too small`,
  ring: (n) => `The copper round ${n} holes is too thin`,
  "hole-near": (n) => `Holes are too close in ${n} places`,
  keepout: (n) => `${n} things are in a keep-out`,
  "layer-gone": (n) => `Copper is on a layer the board does not have in ${n} places`,
  courtyard: (n) => `Parts overlap in ${n} places`,
  "track-open": (n) => `${n} tracks end in mid air`,
  "dead-net": (n) => `Copper is left from nets that are gone: ${n} pieces`,
  "pour-empty": (n) => `${n} pours fill nothing`,
  "via-span": (n) => `${n} vias do not go right through`,
  "length-match": (n) => `${n} sets of matched nets have drifted apart`,
  "silk-size": (n) => `${n} pieces of silkscreen text are too small`,
  "silk-pad": (n) => `Silkscreen is printed over ${n} pads`,
  "track-amps": (n) => `Tracks on ${n} nets are thin for their current`,
  "cap-far": (n) => `${n} decoupling capacitors are far from their chips`,
  "connector-inside": (n) => `${n} sockets are not at the board's edge`,
  standard: (n) => `The board does not fit what it plugs into in ${n} ways`,
  "standard-advice": (n) => `${n} things would make it a better fit for what it plugs into`,
  "block-amps": (n) => `${n} supplies are asked for more current than they give`,
  "pwm-pin": (n) => `${n} motor or servo signals are on pins that cannot pulse`,
  "pin-open": (n) => `${n} pins are not connected`,
  "output-clash": (n) => `Outputs clash on ${n} nets`,
  "pin-conflict": (n) => `Pins that should not meet share ${n} nets`,
  "input-undriven": (n) => `${n} inputs have nothing driving them`,
  "ref-duplicate": (n) => `${n} names are used twice`,
  "no-footprint": (n) => `${n} parts have no footprint`,
  "block-point-open": (n) => `${n} block points need joining`,
  "block-volts": (n) => `${n} blocks get the wrong voltage`,
  "block-two-outputs": (n) => `Power outputs are joined in ${n} places`,
  "i2c-pullups": (n) => `${n} I2C buses have no pull-ups, or too many`,
  "i2c-address": (n) => `${n} I2C addresses are used twice`,
  "power-undriven": (n) => `${n} power pins have no power source`,
  "wire-open": (n) => `${n} wires end in mid air`,
  "net-one-pin": (n) => `${n} nets have only one pin`,
  "label-once": (n) => `${n} labels are used once`,
  "net-two-names": (n) => `${n} nets have two names`,
};

/** The fix for a cause, and what its button says. */
export const FIXES: Record<FixId, { label: string; title: string; step: string }> = {
  route: { label: "Route it for me", title: "Open Autoroute, which lays the tracks for you", step: "" },
  "move-on": { label: "Move onto the board", title: "Put these parts in clear space on the board", step: "Move parts onto the board" },
  widen: { label: "Widen them", title: "Make each track as wide as the rules' narrowest", step: "Widen narrow tracks" },
  "widen-amps": { label: "Widen them", title: "Make each track as wide as its current needs, where there is room", step: "Widen tracks for their current" },
  "put-back": {
    label: "Put it back",
    title: "Move the outline, connector and holes back where the standard has them, and lock them",
    step: "Put the board back to its standard",
  },
  "re-home": {
    label: "Move to a pin that can",
    title: "Move each of these signals to a free pin of the host board that can do the job",
    step: "Move signals to pins that can do the job",
  },
  "add-shifter": {
    label: "Add a level shifter",
    title: "Put the I2C level shifter block between this block and the host board, and wire both sides",
    step: "Add an I2C level shifter",
  },
  "add-guard": {
    label: "Add the protection",
    title: "Put the HAT power protection block between your supply and the Pi's 5 V pins",
    step: "Add the HAT power protection",
  },
  "add-id": { label: "Add the ID memory", title: "Add the HAT ID memory block and join it to the two ID pins", step: "Add the HAT ID memory" },
  "not-connected": {
    label: "Mark not connected",
    title: "Mark every one of these pins Not connected. Only for pins you are leaving open on purpose",
    step: "Mark pins not connected",
  },
  "grow-board": { label: "Grow the board", title: "Make the board a little bigger, so this copper clears its edge", step: "Grow the board" },
  "pull-ups": { label: "Add pull-ups", title: "Add a 4.7 kΩ resistor from each line to 3.3 V", step: "Add I2C pull-ups" },
};

const fixOf = (rule: string, results: Result[]): FixId | undefined =>
  rule === "unrouted"
    ? "route"
    : rule === "off-board" && results.some((r) => r.parts.length)
      ? "move-on"
      : rule === "track-width" && results.some((r) => /^A track /.test(r.text))
        ? "widen"
        : rule === "track-amps"
          ? "widen-amps"
          : rule === "pin-open"
            ? "not-connected"
            : rule === "edge"
              ? "grow-board"
              : rule === "i2c-pullups" && results.some((r) => r.key.startsWith(NONE))
                ? "pull-ups"
                : rule === "standard" && results.some((r) => /:moved:/.test(r.key))
                  ? "put-back"
                  : rule === "standard" && results.some((r) => r.key.startsWith(JOB))
                    ? "re-home"
                    : rule === "standard" && results.some((r) => r.key.startsWith(VOLTS))
                      ? "add-shifter"
                      : rule === "standard" && results.some((r) => r.key.startsWith(FEED))
                        ? "add-guard"
                        : rule === "standard-advice" && results.some((r) => r.key === "standard-advice:id")
                          ? "add-id"
                          : undefined;

/** How a signal on a host pin that cannot do its job is keyed, before the block and the point. */
const JOB = "standard:job:";
/** A block wired straight to a host of another voltage, and a supply feeding the host unprotected. */
const VOLTS = "standard:volts:";
const FEED = "standard:feed:";
/** How an I2C line with no pull-up is keyed, before the line's name. */
const NONE = "i2c-pullups:none|";

/**
 * Results that are not waived, one group for each rule, errors first and in the order the rules came. `label` gives a
 * rule's name for a rule this file has no line for.
 */
export function groupChecks(results: Result[], label: (rule: string) => string = (r) => r): CheckGroup[] {
  const by = new Map<string, Result[]>();
  for (const r of results) {
    if (r.waived !== undefined) continue;
    const list = by.get(r.rule);
    if (list) list.push(r);
    else by.set(r.rule, [r]);
  }
  const groups = [...by].map(([rule, list]): CheckGroup => {
    const one = list[0]!;
    const many = MANY[rule] ?? ((n: number) => `${label(rule)}: ${n} places`);
    const fix = fixOf(rule, list);
    return {
      rule,
      level: one.level,
      title: list.length === 1 ? one.text : `${many(list.length)}.`,
      hint: list.length === 1 || list.every((r) => r.fix === one.fix) ? one.fix : "Open it to see each one.",
      results: list,
      ...(fix ? { fix } : {}),
    };
  });
  return [...groups.filter((g) => g.level === "error"), ...groups.filter((g) => g.level === "warning")];
}

/** How many causes there are to fix, for the Ready to order meter (#941). */
export function causes(results: Result[]): { errors: number; warnings: number } {
  const groups = groupChecks(results);
  return { errors: groups.filter((g) => g.level === "error").length, warnings: groups.filter((g) => g.level === "warning").length };
}

/** Growing a board by more than this to clear its copper would be a surprise, mm. */
export const GROW_MOST = 5;

/**
 * Makes a cause's fix. Gives the new design, or words for why it could not be made. "route" is not made here: the
 * card opens Autoroute for it.
 */
export function fixGroup(d: ElectronicsDesign, group: CheckGroup, parts: { resistor?: ComponentDef; block?: BuiltBlock } = {}): ElectronicsDesign | string {
  if (group.fix === "re-home")
    return rehomeSignals(
      d,
      group.results.filter((r) => r.key.startsWith(JOB)).map((r) => r.key.slice("standard:".length)),
    );
  if (group.fix === "add-id") return addIdBlock(d, parts.block);
  const keys = (prefix: string) => group.results.filter((r) => r.key.startsWith(prefix)).map((r) => r.key.slice("standard:".length));
  if (group.fix === "add-shifter") return addShifter(d, keys(VOLTS), parts.block);
  if (group.fix === "add-guard") return addGuard(d, keys(FEED), parts.block);
  if (group.fix === "pull-ups")
    return addPullUps(
      d,
      group.results.filter((r) => r.key.startsWith(NONE)).map((r) => r.key.slice(NONE.length)),
      parts.resistor,
    );
  if (group.fix === "not-connected") {
    let next = d;
    for (const r of group.results) if (r.sheet && r.at) next = addNoConnect(next, r.sheet, r.at[0], r.at[1]);
    return next === d ? "These pins have no place on a sheet to mark." : next;
  }
  const board = d.board;
  if (!board) return "There is no board yet.";
  if (group.fix === "put-back") return restoreStandard(d) ?? "The connector is gone from the schematic. Pick the standard again in Board setup.";
  if (group.fix === "grow-board") {
    if (board.standard && !board.standard.unlocked)
      return "This board's size is set by its standard. Move the copper in from the edge, or unlock the standard in Board setup.";
    const box = plainBoard(board);
    if (!box) return "This board takes its shape from the model or a drawing. Move the copper in from the edge, or change the shape there.";
    const keys = new Set(group.results.map((r) => r.key.slice(r.key.indexOf(":") + 1)));
    const need = board.rules.copperToEdge;
    let [x1, y1, x2, y2] = [box.x, box.y, box.x + box.w, box.y + box.h];
    for (const c of copperOf(d)) {
      if (!keys.has(copperKey(c))) continue;
      for (const p of c.pts)
        [x1, y1, x2, y2] = [Math.min(x1, p[0] - c.r - need), Math.min(y1, p[1] - c.r - need), Math.max(x2, p[0] + c.r + need), Math.max(y2, p[1] + c.r + need)];
    }
    // Out to the next tenth of a millimetre, so the size reads as a number you would type.
    const out = (n: number, up: boolean) => (up ? Math.ceil(n * 10 - 1e-6) : Math.floor(n * 10 + 1e-6)) / 10;
    const grown = { ...box, x: out(x1, false), y: out(y1, false), w: 0, h: 0 };
    grown.w = Math.round((out(x2, true) - grown.x) * 1000) / 1000;
    grown.h = Math.round((out(y2, true) - grown.y) * 1000) / 1000;
    if (grown.w - box.w > GROW_MOST || grown.h - box.h > GROW_MOST)
      return "This copper is a long way over the edge, so growing the board is not the fix. Move it onto the board.";
    if (grown.w <= box.w + 1e-6 && grown.h <= box.h + 1e-6) return "Growing the board would not clear this copper. Move it away from the edge or the cut-out.";
    return setBoardBox(d, grown);
  }
  if (group.fix === "widen") {
    const min = board.rules.minTrackWidth;
    const tracks = board.tracks.map((t) => (t.width < min - 1e-6 ? { ...t, width: min } : t));
    return { ...d, board: { ...board, tracks } };
  }
  if (group.fix === "widen-amps") {
    const done = widenForAmps(d);
    return done.widened ? done.design : "There is no room to widen them where they run. Move the tracks beside them away first, or route these nets again.";
  }
  if (group.fix === "move-on") {
    const ids = new Set<Id>(group.results.flatMap((r) => r.parts));
    const refs = new Map(d.parts.map((p) => [p.id, p.ref]));
    const adds = [...ids].filter((id) => refs.has(id)).map((part): Change => ({ kind: "add-part", part, ref: refs.get(part)! }));
    if (!adds.length) return "These are not parts, so drag each one onto the board.";
    // Taken off and put down again, the way Push to PCB places a new part: in clear space, a block's parts together.
    const lifted = { ...d, board: { ...board, placements: board.placements.filter((p) => !ids.has(p.part)) } };
    const placed = applyChanges(lifted, adds);
    const edge = placed.board!.outline;
    const xs = edge.map((c) => c.x);
    const ys = edge.map((c) => c.y);
    const still = placed.board!.placements.filter(
      (p) => ids.has(p.part) && (p.x < Math.min(...xs) || p.x > Math.max(...xs) || p.y < Math.min(...ys) || p.y > Math.max(...ys)),
    );
    if (still.length === adds.length) return "There is no clear space on the board for them. Make the board bigger, or move parts closer together.";
    // What the board last took from the schematic is as it was: this is a move, not a push.
    const board2 = { ...placed.board!, ...(board.synced ? { synced: board.synced } : {}) };
    if (!board.synced) delete (board2 as { synced?: unknown }).synced;
    return { ...placed, board: board2 };
  }
  return "This one has no fix to make for you.";
}

/**
 * Words for a block's own nets (#940): "BOOST1.FB" reads as "5 V boost, FB", by the name the block has on the sheet.
 * Gives a function to run a result's text through.
 */
export function blockWords(d: ElectronicsDesign): (text: string) => string {
  const names = new Map<string, string>();
  for (const s of d.sheets) for (const g of s.groups ?? []) if (g.block?.tag) names.set(g.block.tag, g.name);
  if (!names.size) return (t) => t;
  const tags = [...names.keys()].map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const find = new RegExp(`\\b(${tags})\\.([A-Za-z0-9_+~/-]+)`, "g");
  return (text) => text.replace(find, (_, tag: string, net: string) => `${names.get(tag)}, ${net}`);
}

export { blockForFix };
