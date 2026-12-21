/**
 * ASK AI EVALS: WHAT A CIRCUIT HOLDS, IN TERMS A CHECK CAN ASK ABOUT
 * =============================================================================
 *
 * An eval asks "is there a charger fed from the USB-C socket?" rather than "is there a part called U3?", because the
 * AI may build the same circuit from different blocks. `readCircuit` turns a design into parts, each with a kind
 * guessed from its library name, and nets, each with the pins on it. Pure.
 */
import { netlist, type ElectronicsDesign } from "@bettercad/electronics";

export type Kind =
  | "mcu"
  | "usb-c"
  | "charger"
  | "battery-connector"
  | "switch"
  | "button"
  | "led"
  | "resistor"
  | "motor-driver"
  | "terminal"
  | "servo-header"
  | "ultrasonic"
  | "header"
  | "boost"
  | "other";

export interface PinOn {
  name: string;
  /** The net's name, or none when nothing is joined to the pin. */
  net?: string;
}

export interface PartSeen {
  id: string;
  ref: string;
  kind: Kind;
  /** The library name, value and keywords, lower case: what the checks search. */
  text: string;
  pins: PinOn[];
}

export interface Circuit {
  parts: PartSeen[];
  /** Net name to the parts and pins on it. */
  nets: Map<string, { ref: string; pin: string; kind: Kind }[]>;
  /** Nets that reach a microcontroller's GPIO pin. */
  gpio: Set<string>;
}

const KINDS: [Kind, RegExp][] = [
  ["mcu", /\b(rp2350|rp2040|pico|microcontroller|esp32|atmega)\b/],
  ["usb-c", /\busb-?c\b/],
  ["charger", /\b(tp4056|mcp7383\d|bq2407\d|lipo charger|li-ion charger)\b/],
  ["battery-connector", /\b(jst[ -]?(zh|ph|xh|sh)|battery (connector|holder))\b/],
  ["motor-driver", /\b(drv88\d\d\w*|tb6612\w*|motor driver|h-bridge)\b/],
  ["terminal", /\b(screw terminal|terminal block)\b/],
  ["servo-header", /\bservo\b/],
  ["ultrasonic", /\b(hc-sr04|ultrasonic)\b/],
  ["switch", /\b(slide switch|toggle switch|rocker|power switch|spdt|on\/off)\b/],
  ["button", /\b(push button|tactile|button)\b/],
  ["led", /\bled\b/],
  ["boost", /\b(boost|mt3608|tps613\d\d|step-up)\b/],
  ["resistor", /\bresistor\b/],
  ["header", /\b(pin header|header)\b/],
];

/** A part's kind from its library name, value, keywords and reference letter. (pure) */
export function kindOf(text: string, prefix: string): Kind {
  for (const [k, re] of KINDS) if (re.test(text)) return k;
  if (prefix === "R") return "resistor";
  return "other";
}

/** Reads a design into parts and nets for the checks. (pure) */
export function readCircuit(d: ElectronicsDesign | undefined): Circuit {
  const parts: PartSeen[] = [];
  const nets = new Map<string, { ref: string; pin: string; kind: Kind }[]>();
  const gpio = new Set<string>();
  if (!d) return { parts, nets, gpio };
  const nl = netlist(d);
  for (const part of d.parts) {
    const def = d.defs[part.def];
    if (!def || def.symbol.power) continue;
    const text = [def.name, part.value, ...(def.keywords ?? [])].join(" ").toLowerCase();
    const kind = kindOf(text, def.prefix);
    const pins = def.symbol.pins
      .filter((p) => !p.hidden)
      .map((p) => {
        const net = nl.of.get(`${part.id}:${p.number}`);
        return { name: p.name, ...(net ? { net } : {}) };
      });
    parts.push({ id: part.id, ref: part.ref, kind, text, pins });
    for (const p of pins) {
      if (!p.net) continue;
      const on = nets.get(p.net) ?? [];
      on.push({ ref: part.ref, pin: p.name, kind });
      nets.set(p.net, on);
      if (kind === "mcu" && /^(GPIO|GP|IO)\d+/i.test(p.name)) gpio.add(p.net);
    }
  }
  return { parts, nets, gpio };
}

export const GROUND = /^(GND|AGND|0V|VSS)$/i;

/** A net's own name without the block tag in front: "UI1.3V3" is "3V3". (pure) */
export const shortName = (net: string) => net.slice(net.lastIndexOf(".") + 1);

/** The nets a pin's net reaches through at most one resistor: an LED's other side, a pull-up's rail. (pure) */
export function throughResistor(c: Circuit, net: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!net) return out;
  out.add(net);
  for (const r of c.parts.filter((p) => p.kind === "resistor" && p.pins.length === 2)) {
    const [a, b] = r.pins.map((p) => p.net);
    if (a === net && b) out.add(b);
    if (b === net && a) out.add(a);
  }
  return out;
}

/** The pins of parts on a net, of one kind or all. (pure) */
export const onNet = (c: Circuit, net: string | undefined, kind?: Kind) => (net ? (c.nets.get(net) ?? []).filter((p) => !kind || p.kind === kind) : []);

/** True when a net carries about 5 V: USB's VBUS, a 5 V rail or a servo supply. (pure) */
export function isFiveVolt(c: Circuit, net: string | undefined): boolean {
  if (!net) return false;
  if (/^\+?(5V|VBUS|VSERVO|VS)$/i.test(shortName(net))) return true;
  return onNet(c, net).some((p) => (p.kind === "usb-c" && /VBUS/i.test(p.pin)) || (p.kind === "mcu" && /^VBUS$/i.test(p.pin)));
}

/** True when a net is a supply rail: named for one, or on a supply pin. (pure) */
export function isSupply(c: Circuit, net: string | undefined): boolean {
  if (!net || GROUND.test(net)) return false;
  if (isFiveVolt(c, net)) return true;
  if (/^\+?(\d+V\d*|VSYS|VIN|VCC|VDD|VM|BAT\+?|VBAT|B\+|OUT)$/i.test(shortName(net))) return true;
  return onNet(c, net).some((p) => /^(VSYS|3V3|VBUS|VOUT|BAT)$/i.test(p.pin));
}
