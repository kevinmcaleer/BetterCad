/**
 * The circuit the guided path builds from four answers (#944): a microcontroller module, the blocks the answers ask
 * for, and their joins. It is made with the same tools Ask AI uses to build a circuit, one after another, so a block
 * is placed, joined and checked the same way whoever asks. What a tool could not do is kept, in words, for the person.
 */
import type { ElectronicsDesign, LibraryPack } from "@bettercad/electronics";
import { newDoc, type ModelDoc } from "../state/document";
import { joinRails, runElectronicsTool } from "../ai/electronicsTools";

export type Brain = "pico" | "pico-w" | "pico-2" | "pico-2-w";
export type Power = "usb" | "lipo" | "aa";
export type Extra = "qwiic" | "ultrasonic" | "button" | "line" | "buzzer";

export interface Answers {
  brain: Brain;
  motors: boolean;
  servos: boolean;
  power: Power;
  extras: Extra[];
}

export const FIRST_ANSWERS: Answers = { brain: "pico", motors: true, servos: false, power: "usb", extras: [] };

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
export const EXTRAS: [Extra, string][] = [
  ["qwiic", "Qwiic sensor port"],
  ["ultrasonic", "Distance sensor"],
  ["button", "Button and light"],
  ["line", "Two line sensors"],
  ["buzzer", "Buzzer"],
];

/** A circuit in the plan: what it is called and what it is for. */
export interface Planned {
  /** The block's id, or the module's. */
  id: string;
  name: string;
  note: string;
}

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
  if (a.motors)
    out.push(
      { id: "drv8833", name: "Two DC motors", note: "Up to 1.2 A each, forwards and backwards" },
      { id: "motor-terminals", name: "Two motor terminals", note: "Screw each motor's wires in" },
    );
  if (a.servos) out.push({ id: "servo-headers", name: "Four servo headers", note: "5 V, with a big capacitor" });
  if (a.extras.includes("qwiic")) out.push({ id: "qwiic", name: "Qwiic sensor port", note: "Plug-in I2C sensors, 3.3 V" });
  if (a.extras.includes("ultrasonic")) out.push({ id: "ultrasonic-header", name: "Distance sensor header", note: "For an HC-SR04 ultrasonic sensor" });
  if (a.extras.includes("button")) out.push({ id: "button-led", name: "Button and light", note: "One push button and one LED" });
  if (a.extras.includes("line")) out.push({ id: "line-sensors", name: "Two line sensor headers", note: "For TCRT5000 line sensor modules" });
  if (a.extras.includes("buzzer")) out.push({ id: "buzzer", name: "Buzzer", note: "Beeps and simple tunes" });
  return out;
}

/** What to know about a mix of answers before building it, in a beginner's words. */
export function cautions(a: Answers): string[] {
  const out: string[] = [];
  if (a.servos && a.power === "usb") out.push("USB power runs one or two small servos. Pick the LiPo battery for more.");
  const weak = [a.servos ? "servos" : "", a.extras.includes("ultrasonic") ? "the distance sensor" : ""].filter(Boolean);
  if (a.power === "aa" && weak.length) {
    const who = weak.join(" and ");
    out.push(`Three AA batteries give about 4.5 V. ${who[0]!.toUpperCase()}${who.slice(1)} want 5 V, so pick the LiPo battery for them.`);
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
  const tag: Record<string, string> = {};
  for (const p of planOf(a).slice(1)) if (run("place_block", { block: p.id }, true)) tag[p.id] = lastTag();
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

  if (tag.drv8833) {
    // A small motor driver runs straight off one cell; on USB it takes the socket's 5 V.
    chain(`${tag.drv8833}.VM`, a.power === "lipo" && tag["lipo-protect"] ? `${tag["lipo-protect"]}.B+` : five);
    wire(`${tag.drv8833}.SLEEP`, three);
    if (tag["motor-terminals"]) for (const p of ["A+", "A-", "B+", "B-"]) wire(`${tag["motor-terminals"]}.${p}`, `${tag.drv8833}.${p}`);
  }
  if (tag["servo-headers"]) chain(`${tag["servo-headers"]}.V+`, five);
  if (tag.qwiic) wire(`${tag.qwiic}.3V3`, three);
  if (tag["ultrasonic-header"]) chain(`${tag["ultrasonic-header"]}.5V`, five);
  if (tag["button-led"]) wire(`${tag["button-led"]}.3V3`, three);
  if (tag["line-sensors"]) wire(`${tag["line-sensors"]}.3V3`, three);
  if (tag.buzzer) wire(`${tag.buzzer}.3V3`, three);

  // Signals: each block's own points go to pins that can do the job.
  for (const id of ["drv8833", "servo-headers", "qwiic", "ultrasonic-header", "button-led", "line-sensors", "buzzer"])
    if (tag[id]) run("join_block", { block: tag[id] });
  run("mark_unused_pins", { part: mcu }, true);
  did.push("Every ground is joined to ground, and the pins left over are marked not connected.");
  run("check_circuit", {}, true);
  return { design: design(), did, left };
}
