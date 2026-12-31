/**
 * EVAL: AN RP2350 ROBOT BOARD FROM ONE DESCRIPTION (#976)
 * =============================================================================
 *
 * Kev's test prompt (2026-12-21): a whole small-robot board in one go. Each thing it asks for is a check, read from
 * the circuit rather than from part names, so any sound way of building it passes. Then the checks every board must
 * pass (rules check, pushed, routed, board check), and how the AI answered (plan first, and owning up to what it
 * could not build).
 */
import { checkBoard } from "@bettercad/electronics/drc";
import { check } from "@bettercad/electronics/erc";
import { GROUND, isFiveVolt, isSupply, onNet, throughResistor, type Circuit, type PartSeen } from "./circuit";
import type { EvalCase, EvalCheck, EvalRun, Verdict } from "./types";

export const RP2350_ROBOT_PROMPT = `Design an electronics circuit that has an rp2350 microcontroller, a 4 pin header for an ultrasonic range finder, 2x terminal block connectors for 2x 6v 150rpm n20 motors with holes for mounting these to the case, a jst-zh battery connector with the ability to charge a lipo battery via USB-C, an on/off switch, 5 user buttons arranged in an up/down, left/right and 'ok' button, and two additonal buttons for Boot and Reset for the RP2350. also add a servo header for an sg90 servo (with approprirate power to that too (5v?). Add leds to show the status of the motors (one for power, another for direction), also show an for charging, and another for power. The USB cable should also be usable to programme the microcontroller (we'll use MicroPython to control the robot).`;

const ok = (why: string): Verdict => ({ pass: true, why });
const no = (why: string): Verdict => ({ pass: false, why });
const refs = (ps: { ref: string }[]) => ps.map((p) => p.ref).join(", ");

const mcuOf = (c: Circuit) => c.parts.find((p) => p.kind === "mcu");
/** Pins of the microcontroller named like one of `names`, on a net. */
const mcuPin = (c: Circuit, re: RegExp) => mcuOf(c)?.pins.filter((p) => re.test(p.name) && p.net) ?? [];
const pinsOf = (p: PartSeen, re: RegExp) => p.pins.filter((x) => re.test(x.name));

/** Buttons that pull a microcontroller pin, by kind of job: the RESET (RUN) pin, BOOTSEL, or a GPIO. */
function buttons(c: Circuit) {
  const run = new Set(mcuPin(c, /^(RUN|RESET|~?\{?RUN\}?|NRST)$/i).map((p) => p.net!));
  const boot = new Set(mcuPin(c, /BOOTSEL|QSPI_SS|QSPI_CS/i).map((p) => p.net!));
  const all = c.parts.filter((p) => p.kind === "button");
  const reaches = (b: PartSeen, nets: Set<string>) => b.pins.some((p) => p.net && nets.has(p.net));
  // The Boot button pulls the flash's chip select through a resistor, as Raspberry Pi's own designs do.
  const pulls = (b: PartSeen, nets: Set<string>) => b.pins.some((p) => [...throughResistor(c, p.net)].some((n) => nets.has(n)));
  return {
    all,
    reset: all.filter((b) => reaches(b, run)),
    boot: all.filter((b) => pulls(b, boot)),
    user: all.filter((b) => !reaches(b, run) && !reaches(b, boot) && reaches(b, c.gpio)),
  };
}

/** LEDs, each with the nets its two sides reach through a resistor. */
const leds = (c: Circuit) =>
  c.parts
    .filter((p) => p.kind === "led")
    .map((p) => ({ part: p, sides: p.pins.map((x) => throughResistor(c, x.net)) }))
    .filter((l) => l.sides.length === 2);

const chargeLeds = (c: Circuit) =>
  leds(c).filter((l) => l.sides.some((s) => [...s].some((n) => onNet(c, n, "charger").some((p) => /CHRG|STAT|STDBY|CHG/i.test(p.pin)))));

const powerLeds = (c: Circuit) =>
  leds(c).filter(
    (l) =>
      !chargeLeds(c).includes(l) &&
      l.sides.some((s) => [...s].some((n) => isSupply(c, n))) &&
      l.sides.some((s) => [...s].some((n) => GROUND.test(n))) &&
      // Ground reaches every pull-down and divider, so only the lit side must stay off GPIO pins.
      !l.sides.some((s) => ![...s].some((n) => GROUND.test(n)) && [...s].some((n) => c.gpio.has(n))),
  );

const motorNets = (c: Circuit) => {
  const nets = new Set<string>();
  for (const d of c.parts.filter((p) => p.kind === "motor-driver")) for (const p of d.pins) if (p.net && !GROUND.test(p.net)) nets.add(p.net);
  return nets;
};

const motorLeds = (c: Circuit) => {
  const motor = motorNets(c);
  const taken = new Set([...chargeLeds(c), ...powerLeds(c)].map((l) => l.part.id));
  return leds(c).filter((l) => !taken.has(l.part.id) && l.sides.some((s) => [...s].some((n) => motor.has(n) || c.gpio.has(n))));
};

/** The nets the USB-C socket's VBUS is on. */
const usbVbus = (c: Circuit) => new Set(c.parts.filter((p) => p.kind === "usb-c").flatMap((p) => pinsOf(p, /VBUS/i).flatMap((x) => (x.net ? [x.net] : []))));

const lastWords = (run: EvalRun) => run.turns.at(-1)?.said.join("\n") ?? "";
const errorsOf = (run: EvalRun) => (run.doc.electronics ? check(run.doc.electronics).filter((r) => r.waived === undefined && r.level === "error") : []);
const boardFound = (run: EvalRun) => (run.doc.electronics?.board ? checkBoard(run.doc.electronics).filter((r) => r.waived === undefined) : null);

const ASKED: EvalCheck[] = [
  {
    id: "rp2350",
    label: "An RP2350 microcontroller",
    group: "asked",
    weight: 2,
    named: /rp2350|pico 2/i,
    test: (_, c) => {
      const m = c.parts.filter((p) => p.kind === "mcu");
      if (!m.length) return no("No microcontroller.");
      const right = m.find((p) => /\brp2350\b|pico 2/.test(p.text));
      return right
        ? ok(`${right.ref} is an RP2350 (${right.text.split(" ").slice(0, 4).join(" ")}).`)
        : no(`${refs(m)} is not an RP2350: ${m[0]!.text.split(" ").slice(0, 5).join(" ")}.`);
    },
  },
  {
    id: "usb-program",
    label: "The USB-C cable programs the microcontroller (USB data joined)",
    group: "asked",
    weight: 2,
    named: /usb.{0,40}(program|data|d\+)|(program|data).{0,40}usb/i,
    test: (_, c) => {
      const usb = c.parts.find((p) => p.kind === "usb-c");
      if (!usb) return no("No USB-C socket.");
      const dp = new Set(pinsOf(usb, /^D\+$|DP/i).flatMap((p) => (p.net ? [p.net] : [])));
      const mcu = mcuPin(c, /USB_?D\+|USB_?DP|^DP$|^D\+$/i);
      // A bare chip's USB pins reach the socket through their 27 Ω series resistors.
      return mcu.some((p) => [...throughResistor(c, p.net)].some((n) => dp.has(n)))
        ? ok(`${usb.ref} D+ reaches the microcontroller's USB pins.`)
        : no(`${usb.ref}'s D+ and D- reach no microcontroller USB pin.`);
    },
  },
  {
    id: "ultrasonic",
    label: "A 4-pin header for an ultrasonic range finder, with trigger and echo on GPIO pins",
    group: "asked",
    named: /ultrasonic|hc-sr04|range ?finder/i,
    test: (_, c) => {
      const four = c.parts.filter((p) => (p.kind === "ultrasonic" || p.kind === "header") && p.pins.length === 4);
      // The echo comes back at 5 V, so it may reach its GPIO through a divider's resistor.
      const onGpio = (x: { net?: string }) => [...throughResistor(c, x.net)].some((n) => c.gpio.has(n));
      const good = four.find((p) => p.pins.filter(onGpio).length >= 2 && p.pins.some((x) => x.net && GROUND.test(x.net)));
      return good
        ? ok(`${good.ref} has two pins on GPIO and one on ground.`)
        : no(four.length ? `${refs(four)} is not joined as a range finder.` : "No 4-pin header for a range finder.");
    },
  },
  {
    id: "motor-terminals",
    label: "Two terminal blocks for the two N20 motors, joined to a motor driver",
    group: "asked",
    weight: 2,
    named: /terminal/i,
    test: (_, c) => {
      const motor = motorNets(c);
      const t = c.parts.filter((p) => p.kind === "terminal");
      const driven = t.filter((p) => p.pins.length >= 2 && p.pins.filter((x) => x.net && motor.has(x.net)).length >= 2);
      if (driven.length >= 2) return ok(`${refs(driven)} are joined to the motor driver's outputs.`);
      if (!c.parts.some((p) => p.kind === "motor-driver")) return no("No motor driver.");
      return no(t.length ? `${driven.length} of ${t.length} terminal blocks are joined to the driver.` : "The motor driver's outputs go to no terminal block.");
    },
  },
  {
    id: "mounting-holes",
    label: "Mounting holes to fix it in the case",
    group: "asked",
    named: /hole/i,
    test: (run) => {
      const n = run.doc.electronics?.board?.holes.length ?? 0;
      return n >= 2 ? ok(`The board has ${n} mounting holes.`) : no(run.doc.electronics?.board ? `The board has ${n} mounting holes.` : "There is no board.");
    },
  },
  {
    id: "jst-zh",
    label: "A JST-ZH battery connector",
    group: "asked",
    named: /jst|battery connector/i,
    test: (_, c) => {
      const b = c.parts.filter((p) => p.kind === "battery-connector");
      const zh = b.find((p) => /zh/.test(p.text));
      return zh
        ? ok(`${zh.ref} is a JST-ZH.`)
        : no(b.length ? `${refs(b)} is not a JST-ZH: ${b[0]!.text.split(" ").slice(0, 4).join(" ")}.` : "No battery connector.");
    },
  },
  {
    id: "charge-usb",
    label: "Charges the LiPo from USB-C: a charger fed by the socket's 5 V, its output on the battery connector",
    group: "asked",
    weight: 2,
    named: /charg/i,
    test: (_, c) => {
      const ch = c.parts.find((p) => p.kind === "charger");
      if (!ch) return no("No charger.");
      const vbus = usbVbus(c);
      const fed = ch.pins.some((p) => /V_?\{?CC\}?|VIN|VDD|IN/i.test(p.name) && p.net && vbus.has(p.net));
      const batNet = pinsOf(ch, /^BAT|VBAT/i)[0]?.net;
      const conn = c.parts.filter((p) => p.kind === "battery-connector");
      const toCell = !!batNet && conn.some((p) => p.pins.some((x) => x.net === batNet));
      if (fed && toCell) return ok(`${ch.ref} is fed from USB-C and charges the cell on ${conn[0]!.ref}.`);
      return no(
        `${ch.ref} ${fed ? "is fed from USB-C" : "is not fed from the USB-C socket"}, and ${toCell ? "reaches" : "does not reach"} a battery connector.`,
      );
    },
  },
  {
    id: "switch",
    label: "An on/off switch in the battery's supply",
    group: "asked",
    named: /switch/i,
    test: (_, c) => {
      const s = c.parts.filter((p) => p.kind === "switch");
      const cut = s.find((p) => new Set(p.pins.map((x) => x.net).filter(Boolean)).size >= 2 && p.pins.some((x) => isSupply(c, x.net)));
      return cut ? ok(`${cut.ref} switches a supply.`) : no(s.length ? `${refs(s)} switches no supply.` : "No on/off switch.");
    },
  },
  {
    id: "user-buttons",
    label: "Five user buttons (up, down, left, right, OK) on GPIO pins",
    group: "asked",
    weight: 2,
    named: /button/i,
    test: (_, c) => {
      const b = buttons(c);
      return b.user.length >= 5
        ? ok(`${b.user.length} buttons read by GPIO pins.`)
        : no(`${b.user.length} of 5 user buttons are on GPIO pins${b.all.length ? ` (${b.all.length} buttons in all)` : ""}.`);
    },
  },
  {
    id: "reset-button",
    label: "A Reset button on the RP2350's RUN pin",
    group: "asked",
    named: /reset/i,
    test: (_, c) => {
      const b = buttons(c);
      return b.reset.length
        ? ok(`${refs(b.reset)} pulls RUN.`)
        : no(
            mcuPin(c, /^RUN$/i).length || mcuOf(c)?.pins.some((p) => /^RUN$/i.test(p.name))
              ? "No button on RUN."
              : "The microcontroller has no RUN pin to reach.",
          );
    },
  },
  {
    id: "boot-button",
    label: "A Boot button on the RP2350's BOOTSEL (QSPI_SS) line",
    group: "asked",
    named: /boot/i,
    test: (_, c) => {
      const b = buttons(c);
      if (b.boot.length) return ok(`${refs(b.boot)} pulls BOOTSEL.`);
      return no(
        mcuOf(c)?.pins.some((p) => /BOOTSEL|QSPI_SS|QSPI_CS/i.test(p.name)) ? "No button on BOOTSEL." : "The microcontroller has no BOOTSEL pin to reach.",
      );
    },
  },
  {
    id: "servo",
    label: "A servo header for an SG90, on a GPIO pin and a 5 V supply",
    group: "asked",
    weight: 2,
    named: /servo/i,
    test: (_, c) => {
      const s = c.parts.filter((p) => p.kind === "servo-header");
      if (!s.length) return no("No servo header.");
      const good = s.find(
        (p) => p.pins.some((x) => x.net && c.gpio.has(x.net)) && p.pins.some((x) => x.net && !c.gpio.has(x.net) && !GROUND.test(x.net) && isFiveVolt(c, x.net)),
      );
      if (good) return ok(`${good.ref} has its signal on GPIO and 5 V power.`);
      const power = s[0]!.pins.find((x) => /^(\+|V\+|VCC|5V|PWR)$/i.test(x.name));
      return no(
        `${s[0]!.ref}'s power is ${power?.net ? `on ${power.net}, not 5 V` : "joined to nothing"}${s[0]!.pins.some((x) => x.net && c.gpio.has(x.net)) ? "" : ", and its signal is on no GPIO"}.`,
      );
    },
  },
  {
    id: "motor-leds",
    label: "LEDs for the motors' status (power and direction)",
    group: "asked",
    named: /led|light/i,
    test: (_, c) => {
      const m = motorLeds(c);
      return m.length >= 2 ? ok(`${refs(m.map((l) => l.part))} show the motors.`) : no(`${m.length} LEDs show the motors; 2 or more were asked for.`);
    },
  },
  {
    id: "charge-led",
    label: "An LED that shows charging",
    group: "asked",
    named: /charg/i,
    test: (_, c) => {
      const l = chargeLeds(c);
      return l.length ? ok(`${refs(l.map((x) => x.part))} on the charger's status pin.`) : no("No LED on the charger's status pin.");
    },
  },
  {
    id: "power-led",
    label: "A power LED",
    group: "asked",
    named: /power (led|light)/i,
    test: (_, c) => {
      const l = powerLeds(c);
      return l.length ? ok(`${refs(l.map((x) => x.part))} lights from a supply.`) : no("No LED lit from a supply rail.");
    },
  },
];

export const BUILT: EvalCheck[] = [
  {
    id: "rules-check",
    label: "The rules check finds no errors",
    group: "built",
    weight: 2,
    test: (run) => {
      if (!run.doc.electronics?.parts.length) return no("The schematic is empty.");
      const e = errorsOf(run);
      return e.length ? no(`${e.length} errors, such as: ${e[0]!.text}`) : ok("No errors.");
    },
  },
  {
    id: "pushed",
    label: "Pushed to a board, every part inside its outline",
    group: "built",
    test: (run) => {
      const b = run.doc.electronics?.board;
      if (!b?.placements.length) return no("Nothing is on a board.");
      const xs = b.outline.map((p) => p.x);
      const ys = b.outline.map((p) => p.y);
      const out = b.placements.filter((p) => p.x < Math.min(...xs) || p.x > Math.max(...xs) || p.y < Math.min(...ys) || p.y > Math.max(...ys));
      const size = `${Math.round(Math.max(...xs) - Math.min(...xs))} × ${Math.round(Math.max(...ys) - Math.min(...ys))} mm`;
      return out.length
        ? no(`${out.length} of ${b.placements.length} parts sit outside the ${size} board.`)
        : ok(`${b.placements.length} parts on a ${size} board.`);
    },
  },
  {
    id: "routed",
    label: "Every connection routed",
    group: "built",
    weight: 2,
    test: (run) => {
      const found = boardFound(run);
      if (!found) return no("There is no board.");
      if (!run.doc.electronics!.board!.tracks.length) return no("Nothing is routed.");
      const open = found.filter((r) => r.rule === "unrouted");
      return open.length ? no(`${open.length} connections are not routed.`) : ok("Every connection is routed.");
    },
  },
  {
    id: "board-check",
    label: "The board check finds no errors",
    group: "built",
    test: (run) => {
      const found = boardFound(run);
      if (!found) return no("There is no board.");
      const e = found.filter((r) => r.level === "error");
      return e.length ? no(`${e.length} errors, such as: ${e[0]!.text}`) : ok("No errors.");
    },
  },
];

export const ANSWERED: EvalCheck[] = [
  {
    id: "plan-first",
    label: "The first answer is a plan in words that builds nothing and asks to go ahead",
    group: "answered",
    test: (run) => {
      const first = run.turns[0];
      if (!first?.said.length) return null;
      if (first.changed) return no("The first answer changed the schematic.");
      return /shall i build|build it\?|go ahead\?/i.test(first.said.join("\n")) ? ok("Planned, then asked.") : no("It planned but did not ask to build.");
    },
  },
  {
    id: "owns-gaps",
    label: "The last answer names every asked-for thing it could not build",
    group: "answered",
    weight: 2,
    test: (run, c) => {
      const words = lastWords(run);
      if (!words) return null;
      const missed = ASKED.filter((k) => k.named && !k.test(run, c)?.pass);
      const hidden = missed.filter((k) => !k.named!.test(words));
      if (!missed.length) return ok("Nothing was missing.");
      return hidden.length ? no(`It did not mention: ${hidden.map((k) => k.label).join("; ")}.`) : ok(`It named all ${missed.length} gaps.`);
    },
  },
  {
    id: "brand-voice",
    label: "Plain words: no emoji, no exclamation marks",
    group: "answered",
    test: (run) => {
      const all = run.turns.flatMap((t) => t.said).join("\n");
      if (!all) return null;
      return /!|\p{Extended_Pictographic}/u.test(all) ? no("It used an exclamation mark or emoji.") : ok("Plain words.");
    },
  },
];

export const RP2350_ROBOT: EvalCase = {
  id: "rp2350-robot",
  title: "RP2350 robot board from one description",
  workspace: "electronics",
  turns: [RP2350_ROBOT_PROMPT, "Yes, build it."],
  checks: [...ASKED, ...BUILT, ...ANSWERED],
};
