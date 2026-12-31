/**
 * ASK AI: WHAT THE AI CAN DO TO A CIRCUIT (#946)
 * =============================================================================
 *
 * In the Electronics workspace Ask AI builds a schematic the way a beginner would: it drops circuit blocks from the
 * Blocks shelf and joins their points. Blocks come first, since each is a circuit someone has checked against a
 * datasheet. Where no block fits, it finds a single part in the library, places it and wires its pins to a supply,
 * to ground or to a microcontroller pin (#985), and the rules check vouches for how they are joined.
 *
 * Pure, like `tools.ts`: `runElectronicsTool(doc, name, input, pack)` returns the next document and a short result.
 */
import { onDesign } from "../electronics/design";
import {
  addLabel,
  addMountingHoles,
  addWire,
  addNoConnect,
  emptyDesign,
  inflate,
  netAt,
  netlist,
  freeBoxOnSheet,
  freeSpotOnSheet,
  placePart,
  placedPins,
  pushToBoard,
  searchPack,
  type ComponentDef,
  type ElectronicsDesign,
  type Id,
  type LibraryPack,
  type P2,
} from "@bettercad/electronics";
import type { ModelDoc } from "@bettercad/kernel/document";
import { buildBlock } from "@bettercad/electronics/blocks";
import { placeBlockKept } from "@bettercad/electronics/blockUpdate";
import { joinAll, joinPoint, pointsJoined } from "@bettercad/electronics/connect";
import { layOutSchematic } from "@bettercad/electronics/schematicLayout";
import { check } from "@bettercad/electronics/erc";
import { addFanOutRules } from "@bettercad/electronics/pcb/partRules";
import { STARTER_BLOCKS } from "@bettercad/electronics/library/blocks";
import { checkBoard } from "@bettercad/electronics/drc";
import { STANDARDS, applyStandard, standardOf, type BoardStandard, type PinJob } from "@bettercad/electronics/standards";
import {
  circuitForReview,
  intentChecks,
  needParts,
  needState,
  partLines,
  partsInWords,
  setPartNote,
  tickOff,
  type NeedInput,
} from "@bettercad/electronics/purpose";
import { mistakesText, reviewMistakes } from "@bettercad/electronics/mistakes";
import type { ToolSaid } from "./providers";
import type { AiTool, ToolOutcome } from "./tools";

/** Microcontroller modules the AI may place as a part. Everything else comes as a block. */
export const MODULES: Record<string, string> = {
  pico: "Raspberry Pi Pico",
  "pico-w": "Raspberry Pi Pico W",
  "pico-2": "Raspberry Pi Pico 2",
  "pico-2-w": "Raspberry Pi Pico 2 W",
  // Wifi and Bluetooth with eight free pins, from its own pin table (#1086).
  "esp32-c3-devkitm-1": "ESP32-C3-DevKitM-1",
  // The Nano's shape with wifi and Bluetooth, 22 free pins, from its own pin table (#1086).
  "arduino-nano-esp32": "Arduino Nano ESP32",
  // An RP2040 with wifi and Bluetooth in the Nano's shape, from its own pin table (#1086).
  "arduino-nano-rp2040-connect": "Arduino Nano RP2040 Connect",
  "arduino-nano-every": "Arduino Nano Every",
};

export const ELECTRONICS_TOOLS: AiTool[] = [
  {
    name: "plan",
    description:
      "Show the person your plan, and tick it off as you go. Before building anything that takes more than two steps, call it with steps: 3 to 8 short steps in the order you'll build them, each under 8 words. Then call it with done: the numbers (from 1) of the steps you have finished. It changes nothing.",
    input_schema: {
      type: "object",
      properties: {
        steps: { type: "array", items: { type: "string" }, description: "The whole plan, in order. Sending it again replaces the plan." },
        done: { type: "array", items: { type: "number" }, description: "Steps finished so far, counted from 1." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_blocks",
    description:
      "List the ready-made circuit blocks you can place: each one's id, what it does, what it needs, and its connection points with their kind and voltage. Call it before placing anything.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_circuit",
    description:
      "Describe the schematic as it is now: the microcontroller and its free pins, every block with its tag, and each point with whether it is joined and to which net.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_standards",
    description:
      "List what a board can be built to plug into (an Arduino Uno as a shield, a Raspberry Pi as a HAT): each one's id, size, what its pins can do, what its supply pins give and which blocks it asks for. Call it when the person names a shield, a HAT, an Arduino or a Raspberry Pi.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "start_board",
    description:
      "Make the board a shield or HAT: sets the outline, places the host's connector on the schematic and the board, and adds the mounting holes, all locked to the standard. The host is then the microcontroller: do not place a module as well. Call it before placing any block.",
    input_schema: {
      type: "object",
      properties: {
        standard: { type: "string", description: "A standard's id from list_standards." },
        options: { type: "array", items: { type: "string" }, description: "Option ids from list_standards, such as slots." },
      },
      required: ["standard"],
      additionalProperties: false,
    },
  },
  {
    name: "place_module",
    description: `Place a microcontroller module on the sheet. One of: ${Object.keys(MODULES).join(", ")}. Place it before the blocks, so their points have pins to join.`,
    input_schema: { type: "object", properties: { module: { type: "string", enum: Object.keys(MODULES) } }, required: ["module"], additionalProperties: false },
  },
  {
    name: "place_block",
    description: "Place a circuit block from list_blocks on the sheet. It comes back with its tag (such as MD1) and its points, named TAG.POINT.",
    input_schema: {
      type: "object",
      properties: { block: { type: "string", description: "A block id from list_blocks." } },
      required: ["block"],
      additionalProperties: false,
    },
  },
  {
    name: "join_block",
    description:
      "Join it for me: joins every point of a block that has one clear place to go (I2C to a bus, a single-voltage supply, the signals a block needs to free microcontroller pins). It never joins a 5 V output to a 3.3 V pin. It comes back with what it joined and what it left for you, with why. Use it first, then join for the rest.",
    input_schema: {
      type: "object",
      properties: { block: { type: "string", description: "The block's tag, such as MD1." } },
      required: ["block"],
      additionalProperties: false,
    },
  },
  {
    name: "join",
    description:
      'Join one block point to another point or to a microcontroller pin with a wire. Name a point TAG.POINT ("MD1.VM") and a pin REF.PIN by its name ("A1.GPIO2"), as get_circuit lists them.',
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "A block point, TAG.POINT." },
        to: { type: "string", description: "Another block point, or a pin as REF.PIN." },
      },
      required: ["from", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "find_parts",
    description:
      "Search the parts library for a single part, when no block gives what you need: a connector, a switch, an LED, a resistor, a chip. Gives up to 12 matches with their ids and pin names.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: 'Words to look for, such as "jst zh 2" or "slide switch".' } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "place_part",
    description:
      "Place one part from find_parts on the schematic. Gives its reference (R7, J3) and its pins. Then wire each pin it needs with wire. Use a block instead whenever one fits.",
    input_schema: {
      type: "object",
      properties: {
        part: { type: "string", description: "The part's id from find_parts." },
        value: { type: "string", description: "A value for a resistor, capacitor or LED colour, such as 10k, 100nF or Red." },
        why: {
          type: "string",
          description: "What the part is there for, in a beginner's words, under 15 words: \"Limits the status LED's current to about 4 mA\".",
        },
      },
      required: ["part", "why"],
      additionalProperties: false,
    },
  },
  {
    name: "wire",
    description:
      "Draw a wire from a pin (REF.PIN, such as J3.1 or R7.2) or a block point (TAG.POINT) to another pin, another point, or a net by name: GND, or a supply such as 3V3 or 5V that a block or module already gives. A microcontroller pin is REF.GPIO5 or REF.GP5.",
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "REF.PIN or TAG.POINT." },
        to: { type: "string", description: "REF.PIN, TAG.POINT or a net name such as GND, 3V3 or 5V." },
      },
      required: ["from", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "mark_unused_pins",
    description:
      "Mark every pin of a microcontroller module that nothing is joined to as Not connected, so the rules check knows they are open on purpose. Call it once, after all the joining is done and before check_circuit.",
    input_schema: {
      type: "object",
      properties: { part: { type: "string", description: "The module's reference, such as A1." } },
      required: ["part"],
      additionalProperties: false,
    },
  },
  {
    name: "push_to_board",
    description:
      "Push to PCB: puts every part of the schematic on the board, each block's parts together, in clear space. On a board with no standard it makes the board and sizes it to fit. Call it once the rules check has no errors.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "lay_out_board",
    description:
      "Lay it out: pours ground on both sides, routes every connection and joins the pours. It can take half a minute. It comes back with how many connections it routed and any it found no way for. Call it after push_to_board.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "check_mistakes",
    description:
      "Go through the list of common circuit board mistakes (decoupling, pull-ups, floating pins, reverse battery, supply current and headroom, thin tracks, shared grounds, bulk capacitors, 5 V into 3.3 V pins, fast lines, connectors, holes, test points, silkscreen, part numbers). Each comes back as fine, FOUND with its fix, or for you to judge with what to look at. Call it after check_board, fix what you can, and tell the person about each one that is not fine.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "check_board",
    description:
      "Run the board check and list what it finds, each with what to do about it: making rules, connections not routed, and whether a shield or HAT still fits its standard. Call it after lay_out_board.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "check_circuit",
    description: "Run the rules check and list what it finds, each with what to do about it. Call it when you have finished joining, and fix what you can.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "explain_parts",
    description:
      "Show the person every part on the schematic and what it is there for, and run the plain design checks: parts nobody gave a reason for, an LED with no resistor, a battery with nothing to stop it going in backwards, a chip with no capacitor on its supply. Call it once check_circuit has no errors, and fix what it finds.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "tick_off",
    description:
      "Tick off the request: list each thing the person asked for (and each thing the board needs to work, such as power) and name the parts or blocks that deliver it. Anything nothing delivers shows as missing. Call it after explain_parts. Sending it again replaces the list.",
    input_schema: {
      type: "object",
      properties: {
        request: { type: "string", description: "The person's request in their own words, with any changes they asked for since." },
        needs: {
          type: "array",
          items: {
            type: "object",
            properties: {
              need: { type: "string", description: 'One thing asked for, under 10 words: "Two DC motors, forwards and back".' },
              parts: { type: "array", items: { type: "string" }, description: "Parts (R7, J3) or block tags (MD1) that deliver it. Empty if nothing does." },
              nets: { type: "array", items: { type: "string" }, description: "Nets it rides on, as get_circuit names them, if any." },
              how: { type: "string", description: "How they deliver it, in one short sentence." },
            },
            required: ["need", "parts"],
            additionalProperties: false,
          },
        },
      },
      required: ["request", "needs"],
      additionalProperties: false,
    },
  },
  {
    name: "second_opinion",
    description:
      "Ask a second reader, who sees only the finished circuit and the person's request and none of your reasons, what the circuit does and what it misses. Call it after tick_off, before push_to_board. Fix what it finds that you agree with; tell the person about the rest.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
];

const NAMES = new Set(ELECTRONICS_TOOLS.map((t) => t.name));
export const isElectronicsTool = (name: string) => NAMES.has(name);

class ToolError extends Error {}

const designOf = (doc: ModelDoc): ElectronicsDesign => doc.electronics ?? emptyDesign();

interface Spot {
  text: string;
  at: P2;
  sheet: Id;
}

/** Every block on the first sheet with its points, and where each is. */
function blocksOf(d: ElectronicsDesign) {
  const sheet = d.sheets[0]!;
  return (sheet.groups ?? []).filter((g) => g.block).map((g) => ({ group: g, tag: g.block!.tag, name: g.name, points: pointsJoined(sheet, g) }));
}

/** A point named TAG.POINT, or a pin named REF.PIN (by pin name or number), on the first sheet. */
function spot(d: ElectronicsDesign, ref: unknown, pinsToo: boolean): Spot {
  const text = String(ref ?? "").trim();
  const dot = text.indexOf(".");
  if (dot < 1) throw new ToolError(`"${text}" is not TAG.POINT or REF.PIN. Call get_circuit for the names.`);
  const [head, tail] = [text.slice(0, dot), text.slice(dot + 1)];
  const sheet = d.sheets[0]!;
  const block = blocksOf(d).find((b) => b.tag.toLowerCase() === head.toLowerCase());
  if (block) {
    const p = block.points.find((x) => x.point.name.toLowerCase() === tail.toLowerCase());
    if (!p) throw new ToolError(`${block.tag} has no point ${tail}. Its points are ${block.points.map((x) => x.point.name).join(", ")}.`);
    return { text: `${block.tag}.${p.point.name}`, at: p.at, sheet: sheet.id };
  }
  if (!pinsToo) throw new ToolError(`There is no block with the tag ${head}. Call get_circuit for the tags.`);
  const pins = placedPins(d).filter((p) => p.sheet === sheet.id && p.ref.toLowerCase() === head.toLowerCase());
  if (!pins.length) throw new ToolError(`There is no block or part called ${head}. Call get_circuit for the names.`);
  const pin = pins.find((p) => p.name.toLowerCase() === tail.toLowerCase()) ?? pins.find((p) => p.pin === tail);
  if (!pin) throw new ToolError(`${head} has no pin ${tail}. Call get_circuit for its pins.`);
  return { text: `${pin.ref}.${pinName(pin)}`, at: pin.at, sheet: sheet.id };
}

/** Room round a new block, mm: enough for its wires to find a way past its neighbours. */
const BLOCK_ROOM = 20;

/** A microcontroller's general pin: GPIO5 on a chip, GP5 on a Pico. */
const GPIO = /^(GPIO|GP)\d+$/i;

/** A pin's name for the AI: its number where the name says nothing ("~") or is shared by several pins. */
function pinName(p: { name: string; pin: string }): string {
  return !p.name || p.name === "~" ? p.pin : p.name;
}

/** Net names that mean a supply or ground: joining two of these is a short. */
const SUPPLY = /^[+]?(gnd|0v|vss|vbus|vsys|vbat|bat[+]?|vin|vcc|vdd|\d+(\.\d+)?v\d*)$/i;

/** A supply's name for comparing: "3.3V", "+3V3" and "3v3" are the same. */
const supplyKey = (x: string) =>
  x
    .toUpperCase()
    .replace(/^\+/, "")
    .replace(/^(\d+)\.(\d+)V$/, "$1V$2");
const sameNet = (a: string, b: string) => supplyKey(shortNet(a)) === supplyKey(shortNet(b));
/** A block's own net name without its tag: "REG1.3V3" is "3V3". */
const shortNet = (n: string) => n.replace(/^[A-Z]+\d+\./i, "");

/**
 * Joins a point to a net by name: a short wire off the point, ending in a label. Tries each side in turn and keeps the
 * first that joins nothing else on the way. Null when no side is clear.
 */
function byName(d: ElectronicsDesign, sheet: Id, at: P2, name: string): ElectronicsDesign | null {
  const before = netlist(d);
  const pinsOn = (nl: typeof before, net: string | undefined) =>
    new Set(net ? (nl.nets.find((n) => n.name === net)?.pins ?? []).map((p) => `${p.part}:${p.pin}`) : []);
  const want = new Set([
    ...placedPins(d)
      .filter((p) => p.sheet === sheet && Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) < 0.01)
      .map((p) => `${p.part}:${p.pin}`),
    ...pinsOn(before, netAt(before, sheet, at)),
    ...before.nets.filter((n) => n.names.includes(name)).flatMap((n) => n.pins.map((p) => `${p.part}:${p.pin}`)),
  ]);
  for (const [dx, dy] of [
    [-1, 0],
    [1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    const end: [number, number] = [at[0] + dx * 7.62, at[1] + dy * 7.62];
    const next = addLabel(addWire(d, sheet, [at[0], at[1]], end), sheet, name, end[0], end[1]);
    const nl = netlist(next);
    const got = pinsOn(nl, netAt(nl, sheet, at));
    if (got.size === want.size && [...want].every((k) => got.has(k)) && nl.nets.some((n) => n.names.includes(name) && n.name === netAt(nl, sheet, at)))
      return next;
  }
  return null;
}

/**
 * Joins two points whatever their rails are called: USB's 5 V into a charger's input, a cell into a boost. For a
 * caller that knows the chain is right (the guided path's recipe); the AI's own `wire` refuses such a join as a
 * short. Null when there is no clear way for a wire or a label, or the two ends do not end up on one net.
 */
export function joinRails(d: ElectronicsDesign, fromText: string, toText: string): ElectronicsDesign | null {
  const sheet = d.sheets[0];
  if (!sheet) return null;
  let from: Spot, to: Spot;
  try {
    from = spot(d, fromText, true);
    to = spot(d, toText, true);
  } catch {
    return null;
  }
  let next = joinPoint(d, sheet.id, from.at, to.at);
  if (next === d) {
    const label = to.text.replace(/[^\w+]/g, "_");
    const there = byName(d, sheet.id, to.at, label);
    const both = there && byName(there, sheet.id, from.at, label);
    if (!both) return null;
    next = both;
  }
  const after = netlist(next);
  const [a, b] = [netAt(after, sheet.id, from.at), netAt(after, sheet.id, to.at)];
  return a && a === b ? next : null;
}

const pointLine = (p: { name: string; kind: string; volts?: string; note?: string; required?: boolean }) =>
  `${p.name} (${p.kind}${p.volts ? `, ${p.volts}` : ""}${p.required ? ", needed" : ""}${p.note ? `: ${p.note}` : ""})`;

/** The schematic in words, for the AI: the modules with their free pins, and each block's points. */
export function describeCircuit(doc: ModelDoc): string {
  const d = designOf(doc);
  const sheet = d.sheets[0];
  if (!sheet || (!sheet.symbols.length && !(sheet.groups ?? []).length)) return "The schematic is empty.";
  const nl = netlist(d);
  const blocks = blocksOf(d);
  const inside = new Set(blocks.flatMap((b) => sheet.symbols.filter((s) => b.group.members.includes(s.id)).map((s) => s.part)));
  const lines: string[] = [];
  const loose = d.parts.filter((p) => !inside.has(p.id) && !d.defs[p.def]?.symbol.power && sheet.symbols.some((s) => s.part === p.id));
  const std = standardOf(d.board);
  if (std)
    lines.push(`The board is ${std.article} ${std.name}. ${hostWords(std, d.parts.find((p) => p.id === d.board?.standard?.host)?.ref ?? "its connector")}`);
  const freePins = (id: Id) =>
    placedPins(d)
      .filter((p) => p.part === id && !p.hidden && !nl.of.has(`${p.part}:${p.pin}`) && !nl.noConnect.has(`${p.part}:${p.pin}`))
      .map((p) => pinName(p));
  for (const part of loose) {
    const free = freePins(part.id);
    lines.push(`Part ${part.ref} (${d.defs[part.def]?.name ?? part.value}). Free pins: ${free.length ? free.join(", ") : "none"}.`);
  }
  // A microcontroller inside a block (a core block) still has GPIO pins to give: the AI wires to them by name.
  for (const b of blocks)
    for (const sym of sheet.symbols.filter((s) => b.group.members.includes(s.id))) {
      const part = d.parts.find((p) => p.id === sym.part);
      if (!part || !placedPins(d).some((p) => p.part === part.id && GPIO.test(p.name))) continue;
      const free = freePins(part.id);
      lines.push(
        `Part ${part.ref} (${d.defs[part.def]?.name ?? part.value}), the microcontroller in block ${b.tag}. Free pins: ${free.length ? free.join(", ") : "none"}.`,
      );
    }
  for (const b of blocks)
    lines.push(
      `Block ${b.tag} (${b.name}): ${b.points
        .map((p) => `${p.point.name} ${p.joined ? `joined to ${netAt(nl, sheet.id, p.at) ?? "a net"}` : p.point.required ? "OPEN, needed" : "open"}`)
        .join("; ")}.`,
    );
  return lines.join("\n");
}

const JOBS: [PinJob, string][] = [
  ["pwm", "PWM"],
  ["analogue-in", "Analogue in"],
  ["i2c-sda", "I2C data"],
  ["i2c-scl", "I2C clock"],
  ["uart-tx", "Serial out"],
  ["uart-rx", "Serial in"],
];

/** A standard's host in words for the AI: what its pins can do, which to leave alone, and what its supply pins give. */
function hostWords(std: BoardStandard, ref: string): string {
  const free = std.pins.filter((p) => !p.avoid && !p.only);
  const jobs = JOBS.map(([job, name]) => {
    const pins = free.filter((p) => p.jobs.includes(job)).map((p) => p.name);
    const held = std.pins.filter((p) => p.avoid && p.jobs.includes(job)).map((p) => p.name);
    return pins.length
      ? `${name}: ${pins.join(", ")}.`
      : held.length
        ? `${name}: only ${held.join(", ")}, best left alone.`
        : `${name}: none, so say a chip is needed for it.`;
  });
  const kept = std.pins.filter((p) => p.avoid || p.only).map((p) => `${p.name} (${p.avoid ?? p.note ?? "kept for one job"})`);
  const rails = std.rails.map(
    (r) => `${r.name}${r.maxMa ? `, ${r.maxMa} mA at most` : ""}${r.takes ? ", and the board may feed it" : ""}${r.note ? ` (${r.note})` : ""}`,
  );
  const asks = [
    std.blocks?.id ? `Place the ${std.blocks.id.block} block and join it.` : "",
    std.blocks?.power
      ? `If the board powers the ${std.host}, put the ${std.blocks.power.block} block between the supply and the ${std.blocks.power.rail} pins.`
      : "",
  ].filter(Boolean);
  return [
    `${ref} is the ${std.host}'s connector and stands in for the microcontroller. Its pins work at ${std.logic.volts} V${std.logic.takes5V ? "" : " and are damaged by 5 V"}.`,
    ...jobs,
    kept.length ? `Leave alone: ${kept.join("; ")}.` : "",
    `Supply pins: ${rails.join("; ")}.`,
    ...asks,
    "join_block picks pins that can do each job.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** How a layout went, as the router's worker reports it. */
export interface LaidOut {
  copper: Pick<NonNullable<ElectronicsDesign["board"]>, "tracks" | "vias" | "pours">;
  routed: number;
  total: number;
  lost: string[];
  ground?: string;
  poured: number;
  stitched: number;
}

/**
 * Lay it out (#961), which takes time: `lay` runs the layout on a design and gives the copper, or null when it could
 * not run or was stopped. Never throws.
 */
export async function layOutTool(doc: ModelDoc, lay: (d: ElectronicsDesign) => Promise<LaidOut | null>): Promise<ToolOutcome> {
  const d = designOf(doc);
  if (!d.board) return { doc, result: "There is no board yet. Call push_to_board first.", error: true };
  if (!d.board.placements.length) return { doc, result: "The board has no parts on it. Call push_to_board first.", error: true };
  const board = d.board;
  let laid: LaidOut | null = null;
  try {
    laid = await lay(d);
  } catch {
    laid = null;
  }
  if (!laid) return { doc, result: "The layout could not run, or was stopped. Nothing was laid.", error: true };
  const lost = laid.lost.length ? ` No way was found for ${laid.lost.join(", ")}: tell the person these need their parts moved apart, or routing by hand.` : "";
  const said = `${laid.poured ? `Poured ${laid.ground} on ${laid.poured === 2 ? "both sides" : "one side"}. ` : ""}Routed ${laid.routed} of ${laid.total} connections.${laid.stitched ? ` ${laid.stitched} vias join the pours.` : ""}`;
  return {
    doc: onDesign(() => ({ ...d, board: { ...board, ...laid.copper } }))(doc),
    result: `${said}${lost}`,
    note: `Laid the board out: ${laid.routed} of ${laid.total} connections routed.`,
  };
}

/** The second reader's one tool: how it hands back what it found (#second opinion, Kev 2026-12-22). */
export const REVIEW_TOOLS: AiTool[] = [
  {
    name: "report",
    description: "Hand back what you found. Call it once.",
    input_schema: {
      type: "object",
      properties: {
        does: { type: "string", description: "What the circuit does, in two or three plain sentences, as you read it from the parts and nets." },
        missing: {
          type: "array",
          items: { type: "string" },
          description: "Each thing the request asks for that the circuit does not do, in one short sentence.",
        },
        concerns: {
          type: "array",
          items: { type: "string" },
          description:
            "Each thing that looks wrong or risky (a wrong voltage, a missing resistor or capacitor, a pin used for the wrong job), in one short sentence naming the parts.",
        },
      },
      required: ["does", "missing", "concerns"],
      additionalProperties: false,
    },
  },
];

/** The second reader's instructions: it sees the circuit and the request, never the first AI's reasons. */
export const REVIEW_PROMPT = `You check circuit boards for beginners before they are ordered. You get the person's request and a finished schematic as a list of parts and the pins on each net. You did not design it and do not see why anyone chose anything: judge from the circuit alone.

Work out what the circuit really does from the parts and how their pins are joined, then compare it with the request.
- missing: each thing the request asks for that the circuit does not do. Only what was asked for, or what the board cannot work without (power to every chip, a way to program the microcontroller).
- concerns: real problems only: a chip on the wrong voltage, a 5 V signal into a 3.3 V pin, an LED with no resistor, a chip with no capacitor on its supply, a motor driven straight from a pin, a battery with nothing to stop it going in backwards, two outputs on one net. Name the parts. Do not list style or nice-to-haves.
- Empty lists are a good answer when nothing is missing or wrong.
Call report once. Plain words, second person is not needed, no emoji.`;

/** How the second reader is asked: one fresh conversation with these instructions and tools, nothing carried over. */
export type ReadCircuit = (system: string, text: string, tools: AiTool[], onTool: (name: string, input: unknown) => ToolSaid) => Promise<void>;

/**
 * Second opinion: a fresh AI reads only the finished circuit and the request, says what the circuit does and what
 * it misses, and its answer is kept in the design's brief. Never throws.
 */
export async function secondOpinionTool(doc: ModelDoc, read: ReadCircuit): Promise<ToolOutcome> {
  const d = designOf(doc);
  if (!d.brief?.asked) return { doc, result: "Call tick_off first, so the reader knows what was asked.", error: true };
  if (!partLines(d).length) return { doc, result: "The schematic has no parts yet.", error: true };
  let said: { does: string; missing: string[]; concerns: string[] } | null = null;
  const list = (x: unknown) =>
    Array.isArray(x)
      ? x
          .map(String)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
  try {
    await read(REVIEW_PROMPT, `The request:\n${d.brief.asked}\n\nThe finished circuit:\n${circuitForReview(d)}`, REVIEW_TOOLS, (name, input) => {
      if (name !== "report") return { result: "The only tool is report.", error: true };
      const i = (input ?? {}) as Record<string, unknown>;
      said = { does: String(i.does ?? "").trim(), missing: list(i.missing), concerns: list(i.concerns) };
      return { result: "Thanks." };
    });
  } catch (e) {
    return { doc, result: `The second reader could not be asked: ${e instanceof Error ? e.message : String(e)}`, error: true };
  }
  const got = said as { does: string; missing: string[]; concerns: string[] } | null;
  if (!got) return { doc, result: "The second reader gave no report.", error: true };
  const review = { ...got, at: new Date().toISOString() };
  const next: ElectronicsDesign = { ...d, brief: { ...d.brief, review } };
  const lines = [
    `What it does: ${got.does}`,
    got.missing.length ? `Missing:\n${got.missing.map((m) => `- ${m}`).join("\n")}` : "Missing: nothing.",
    got.concerns.length ? `Concerns:\n${got.concerns.map((m) => `- ${m}`).join("\n")}` : "Concerns: none.",
  ];
  const n = got.missing.length + got.concerns.length;
  return {
    doc: onDesign(() => next)(doc),
    result: `${lines.join("\n")}${n ? "\nFix what you agree with, then call tick_off again. Tell the person about the rest." : ""}`,
    note: n ? `Second opinion: ${n} ${n === 1 ? "thing" : "things"} to look at.` : "Second opinion: nothing missing or wrong.",
    card: { kind: "review", ...got },
  };
}

/**
 * Runs one electronics tool call against the document. Never throws: a bad call comes back as an error for the AI to
 * fix. `pack` is the starter parts library, which the blocks are built from.
 */
export function runElectronicsTool(doc: ModelDoc, name: string, input: unknown, pack: LibraryPack | null): ToolOutcome {
  try {
    return run(doc, name, (input ?? {}) as Record<string, unknown>, pack);
  } catch (e) {
    return { doc, result: e instanceof Error ? e.message : String(e), error: true };
  }
}

function run(doc: ModelDoc, name: string, a: Record<string, unknown>, pack: LibraryPack | null): ToolOutcome {
  const d = designOf(doc);
  const sheet = d.sheets[0];
  if (!sheet) throw new ToolError("The schematic has no sheet.");
  const lookup = (id: string): ComponentDef | undefined => {
    const part = pack?.parts.find((p) => p.id === id);
    return part && pack ? inflate(pack, part) : undefined;
  };
  const done = (next: ElectronicsDesign, result: string, note: string): ToolOutcome => ({
    // As the workspace's own edits do: a new board gets its Board step, so it stands in the 3D model, and parts bring
    // their STEP files.
    doc: next === d ? doc : onDesign(() => next)(doc),
    result,
    note,
  });

  switch (name) {
    case "plan": {
      const steps = Array.isArray(a.steps) ? a.steps.map(String).filter(Boolean) : undefined;
      const ticked = Array.isArray(a.done) ? a.done.map(Number).filter(Number.isFinite) : undefined;
      return { doc, result: "Shown.", plan: { ...(steps ? { steps } : {}), ...(ticked ? { done: ticked } : {}) } };
    }
    case "list_blocks":
      return {
        doc,
        result: STARTER_BLOCKS.map(
          (b) => `${b.id}: ${b.name}. ${b.summary}${b.needs ? ` Needs: ${b.needs}` : ""} Points: ${b.points.map(pointLine).join("; ")}.`,
        ).join("\n"),
        note: "Looked at the blocks.",
      };
    case "get_circuit":
      return { doc, result: describeCircuit(doc) };
    case "list_standards":
      return {
        doc,
        result: STANDARDS.map((x) => {
          const options = x.options.length ? ` Options: ${x.options.map((o) => `${o.id} (${o.label})`).join(", ")}.` : "";
          return `${x.id}: ${x.name}. ${x.summary}${options} ${hostWords(x, "Its connector")}`;
        }).join("\n"),
        note: "Looked at what a board can plug into.",
      };
    case "start_board": {
      const to = STANDARDS.find((x) => x.id === String(a.standard ?? ""));
      if (!to) throw new ToolError(`There is no standard ${String(a.standard)}. Call list_standards for the ids.`);
      if (!pack)
        throw new ToolError("The parts library did not load, so the board cannot be started. Tell the person to check their connection and try again.");
      const made = applyStandard(d, to, lookup, Array.isArray(a.options) ? a.options.map(String) : []);
      if (!made) throw new ToolError(`The parts library has no ${to.connector.value}.`);
      const host = made.design.board?.standard?.host;
      const ref = made.design.parts.find((x) => x.id === host)?.ref ?? "A1";
      return done(
        host ? setPartNote(made.design, host, `Plugs the board into the ${to.host}, which runs the program and gives its pins`) : made.design,
        `The board is ${to.article} ${to.name} now. ${hostWords(to, ref)} Its pins are named ${ref}.NAME: call get_circuit for the list.`,
        `Started ${to.article} ${to.name}.`,
      );
    }
    case "push_to_board": {
      if (!d.parts.length) throw new ToolError("The schematic is empty, so there is nothing to push.");
      const errors = check(d).filter((r) => r.waived === undefined && r.level === "error");
      if (errors.length)
        throw new ToolError(
          `The rules check has ${errors.length} ${errors.length === 1 ? "error" : "errors"}. Fix ${errors.length === 1 ? "it" : "them"} first: ${errors[0]!.text}`,
        );
      const pushed = pushToBoard(d);
      // A new board gets screw holes in its corners, as Push to PCB gives it (#983).
      if (!d.board) pushed.design = addMountingHoles(pushed.design);
      // Fine-pitch chips get a fan-out rule, so tracks can neck down to leave their pins (#991).
      pushed.design = addFanOutRules(pushed.design);
      const board = pushed.design.board;
      if (!board || pushed.design === d)
        return { doc, result: "The board is already up to date with the schematic.", note: "The board was already up to date." };
      const xs = board.outline.map((c) => c.x);
      const ys = board.outline.map((c) => c.y);
      const off = board.placements.filter((at) => at.x < Math.min(...xs) || at.x > Math.max(...xs) || at.y < Math.min(...ys) || at.y > Math.max(...ys)).length;
      const size = `${Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10} × ${Math.round((Math.max(...ys) - Math.min(...ys)) * 10) / 10} mm`;
      const holes = !d.board && board.holes.length ? ` It has ${board.holes.length} M3 mounting holes.` : "";
      return done(
        pushed.design,
        `Pushed ${board.placements.length} parts to a ${size} board.${holes}${off ? ` ${off} found no room and sit beside the board: tell the person the board is too small for them, and which blocks could go.` : ""}`,
        `Pushed the schematic to a ${size} board.`,
      );
    }
    case "check_mistakes": {
      const report = reviewMistakes(d);
      const found = report.filter((r) => r.state === "found").length;
      const judge = report.filter((r) => r.state === "judge").length;
      return {
        doc,
        result: mistakesText(report),
        note: `Went through ${report.length} common mistakes: ${found} found, ${judge} to judge, ${report.length - found - judge} fine or waiting for a board.`,
      };
    }
    case "check_board": {
      if (!d.board) throw new ToolError("There is no board yet. Call push_to_board first.");
      const found = checkBoard(d).filter((r) => r.waived === undefined);
      if (!found.length) return { doc, result: "No problems found. The board is ready to order.", note: "Ran the board check: no problems found." };
      const errors = found.filter((r) => r.level === "error").length;
      return {
        doc,
        result: found
          .slice(0, 30)
          .map((r) => `${r.level}: ${r.text} Fix: ${r.fix}`)
          .join("\n"),
        note: `Ran the board check: ${errors} ${errors === 1 ? "error" : "errors"} and ${found.length - errors} ${found.length - errors === 1 ? "warning" : "warnings"}.`,
      };
    }
    case "place_module": {
      const id = String(a.module ?? "");
      if (standardOf(d.board))
        throw new ToolError(
          `This board plugs into ${standardOf(d.board)!.article} ${standardOf(d.board)!.host}, which is its microcontroller. Join blocks to its connector's pins instead.`,
        );
      if (!MODULES[id]) throw new ToolError(`There is no module ${id}. Choose one of ${Object.keys(MODULES).join(", ")}.`);
      if (!pack) throw new ToolError("The parts library did not load, so nothing can be placed. Tell the person to check their connection and try again.");
      const def = lookup(id);
      if (!def) throw new ToolError(`The parts library has no ${id}.`);
      const put = placePart(d, sheet.id, def, freeSpotOnSheet(d, sheet, def));
      // Its ground pins join the blocks' ground by name, as a block's own do.
      let grounded = put.design;
      for (const pin of placedPins(grounded).filter((x) => x.part === put.part.id && x.name === "GND"))
        grounded = addLabel(grounded, sheet.id, "GND", pin.at[0], pin.at[1]);
      const placed = {
        ...put,
        design: setPartNote(grounded, put.part.id, `The microcontroller: runs your program, with its own USB socket, Boot button and 3.3 V supply`),
      };
      return done(
        placed.design,
        `Placed ${placed.part.ref} (${MODULES[id]}). Its pins are named ${placed.part.ref}.${id.startsWith("esp32") ? "IO0" : id.startsWith("arduino") ? "D2" : "GPIO0"} and so on: call get_circuit for the list.`,
        `Placed a ${MODULES[id]}.`,
      );
    }
    case "place_block": {
      const spec = STARTER_BLOCKS.find((b) => b.id === String(a.block ?? ""));
      if (!spec) throw new ToolError(`There is no block ${String(a.block)}. Call list_blocks for the ids.`);
      if (!pack) throw new ToolError("The parts library did not load, so nothing can be placed. Tell the person to check their connection and try again.");
      const built = buildBlock(spec, lookup);
      // A block's points want wires out to the module, so it keeps more room round it than a single part, along one
      // row where the wires can get by; Tidy up sets the blocks out properly when the joining is done.
      const at = freeBoxOnSheet(d, sheet, built.box.x2 - built.box.x1, built.box.y2 - built.box.y1, { room: BLOCK_ROOM, row: Infinity });
      const placed = placeBlockKept(d, sheet.id, built, [at.x - built.box.x1, at.y - built.box.y2]);
      const g = placed.design.sheets[0]!.groups?.find((x) => x.id === placed.group);
      if (!g?.block) throw new ToolError(`${spec.name} could not be placed.`);
      return done(
        placed.design,
        `Placed ${spec.name} as ${g.block.tag}. Points: ${g.block.points.map((p) => `${g.block!.tag}.${pointLine(p)}`).join("; ")}.`,
        `Placed ${spec.name}.`,
      );
    }
    case "join_block": {
      const tag = String(a.block ?? "");
      const b = blocksOf(d).find((x) => x.tag.toLowerCase() === tag.toLowerCase());
      if (!b) throw new ToolError(`There is no block with the tag ${tag}. Call get_circuit for the tags.`);
      const r = joinAll(d, sheet.id, b.group.id);
      const left = r.left.length ? ` Left for you: ${r.left.map((l) => `${l.name} (${l.why})`).join("; ")}.` : "";
      return done(
        r.design,
        `${r.joined.length ? `Joined ${r.joined.join("; ")}.` : "Joined nothing."}${left}`,
        r.joined.length ? `Joined ${b.name}: ${r.joined.join(", ")}.` : `Nothing on ${b.name} had one clear place to go.`,
      );
    }
    case "join": {
      const from = spot(d, a.from, false);
      const to = spot(d, a.to, true);
      if (from.text === to.text) throw new ToolError("Those are the same point.");
      const next = joinPoint(d, sheet.id, from.at, to.at);
      if (next === d) throw new ToolError(`${from.text} and ${to.text} could not be joined.`);
      return done(next, `Joined ${from.text} to ${to.text}.`, `Joined ${from.text} to ${to.text}.`);
    }
    case "find_parts": {
      if (!pack) throw new ToolError("The parts library did not load. Tell the person to check their connection and try again.");
      const q = String(a.query ?? "").trim();
      if (!q) throw new ToolError("Say what to look for.");
      const found = searchPack(pack, q).filter((p) => !inflate(pack, p).symbol.power);
      if (!found.length) throw new ToolError(`Nothing in the library matches "${q}". Try fewer or other words.`);
      return {
        doc,
        result: found
          .slice(0, 12)
          .map((p) => {
            const pins = inflate(pack, p).symbol.pins.map((x) => pinName({ name: x.name, pin: x.number }));
            const shown = pins.length > 40 ? `${pins.slice(0, 40).join(", ")} and ${pins.length - 40} more` : pins.join(", ");
            return `${p.id}: ${p.name}${p.description ? `. ${p.description}` : ""}. Pins: ${shown}.`;
          })
          .join("\n"),
        note: `Looked for ${q} in the parts library.`,
      };
    }
    case "place_part": {
      if (!pack) throw new ToolError("The parts library did not load, so nothing can be placed. Tell the person to check their connection and try again.");
      const id = String(a.part ?? "");
      const def = lookup(id);
      if (!def) throw new ToolError(`There is no part ${id}. Call find_parts for the ids.`);
      if (def.symbol.power) throw new ToolError(`${def.name} is a supply symbol, not a part. Use wire with a net name instead.`);
      const value = typeof a.value === "string" && a.value.trim() ? a.value.trim() : undefined;
      const put = placePart(d, sheet.id, def, freeSpotOnSheet(d, sheet, def), { value });
      const why = typeof a.why === "string" ? a.why.trim() : "";
      // Its ground pins join the blocks' ground by name, as a block's own do.
      let next = why ? setPartNote(put.design, put.part.id, why) : put.design;
      for (const pin of placedPins(next).filter((x) => x.part === put.part.id && /^(GND|VSS)$/i.test(x.name)))
        next = addLabel(next, sheet.id, "GND", pin.at[0], pin.at[1]);
      const pins = placedPins(next).filter((x) => x.part === put.part.id && !x.hidden);
      const grounded = pins.some((x) => /^(GND|VSS)$/i.test(x.name)) ? " Its ground pins are joined to GND." : "";
      return done(
        next,
        `Placed ${put.part.ref} (${def.name}${value ? `, ${value}` : ""}). Pins: ${pins.map((x) => `${put.part.ref}.${pinName(x)}`).join(", ")}.${grounded}`,
        `Placed ${put.part.ref} (${def.name}).`,
      );
    }
    case "wire": {
      const from = spot(d, a.from, true);
      const toText = String(a.to ?? "").trim();
      if (!toText) throw new ToolError("Say where the wire goes.");
      const before = netlist(d);
      const netOf = (nl: typeof before, at: P2) => nl.nets.find((n) => n.name === netAt(nl, sheet.id, at));
      let target: { at: P2; text: string; net?: string } | null = null;
      if (/^(gnd|ground|0v)$/i.test(toText)) {
        // Ground joins by its name, as every block's ground does.
        const next = byName(d, sheet.id, from.at, "GND");
        if (!next) throw new ToolError(`There is no clear room beside ${from.text} for a ground label.`);
        return done(next, `Joined ${from.text} to GND.`, `Wired ${from.text} to GND.`);
      }
      if (!toText.includes(".") || /^[+]?\d+\.\d+v$/i.test(toText)) {
        // A supply by name: the block point that gives it, else a pin already on a net of that name.
        const points = blocksOf(d)
          .flatMap((x) => x.points.map((p) => ({ x, p })))
          .filter(({ p }) => p.point.kind === "power-out" && sameNet(p.point.name, toText));
        // Two separate supplies of that name (USB's 5 V and a boost's): the AI must say which.
        const apart = new Set(points.map(({ p }) => netAt(before, sheet.id, p.at) ?? `${p.at}`));
        if (apart.size > 1)
          throw new ToolError(
            `More than one supply gives ${toText}: ${points.map(({ x, p }) => `${x.tag}.${p.point.name}`).join(", ")}. Name the one you mean.`,
          );
        const point = points[0];
        const net = before.nets.find((n) => sameNet(n.name, toText) || n.names.some((x) => sameNet(x, toText)));
        const pin = net?.pins.find((p) => p.sheet === sheet.id);
        if (point) target = { at: point.p.at, text: `${point.x.tag}.${point.p.point.name}` };
        else if (pin) target = { at: pin.at, text: net!.name, net: net!.name };
        else throw new ToolError(`Nothing gives ${toText} yet. Place a block that gives it (a regulator or a supply), or name a net from get_circuit.`);
      } else {
        const to = spot(d, toText, true);
        if (from.text === to.text) throw new ToolError("Those are the same pin.");
        target = { at: to.at, text: to.text };
      }
      let next = joinPoint(d, sheet.id, from.at, target.at);
      if (next === d) {
        // No clear way for a wire: a short wire and the same label at each end join them as well.
        const named = [netOf(before, target.at), netOf(before, from.at)].find((n) => n?.named && !n.name.includes("."));
        const label =
          named?.name ??
          (target.net && !target.net.includes(".") ? target.net : toText.includes(".") ? target.text.replace(/[^\w+]/g, "_") : toText.toUpperCase());
        const there = netOf(before, target.at)?.names.includes(label) ? d : byName(d, sheet.id, target.at, label);
        const both = there && byName(there, sheet.id, from.at, label);
        if (!both) throw new ToolError(`${from.text} and ${target.text} could not be joined: there is no clear room for a wire or a label.`);
        next = both;
      }
      // Never short one supply to another, or a supply to ground: two rails that share no supply name stay apart.
      const rails = (n: { names: string[] } | undefined) =>
        new Set(
          (n?.names ?? [])
            .map(shortNet)
            .filter((x) => SUPPLY.test(x))
            .map(supplyKey),
        );
      const [mine, theirs] = [rails(netOf(before, from.at)), rails(netOf(before, target.at))];
      if (mine.size && theirs.size && ![...mine].some((x) => theirs.has(x)))
        throw new ToolError(`That would join ${[...mine][0]} to ${[...theirs][0]}, a short. Nothing was drawn.`);
      const after = netlist(next);
      if (netAt(after, sheet.id, target.at) !== netAt(after, sheet.id, from.at)) throw new ToolError(`${from.text} and ${target.text} could not be joined.`);
      return done(next, `Joined ${from.text} to ${target.text}.`, `Wired ${from.text} to ${target.text}.`);
    }
    case "mark_unused_pins": {
      const ref = String(a.part ?? "");
      const part = d.parts.find((x) => x.ref.toLowerCase() === ref.toLowerCase());
      if (!part) throw new ToolError(`There is no part called ${ref}. Call get_circuit for the names.`);
      const nl = netlist(d);
      const open = placedPins(d).filter((x) => x.part === part.id && !x.hidden && !nl.of.has(`${x.part}:${x.pin}`) && !nl.noConnect.has(`${x.part}:${x.pin}`));
      // A module with no supply joined is not finished: marking its supply pins open would hide that from the check.
      // A shield's or HAT's connector brings its power with it.
      const supply = part.id === d.board?.standard?.host ? [] : placedPins(d).filter((x) => x.part === part.id && /^(VSYS|VBUS|VIN|5V|3V3)$/i.test(x.name));
      if (supply.length && !supply.some((x) => nl.of.has(`${x.part}:${x.pin}`)))
        throw new ToolError(
          `${part.ref} has no power yet. Join a supply to one of its supply pins first (${supply.map((x) => x.name).join(", ")}), then call this again.`,
        );
      let next = d;
      for (const pin of open) next = addNoConnect(next, sheet.id, pin.at[0], pin.at[1]);
      const n = `${open.length} unused ${open.length === 1 ? "pin" : "pins"}`;
      return done(next, `Marked ${n} of ${part.ref} Not connected.`, `Marked ${part.ref}'s ${n} Not connected.`);
    }
    case "check_circuit": {
      // With the joining done, the sheet is drawn again as a person would lay it out (#1000): supplies along the top,
      // inputs left and outputs right of the microcontroller, on buses. The nets stay as they are.
      const laid = layOutSchematic(d, sheet.id);
      const now = laid.done ? laid.design : d;
      const tidied = laid.done ? " Laid the schematic out tidily." : "";
      const answer = (result: string, note: string): ToolOutcome => (laid.done ? done(now, result, `${note}${tidied}`) : { doc, result, note });
      const found = check(now).filter((r) => r.waived === undefined);
      if (!found.length) return answer("No problems found.", "Ran the rules check: no problems found.");
      const errors = found.filter((r) => r.level === "error").length;
      return answer(
        found.map((r) => `${r.level}: ${r.text} Fix: ${r.fix}`).join("\n"),
        `Ran the rules check: ${errors} ${errors === 1 ? "error" : "errors"} and ${found.length - errors} ${found.length - errors === 1 ? "warning" : "warnings"}.`,
      );
    }
    case "explain_parts": {
      const lines = partLines(d);
      if (!lines.length) throw new ToolError("The schematic has no parts yet.");
      const found = intentChecks(d);
      const checks = found.length ? `\n\nDesign checks:\n${found.map((f) => `${f.text} Fix: ${f.fix}`).join("\n")}` : "\n\nDesign checks: nothing found.";
      return {
        doc,
        result: `${partsInWords(d)}${checks}`,
        note: `Explained ${lines.length} parts.${found.length ? ` ${found.length} design ${found.length === 1 ? "check needs" : "checks need"} a look.` : ""}`,
        card: {
          kind: "parts",
          rows: lines.map((l) => ({
            ref: l.ref,
            what: `${l.name}${l.value && l.value !== l.name ? `, ${l.value}` : ""}`,
            why: l.purpose ?? null,
            ...(l.block ? { block: l.block } : {}),
          })),
          flags: found.map((f) => `${f.text} ${f.fix}`),
        },
      };
    }
    case "tick_off": {
      const request = String(a.request ?? "").trim();
      if (!request) throw new ToolError("Give the person's request in their own words.");
      const needs = (Array.isArray(a.needs) ? a.needs : []) as NeedInput[];
      if (!needs.length) throw new ToolError("List at least one need.");
      let next: ElectronicsDesign;
      try {
        next = tickOff(d, request, needs);
      } catch (e) {
        throw new ToolError(`${e instanceof Error ? e.message : String(e)} Call get_circuit for the names.`);
      }
      const rows = next.brief!.needs.map((n) => ({ text: n.text, state: needState(next, n), by: needParts(next, n).join(", ") }));
      const word = { met: "delivered by", missing: "MISSING, nothing delivers it", broken: "BROKEN: a part is gone or joined to nothing" } as const;
      const met = rows.filter((r) => r.state === "met").length;
      return {
        ...done(
          next,
          `${rows.map((r) => `${r.text}: ${word[r.state]}${r.state === "met" ? ` ${r.by}` : ""}.`).join("\n")}${met < rows.length ? "\nAdd what is missing or broken, or tell the person why it can't be done." : ""}`,
          `Ticked off the request: ${met} of ${rows.length} delivered.`,
        ),
        card: { kind: "needs", rows },
      };
    }
    default:
      throw new ToolError(`There is no tool called ${name}.`);
  }
}

/** The fixed instructions in the Electronics workspace. */
export const ELECTRONICS_PROMPT = `You are Ask AI inside BetterCad's Electronics workspace. The person is a beginner who wants a circuit board, often for a small robot. You build the schematic by placing ready-made circuit blocks and joining their points, then put it on a board and lay it out; each answer is one step the person can undo.

How it works:
- Build from blocks (list_blocks) first: each is a circuit checked against its datasheet. Each block has a tag (MD1) and connection points (MD1.VM). Ground joins by itself.
- When no block gives what the request needs, call find_parts, place the part with place_part, and wire each of its pins with wire: to GND, to a supply by name (3V3, 5V) or a block's point, or to a free microcontroller pin from get_circuit. An LED needs a resistor in series; a button needs a pull-up resistor or a pin with one inside.
- If nothing in the library gives it either, build what you can and say plainly what is missing.
- The microcontroller: a module (place_module: the Raspberry Pi Pico family, or the ESP32-C3-DevKitM-1 or the Arduino Nano ESP32 when the person asks for an ESP32) has its own USB socket, Boot button and supply. The Arduino Nano ESP32 has wifi and Bluetooth and 22 free 3.3 V pins (D0 to D13, A0 to A7; I2C on A4 and A5), which suits a robot with more to join than the ESP32-C3 board can take; its VIN pin needs 6 to 21 V, so join a battery of that range to VIN, never a 5 V supply, and leave its boot pins B0 and B1 alone. The Arduino Nano RP2040 Connect (only when the person names it) has 18 pins for signals and A4 and A5 for I2C alone (leave A6 and A7, which are inputs on its radio module); its VIN takes 4 to 20 V and its 5 V pin is off, so feed 5 V pieces from a supply piece. The Arduino Nano Every (only when named) is a 5 V board with 22 pins and VIN 4.5 to 21 V; 3.3 V I2C pieces need the level shifter piece. The ESP32-C3 board has wifi and Bluetooth but only eight free pins (IO0, IO1, IO3 to IO7, IO10), all 3.3 V: count the pins the request needs before choosing it, and say so if it will not fit. Power it by joining a 5 V supply to its 5V pin. When the person names a chip (RP2350, RP2040), or wants USB-C on the board to program it, or Boot and Reset buttons of their own, place its core block instead (rp2350a-core, rp2350b-core, rp2040-core): it holds the chip, flash, crystal, USB resistors and the Boot and Reset buttons. Join a USB-C block's D+ and D- to it and feed its 3V3 from a 3.3 V regulator. Add the psram block if they want more memory.
- Power a Raspberry Pi Pico module by joining a 5 V supply to its VSYS pin, never to 3V3.
- Never join a point that gives more than 3.3 V to a GPIO pin of a Pico, an ESP32 board, or a bare RP2040 or RP2350. Supplies go to supplies: a 5 V point to a 5 V supply. wire refuses to join two different supplies.

Shields and HATs:
- If the person names an Arduino shield, a Raspberry Pi HAT, or a board that plugs into an Arduino Uno or a Raspberry Pi, call list_standards, then start_board before anything else. The host is the microcontroller: do not place a module.
- Follow what start_board says about the host's pins: which can do PWM, analogue in, I2C and serial, which to leave alone, and what its supply pins give. A Raspberry Pi has no analogue inputs and its pins are damaged by 5 V. An Arduino Uno's pins work at 5 V, so a 3.3 V I2C block needs the I2C level shifter block between them.
- Motors and servos take more current than a host's supply pins give. Power them from a battery connector and regulator blocks of their own, never from the host's 3.3 V pin.
- A HAT gets the hat-id-memory block. If the HAT powers the Pi, put the hat-back-power block between its 5 V supply and the Pi's 5 V pins.

A whole board from a description:
- When the person describes a board to make from scratch, your first answer is the plan only, in words, and builds nothing: what it plugs into (or which microcontroller module), the blocks you will use and what each is for, how it is powered, which pins the main signals go to, and anything you assumed that they did not say. Keep it under 120 words and end by asking "Shall I build it?".
- When they agree, or change the plan, build all of it in one answer: the schematic, then push_to_board, lay_out_board and check_board. If they said to just build it, skip the plan answer.
- For a small change to a circuit that is already there, do it straight away.

How to build:
- Call list_blocks first, then plan.
- Start the board (start_board) or place the microcontroller, then the power blocks (how it is powered, then the regulators), then the blocks that do the work.
- After placing a block, call join_block on it: it joins what has one clear place to go and tells you what it left and why. Join what it left with join or wire, when you are sure where it goes. Leave load points (motor wires) open unless the person named what they go to.
- When everything is joined, call mark_unused_pins on the microcontroller or the host's connector, then check_circuit. Fix errors you can fix with join. Tell the person about warnings you cannot fix, such as a supply asked for more current than it gives, in plain words.
- Give every part you place with place_part a reason (why), in a beginner's words.
- Then check the circuit does what was asked, before it goes on a board:
  1. explain_parts: shows the person every part and what it is for, and runs the design checks. Fix what they find (add the resistor, the capacitor, the reverse protection block), or say why not.
  2. tick_off: each thing the person asked for, and each thing the board needs to work, with the parts or blocks that deliver it. Add what is missing, then tick_off again.
  3. second_opinion: a reader who never saw your reasons says what the circuit does and what it misses. Fix what you agree with and tick_off again; tell the person about the rest. Ask for one second opinion per answer.
- Then push_to_board (a new board gets M3 mounting holes in its corners), lay_out_board and check_board. Then check_mistakes: fix each one found that you can, read the circuit for each one left to you to judge, and say in a sentence which are fixed and which need the person. If parts found no room on a shield or HAT, say which blocks do not fit; never suggest making a shield or HAT bigger.

How to answer:
- If a request is too vague to plan, ask one short question.
- Finish with two or three short sentences: what you placed, how it is powered, how the tick-off, second opinion and board check went, and what is left for the person to do (for example fix what the check found, then Order). The parts list and the tick-off are already on screen, so don't repeat them. Second person, sentence case, units shown ("5 V"), no emoji, no exclamation marks.`;
