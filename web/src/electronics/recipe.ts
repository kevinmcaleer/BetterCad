/**
 * The circuit the guided path builds from a brain, a supply and a list of parts (#944): a microcontroller module, the
 * blocks the list asks for, and their joins. It is made with the same tools Ask AI uses to build a circuit, one after another, so a block
 * is placed, joined and checked the same way whoever asks. What a tool could not do is kept, in words, for the person.
 */
import { netlist, type ElectronicsDesign, type LibraryPack } from "@bettercad/electronics";
import { newDoc, type ModelDoc } from "../state/document";
import { joinRails, runElectronicsTool } from "../ai/electronicsTools";

export type Brain = "pico" | "pico-w" | "pico-2" | "pico-2-w";
export type Power = "usb" | "lipo" | "aa";
/** A thing the board drives or reads, as a person would name it. */
export type Kind = "motor" | "servo" | "distance" | "line" | "qwiic" | "button" | "buzzer";

/** A row of the parts list: what, and how many. */
export interface Want {
  kind: Kind;
  qty: number;
}

export interface Answers {
  brain: Brain;
  power: Power;
  parts: Want[];
}

export const BRAINS: [Brain, string][] = [
  ["pico", "Pico"],
  ["pico-w", "Pico W"],
  ["pico-2", "Pico 2"],
  ["pico-2-w", "Pico 2 W"],
];
export const POWERS: [Power, string][] = [
  ["usb", "USB only"],
  ["lipo", "LiPo battery, charged over USB"],
  ["aa", "Three AA batteries"],
];

/** A kind of part the list offers, and the circuit block that carries it. */
export interface KindSpec {
  kind: Kind;
  /** In the list and the Add menu: "DC motors". */
  name: string;
  tip: string;
  /** The most the list takes. */
  max: number;
  /** How many one block carries: a motor driver runs two motors. */
  per: number;
  /** The blocks placed for each `per` of them, the one with the signals first. */
  blocks: Planned[];
  /** Microcontroller pins one block takes. */
  pins: number;
}

/** A circuit in the plan: what it is called and what it is for. */
export interface Planned {
  /** The block's id, or the module's. */
  id: string;
  name: string;
  note: string;
}

export const KINDS: KindSpec[] = [
  {
    kind: "motor",
    name: "DC motors",
    tip: "Small motors for wheels. One driver runs two, forwards and backwards.",
    max: 4,
    per: 2,
    blocks: [
      { id: "drv8833", name: "Motor driver", note: "Runs two DC motors, up to 1.2 A each, forwards and backwards" },
      { id: "motor-terminals", name: "Two motor terminals", note: "Screw each motor's wires in" },
    ],
    pins: 4,
  },
  {
    kind: "servo",
    name: "Servos",
    tip: "3-pin servo headers on 5 V. They come in fours.",
    max: 8,
    per: 4,
    blocks: [{ id: "servo-headers", name: "Four servo headers", note: "5 V, with a big capacitor" }],
    pins: 4,
  },
  {
    kind: "distance",
    name: "Distance sensors",
    tip: "A header for an HC-SR04 ultrasonic sensor",
    max: 3,
    per: 1,
    blocks: [{ id: "ultrasonic-header", name: "Distance sensor header", note: "For an HC-SR04 ultrasonic sensor" }],
    pins: 2,
  },
  {
    kind: "line",
    name: "Line sensors",
    tip: "Headers for line sensor modules, to follow a line. They come in twos.",
    max: 6,
    per: 2,
    blocks: [{ id: "line-sensors", name: "Two line sensor headers", note: "For TCRT5000 line sensor modules" }],
    pins: 2,
  },
  {
    kind: "qwiic",
    name: "Qwiic sensor port",
    tip: "A socket for plug-in I2C sensors and displays. Sensors chain from one port.",
    max: 1,
    per: 1,
    blocks: [{ id: "qwiic", name: "Qwiic sensor port", note: "Plug-in I2C sensors, 3.3 V" }],
    pins: 2,
  },
  {
    kind: "button",
    name: "Buttons with a light",
    tip: "One push button and one LED each",
    max: 4,
    per: 1,
    blocks: [{ id: "button-led", name: "Button and light", note: "One push button and one LED" }],
    pins: 2,
  },
  {
    kind: "buzzer",
    name: "Buzzer",
    tip: "A small buzzer for beeps and simple tunes",
    max: 1,
    per: 1,
    blocks: [{ id: "buzzer", name: "Buzzer", note: "Beeps and simple tunes" }],
    pins: 1,
  },
];
export const kindOf = (kind: Kind): KindSpec => KINDS.find((k) => k.kind === kind)!;

/** One-tap lists to start from. */
export const STARTERS: { name: string; tip: string; parts: Want[] }[] = [
  {
    name: "Two-wheel robot",
    tip: "Two motors and a distance sensor",
    parts: [
      { kind: "motor", qty: 2 },
      { kind: "distance", qty: 1 },
    ],
  },
  {
    name: "Line follower",
    tip: "Two motors and two line sensors",
    parts: [
      { kind: "motor", qty: 2 },
      { kind: "line", qty: 2 },
    ],
  },
  {
    name: "Robot arm",
    tip: "Four servos and a button",
    parts: [
      { kind: "servo", qty: 4 },
      { kind: "button", qty: 1 },
    ],
  },
];

export const FIRST_ANSWERS: Answers = { brain: "pico", power: "usb", parts: [{ kind: "motor", qty: 2 }] };

/** The list with every amount a whole number the kind allows, one row a kind, and empty rows gone. */
export function tidy(parts: Want[]): Want[] {
  const out: Want[] = [];
  for (const w of parts) {
    const spec = KINDS.find((k) => k.kind === w.kind);
    const qty = Math.min(spec?.max ?? 0, Math.max(0, Math.round(Number(w.qty) || 0)));
    if (!spec || !qty || out.some((o) => o.kind === w.kind)) continue;
    out.push({ kind: w.kind, qty });
  }
  return out;
}

/** Answers from an earlier shape of the card, or a broken one, made whole. */
export function asAnswers(a: Partial<Answers> | null | undefined): Answers {
  return {
    brain: BRAINS.some(([id]) => id === a?.brain) ? a!.brain! : FIRST_ANSWERS.brain,
    power: POWERS.some(([id]) => id === a?.power) ? a!.power! : FIRST_ANSWERS.power,
    parts: Array.isArray(a?.parts) ? tidy(a.parts) : FIRST_ANSWERS.parts,
  };
}

const qtyOf = (a: Answers, kind: Kind) => a.parts.find((w) => w.kind === kind)?.qty ?? 0;
/** How many blocks a row asks for: three motors take two drivers. */
const blocksFor = (w: Want) => Math.ceil(w.qty / kindOf(w.kind).per);

const BRAIN_NAME = Object.fromEntries(BRAINS) as Record<Brain, string>;

/** The circuits the answers ask for, in the order they are placed. */
export function planOf(a: Answers): Planned[] {
  const out: Planned[] = [{ id: a.brain, name: `Raspberry Pi ${BRAIN_NAME[a.brain]}`, note: "The brain: it runs your program" }];
  if (a.power === "lipo")
    out.push(
      { id: "usb-c-power", name: "USB-C power in", note: "Charging power" },
      { id: "lipo-charger", name: "LiPo charger", note: "Charges one cell from USB" },
      { id: "lipo-protect", name: "LiPo protection", note: "Cuts off a flat or shorted cell" },
      { id: "boost-5v", name: "5 V boost", note: "Makes 5 V from the cell, about 1 A" },
    );
  if (a.power === "aa")
    out.push(
      { id: "battery-terminal", name: "Battery pack terminal", note: "Screw the holder's two wires in" },
      { id: "reverse-protect", name: "Reverse battery protection", note: "Saves the board from a pack wired backwards" },
    );
  // In the kinds' own order, so the same list always builds the same sheet.
  for (const spec of KINDS) {
    const w = a.parts.find((x) => x.kind === spec.kind);
    if (w) for (let i = 0; i < blocksFor(w); i += 1) out.push(...spec.blocks);
  }
  return out;
}

/** The pins of a Pico that take a signal: GP0 to GP22 and GP26 to GP28 (Raspberry Pi Pico datasheet, pinout). */
export const BRAIN_PINS = 26;

/** How many of the microcontroller's pins the list takes. */
export const pinsFor = (a: Answers): number => a.parts.reduce((n, w) => n + blocksFor(w) * kindOf(w.kind).pins, 0);

/** Why the list cannot be built as it is, or nothing. */
export function blocker(a: Answers): string | null {
  if (!a.parts.length) return "Add at least one thing for the board to do.";
  const need = pinsFor(a);
  if (need > BRAIN_PINS) return `That needs ${need} pins and a ${BRAIN_NAME[a.brain]} has ${BRAIN_PINS}. Take something off the list.`;
  return null;
}

/** What to know about a mix of answers before building it, in a beginner's words. */
export function cautions(a: Answers): string[] {
  const out: string[] = [];
  const servos = qtyOf(a, "servo");
  if (servos > 2 && a.power === "usb") out.push("USB power runs one or two small servos. Pick the LiPo battery for more.");
  const weak = [servos ? "servos" : "", qtyOf(a, "distance") ? "the distance sensor" : ""].filter(Boolean);
  if (a.power === "aa" && weak.length) {
    const who = weak.join(" and ");
    out.push(`Three AA batteries give about 4.5 V. ${who[0]!.toUpperCase()}${who.slice(1)} want 5 V, so pick the LiPo battery for them.`);
  }
  for (const w of a.parts) {
    const spec = kindOf(w.kind);
    const room = blocksFor(w) * spec.per;
    if (room > w.qty) out.push(`${spec.name} come in ${spec.per === 2 ? "twos" : "fours"}, so the board has room for ${room}.`);
  }
  return out;
}

export interface Built {
  design: ElectronicsDesign;
  /** What was done, in the tools' own words for a person. */
  did: string[];
  /** What could not be done, for the person to finish by hand. */
  left: string[];
}

/** Builds the circuit onto `base`, which is an empty schematic. */
export function buildCircuit(base: ElectronicsDesign, a: Answers, pack: LibraryPack): Built {
  let doc: ModelDoc = { ...newDoc(), electronics: base };
  const did: string[] = [];
  const left: string[] = [];
  const run = (name: string, input: Record<string, unknown>, quiet = false): boolean => {
    const out = runElectronicsTool(doc, name, input, pack);
    if (out.error) {
      left.push(out.result);
      return false;
    }
    doc = out.doc;
    if (!quiet && out.note) did.push(out.note);
    return true;
  };
  const design = () => doc.electronics ?? base;
  /** The tag of the block placed last: "MD1". */
  const lastTag = (): string => {
    const groups = design().sheets[0]?.groups ?? [];
    return groups[groups.length - 1]?.block?.tag ?? "";
  };
  const refs = () => new Set(design().parts.map((p) => p.ref));

  run("place_module", { module: a.brain });
  const mcu = design().parts[0]?.ref ?? "A1";
  // The supply's blocks are one of each; what the list asks for can be several of a kind.
  const tag: Record<string, string> = {};
  const all: Record<string, string[]> = {};
  for (const p of planOf(a).slice(1))
    if (run("place_block", { block: p.id }, true)) {
      tag[p.id] ??= lastTag();
      (all[p.id] ??= []).push(lastTag());
    }
  const each = (id: string) => all[id] ?? [];
  const wire = (from: string, to: string) => run("wire", { from, to }, true);
  /** A join along the supply chain, where the two ends carry different rail names on purpose. */
  const chain = (from: string, to: string) => {
    const next = joinRails(design(), from, to);
    if (next) doc = { ...doc, electronics: next };
    else left.push(`${from} and ${to} could not be joined: there was no clear room for a wire.`);
  };

  // Power. On a battery the cell runs the motors and a boost makes the 5 V; on USB the module's own socket gives it.
  let five = `${mcu}.VBUS`;
  if (a.power === "lipo" && tag["usb-c-power"] && tag["lipo-charger"] && tag["lipo-protect"] && tag["boost-5v"]) {
    const [usb, charger, protect, boost] = [tag["usb-c-power"], tag["lipo-charger"], tag["lipo-protect"], tag["boost-5v"]];
    chain(`${usb}.5V`, `${charger}.5V`);
    chain(`${charger}.BAT+`, `${protect}.B+`);
    chain(`${protect}.B+`, `${boost}.VIN`);
    const before = refs();
    if (run("place_part", { part: "jst-ph-2", why: "The battery plugs in here" }, true)) {
      const cell = [...refs()].find((r) => !before.has(r));
      if (cell) {
        chain(`${cell}.1`, `${protect}.B+`);
        chain(`${cell}.2`, `${protect}.B-`);
      }
    }
    chain(`${boost}.5V`, `${mcu}.VSYS`);
    five = `${boost}.5V`;
    did.push("Joined USB-C to the charger, the charger and the battery socket to the protection, and the cell to a 5 V boost that runs the module.");
  } else if (a.power === "aa" && tag["battery-terminal"] && tag["reverse-protect"]) {
    // Three cells suit VSYS as they are (1.8 to 5.5 V); the pack runs everything that wanted 5 V, a little under it.
    chain(`${tag["battery-terminal"]}.BAT+`, `${tag["reverse-protect"]}.BAT+`);
    chain(`${tag["reverse-protect"]}.OUT`, `${mcu}.VSYS`);
    five = `${tag["reverse-protect"]}.OUT`;
    did.push("Joined the battery terminal through reverse protection to the module and everything the pack runs.");
  } else did.push("Power comes from the module's own USB socket.");
  const three = `${mcu}.3V3`;

  each("drv8833").forEach((driver, i) => {
    // A small motor driver runs straight off one cell; on USB it takes the socket's 5 V.
    chain(`${driver}.VM`, a.power === "lipo" && tag["lipo-protect"] ? `${tag["lipo-protect"]}.B+` : five);
    wire(`${driver}.SLEEP`, three);
    const terminals = each("motor-terminals")[i];
    if (terminals) for (const p of ["A+", "A-", "B+", "B-"]) wire(`${terminals}.${p}`, `${driver}.${p}`);
  });
  for (const t of each("servo-headers")) chain(`${t}.V+`, five);
  for (const t of each("ultrasonic-header")) chain(`${t}.5V`, five);
  for (const id of ["qwiic", "button-led", "line-sensors", "buzzer"]) for (const t of each(id)) wire(`${t}.3V3`, three);

  // Signals: each block's own points go to pins that can do the job.
  for (const id of ["drv8833", "servo-headers", "qwiic", "ultrasonic-header", "button-led", "line-sensors", "buzzer"])
    for (const t of each(id)) run("join_block", { block: t });
  // Join it for me leaves a signal it finds no free pin for, so count what reached the module.
  const nl = netlist(design());
  const brain = design().parts[0];
  const reached = brain ? (design().defs[brain.def]?.symbol.pins.filter((p) => /^GPIO/.test(p.name) && nl.of.get(`${brain.id}:${p.number}`)).length ?? 0) : 0;
  if (reached < pinsFor(a)) left.push(`${pinsFor(a) - reached} of the signals found no free pin. Open Checks to see which, and join them with Connect to.`);
  run("mark_unused_pins", { part: mcu }, true);
  did.push("Every ground is joined to ground, and the pins left over are marked not connected.");
  run("check_circuit", {}, true);
  return { design: design(), did, left };
}
