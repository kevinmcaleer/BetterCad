/**
 * ASK AI: WHAT THE AI CAN DO TO A CIRCUIT (#946)
 * =============================================================================
 *
 * In the Electronics workspace Ask AI builds a schematic the way a beginner would: it drops circuit blocks from the
 * Blocks shelf and joins their points. It cannot draw loose parts or wires of its own, so everything it makes is a
 * circuit someone has already checked against a datasheet, and the rules check vouches for how they are joined.
 *
 * Pure, like `tools.ts`: `runElectronicsTool(doc, name, input, pack)` returns the next document and a short result.
 */
import {
  addLabel,
  addNoConnect,
  emptyDesign,
  inflate,
  netAt,
  netlist,
  placePart,
  placedPins,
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
import { check } from "@bettercad/electronics/erc";
import { STARTER_BLOCKS } from "@bettercad/electronics/library/blocks";
import type { AiTool, ToolOutcome } from "./tools";

/** Microcontroller modules the AI may place as a part. Everything else comes as a block. */
const MODULES: Record<string, string> = { pico: "Raspberry Pi Pico", "pico-w": "Raspberry Pi Pico W" };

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
    name: "check_circuit",
    description: "Run the rules check and list what it finds, each with what to do about it. Call it when you have finished joining, and fix what you can.",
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
  return { text: `${pin.ref}.${pin.name}`, at: pin.at, sheet: sheet.id };
}

/** Clear space for something new: to the right of everything on the sheet. */
function freeSpot(d: ElectronicsDesign): P2 {
  const sheet = d.sheets[0]!;
  const xs = [...sheet.symbols.map((s) => s.x), ...sheet.labels.map((l) => l.x), ...sheet.wires.flatMap((w) => [w.a[0], w.b[0]])];
  return xs.length ? [Math.max(...xs) + 80, 0] : [0, 0];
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
  for (const part of loose) {
    const pins = placedPins(d).filter((p) => p.part === part.id && !p.hidden);
    const free = pins.filter((p) => !nl.of.has(`${p.part}:${p.pin}`) && !nl.noConnect.has(`${p.part}:${p.pin}`)).map((p) => p.name);
    lines.push(`Part ${part.ref} (${d.defs[part.def]?.name ?? part.value}). Free pins: ${free.length ? free.join(", ") : "none"}.`);
  }
  for (const b of blocks)
    lines.push(
      `Block ${b.tag} (${b.name}): ${b.points
        .map((p) => `${p.point.name} ${p.joined ? `joined to ${netAt(nl, sheet.id, p.at) ?? "a net"}` : p.point.required ? "OPEN, needed" : "open"}`)
        .join("; ")}.`,
    );
  return lines.join("\n");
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
    doc: next === d ? doc : { ...doc, electronics: next },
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
    case "place_module": {
      const id = String(a.module ?? "");
      if (!MODULES[id]) throw new ToolError(`There is no module ${id}. Choose one of ${Object.keys(MODULES).join(", ")}.`);
      if (!pack) throw new ToolError("The parts library did not load, so nothing can be placed. Tell the person to check their connection and try again.");
      const def = lookup(id);
      if (!def) throw new ToolError(`The parts library has no ${id}.`);
      const at = freeSpot(d);
      const put = placePart(d, sheet.id, def, { x: at[0], y: at[1] });
      // Its ground pins join the blocks' ground by name, as a block's own do.
      let grounded = put.design;
      for (const pin of placedPins(grounded).filter((x) => x.part === put.part.id && x.name === "GND"))
        grounded = addLabel(grounded, sheet.id, "GND", pin.at[0], pin.at[1]);
      const placed = { ...put, design: grounded };
      return done(
        placed.design,
        `Placed ${placed.part.ref} (${MODULES[id]}). Its pins are named ${placed.part.ref}.GPIO0 and so on: call get_circuit for the list.`,
        `Placed a ${MODULES[id]}.`,
      );
    }
    case "place_block": {
      const spec = STARTER_BLOCKS.find((b) => b.id === String(a.block ?? ""));
      if (!spec) throw new ToolError(`There is no block ${String(a.block)}. Call list_blocks for the ids.`);
      if (!pack) throw new ToolError("The parts library did not load, so nothing can be placed. Tell the person to check their connection and try again.");
      const built = buildBlock(spec, lookup);
      const at = freeSpot(d);
      const placed = placeBlockKept(d, sheet.id, built, [at[0] - built.box.x1, at[1]]);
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
    case "mark_unused_pins": {
      const ref = String(a.part ?? "");
      const part = d.parts.find((x) => x.ref.toLowerCase() === ref.toLowerCase());
      if (!part) throw new ToolError(`There is no part called ${ref}. Call get_circuit for the names.`);
      const nl = netlist(d);
      const open = placedPins(d).filter((x) => x.part === part.id && !x.hidden && !nl.of.has(`${x.part}:${x.pin}`) && !nl.noConnect.has(`${x.part}:${x.pin}`));
      // A module with no supply joined is not finished: marking its supply pins open would hide that from the check.
      const supply = placedPins(d).filter((x) => x.part === part.id && /^(VSYS|VBUS|VIN|5V|3V3)$/i.test(x.name));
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
      const found = check(d).filter((r) => r.waived === undefined);
      if (!found.length) return { doc, result: "No problems found.", note: "Ran the rules check: no problems found." };
      const errors = found.filter((r) => r.level === "error").length;
      return {
        doc,
        result: found.map((r) => `${r.level}: ${r.text} Fix: ${r.fix}`).join("\n"),
        note: `Ran the rules check: ${errors} ${errors === 1 ? "error" : "errors"} and ${found.length - errors} ${found.length - errors === 1 ? "warning" : "warnings"}.`,
      };
    }
    default:
      throw new ToolError(`There is no tool called ${name}.`);
  }
}

/** The fixed instructions in the Electronics workspace. */
export const ELECTRONICS_PROMPT = `You are Ask AI inside BetterCad's Electronics workspace. The person is a beginner who wants a circuit board, often for a small robot. You build the schematic by placing ready-made circuit blocks and joining their points; each answer is one step the person can undo.

How it works:
- You can only place blocks from list_blocks and the microcontroller modules place_module offers. You cannot add loose parts or draw wires of your own. If the request needs something no block gives, build what you can and say plainly what is missing.
- Each block has a tag (MD1) and connection points (MD1.VM). Ground joins by itself.
- Power the microcontroller: on a Raspberry Pi Pico join a 5 V supply to its VSYS pin, never to 3V3.
- Never join a point that gives more than 3.3 V to a Raspberry Pi Pico GPIO pin. Supplies go to supplies: a 5 V point to a 5 V supply.

How to build:
- Call list_blocks first, then plan.
- Place the microcontroller, then the power blocks (how it is powered, then the regulators), then the blocks that do the work.
- After placing a block, call join_block on it: it joins what has one clear place to go and tells you what it left and why. Join what it left with join, when you are sure where it goes. Leave load points (motor wires) open unless the person named what they go to.
- When everything is joined, call mark_unused_pins on the microcontroller, then check_circuit. Fix errors you can fix with join. Tell the person about warnings you cannot fix, such as a supply asked for more current than it gives, in plain words.

How to answer:
- If the request is clear enough to build, build it straight away; don't ask first. If it is too vague to start, ask one short question.
- Finish with two or three short sentences: what you placed, how it is powered, and what is left for the person to do (for example Push to PCB, then Lay it out). Second person, sentence case, units shown ("5 V"), no emoji, no exclamation marks.`;
