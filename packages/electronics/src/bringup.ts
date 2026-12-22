/**
 * Test the finished board: a MicroPython script made from the design that tries each light, button, buzzer, sensor,
 * servo and motor in turn, on the pins the board really joins them to, and the voltages to check with a meter first.
 *
 * Everything is read from the nets. A part is reached from a controller pin straight along its net, or through one
 * resistor in line (an LED's resistor); a resistor to a supply or to ground is a pull-up or pull-down and goes no
 * further. A pin whose job can't be told is listed as not tested, with where it goes, never guessed at.
 */
import { boardPads, pointInPolygon } from "./board";
import { dist, distToSegment as segDist } from "./geom";
import { isPower, type ComponentDef, type ElectronicsDesign, type P2, type Part, type PointKind } from "./model";
import { netAt, netlist, pinKey, type Net, type NetPin, type Netlist } from "./nets";
import { outlinePoints } from "./outlineGeom";
import { addMark } from "./pcb/marks";

// ---------------------------------------------------------------- what the card shows

/** A voltage to check with a meter before the script runs. */
export interface VoltageCheck {
  /** The net's name in the design. */
  net: string;
  /** What to call it: the name its maker gives it ("3V3"), else the net's. */
  label: string;
  /** "3.3 V", "3 to 4.2 V". */
  expect: string;
  min: number;
  max: number;
  /** Where to put the red probe: "TP2", "J2 pin 1". */
  at: string;
  /** True when `at` is a test point. */
  testPoint: boolean;
  /** The block that makes it, when one does: "3.3 V regulator". */
  from?: string;
}

/** One test the script runs, in the order it runs them. */
export interface BoardTestStep {
  title: string;
  /** The controller pins it uses: "GP4", "GPIO21". */
  pins: string[];
  /** What you do and what you should see. */
  what: string;
}

export interface BoardTest {
  /** The controller the script runs on. Null when the design has none BetterCad can write MicroPython for. */
  controller: { ref: string; name: string } | null;
  /** Why there is no script, when there is none. */
  why?: string;
  /** Where the black probe goes. */
  ground: string | null;
  voltages: VoltageCheck[];
  tests: BoardTestStep[];
  /** Controller pins in use that no test covers, and where they go. */
  untested: { pin: string; goesTo: string }[];
  /** The MicroPython script, empty when there is no controller. */
  script: string;
  fileName: string;
}

// ---------------------------------------------------------------- controllers

type Family = "rp2" | "esp32";
interface Controller {
  part: Part;
  def: ComponentDef;
  family: Family;
  /** The MicroPython pin number of a symbol pin, from its name. */
  gpio: (pinName: string) => number | null;
  adc: (n: number) => boolean;
  /** A Pico module: its own LED is Pin("LED"), and (not on a W) VSYS reads on ADC 29 through a divide by 3. */
  module: boolean;
  wireless: boolean;
}

function controllerOf(part: Part, def: ComponentDef): Controller | null {
  const sym = def.symbol.name;
  if (/^(RaspberryPi_Pico|RP2040|RP2350[AB])$/.test(sym)) {
    const b = sym === "RP2350B";
    return {
      part,
      def,
      family: "rp2",
      gpio: (n) => {
        const m = /^GPIO(\d+)/.exec(n);
        return m ? Number(m[1]) : null;
      },
      adc: (n) => (b ? n >= 40 && n <= 47 : n >= 26 && n <= 29),
      module: sym === "RaspberryPi_Pico",
      wireless: / W$/.test(def.name),
    };
  }
  if (/^ESP32/.test(sym) && !/DevKitC|Nano/.test(sym)) {
    const kind = /S3/.test(sym) ? "s3" : /C3/.test(sym) ? "c3" : /C6/.test(sym) ? "c6" : "esp32";
    return {
      part,
      def,
      family: "esp32",
      gpio: (n) => {
        if (n === "SENSOR_VP") return 36;
        if (n === "SENSOR_VN") return 39;
        const m = /(?:^|\/)(?:GPIO|IO)(\d+)(?:$|\/)/.exec(n);
        return m ? Number(m[1]) : null;
      },
      adc: (n) => (kind === "s3" ? n >= 1 && n <= 10 : kind === "c3" ? n <= 4 : kind === "c6" ? n <= 6 : n >= 32 && n <= 39),
      module: false,
      wireless: true,
    };
  }
  return null;
}

/** The pin's name in words, as each board's own pin-out names it. */
const pinWord = (c: Controller, n: number) => (c.family === "rp2" ? `GP${n}` : `GPIO${n}`);

// ---------------------------------------------------------------- what a net is

const lastWord = (net: string) => net.slice(net.lastIndexOf(".") + 1);
const GROUND = /^(GND|GNDA|AGND|PGND|VSS|0V|P-\s*\(GND\))$/i;
const SUPPLY = /^(\+?\d+(\.\d+)?V\d*|VCC|VDD|VBUS|VSYS|VIN|VBAT|VBATT|BAT\+?|B\+|VM|VMOT|V\+|3V3|5V|12V)$/i;

interface Points {
  /** Block points on each net, with the block's name. */
  of: Map<string, { kind: PointKind; volts?: string; block: string; name: string }[]>;
}

function blockPoints(d: ElectronicsDesign, nl: Netlist): Points {
  const of = new Map<string, { kind: PointKind; volts?: string; block: string; name: string }[]>();
  for (const s of d.sheets)
    for (const g of s.groups ?? [])
      for (const pt of g.block?.points ?? []) {
        const l = s.labels.find((x) => x.id === pt.label);
        const net = l && netAt(nl, s.id, [l.x, l.y]);
        if (!net) continue;
        of.set(net, [...(of.get(net) ?? []), { kind: pt.kind, volts: pt.volts, block: g.name, name: pt.name }]);
      }
  return { of };
}

function isGround(net: Net, pts: Points): boolean {
  if (net.power.some((p) => GROUND.test(p))) return true;
  if (net.names.some((n) => GROUND.test(lastWord(n)))) return true;
  return (pts.of.get(net.name) ?? []).some((p) => p.kind === "ground");
}

function isSupply(net: Net, pts: Points): boolean {
  if (isGround(net, pts)) return false;
  if (net.power.length) return true;
  if (net.names.some((n) => SUPPLY.test(lastWord(n)))) return true;
  if ((pts.of.get(net.name) ?? []).some((p) => p.kind === "power-in" || p.kind === "power-out")) return true;
  return net.pins.some((p) => p.type === "power_out");
}

// ---------------------------------------------------------------- the voltages

/** "3.3 V" to 3.14 to 3.47; "3 to 4.2 V" as it says. Regulated rails get 5 % either way. */
function range(volts: string): { expect: string; min: number; max: number } | null {
  const two = /(\d+(?:\.\d+)?)\s*(?:to|-|–)\s*(\d+(?:\.\d+)?)\s*V/i.exec(volts);
  if (two) return { expect: `${two[1]} to ${two[2]} V`, min: Number(two[1]), max: Number(two[2]) };
  const one = /(\d+(?:\.\d+)?)\s*V/i.exec(volts);
  if (!one) return null;
  const v = Number(one[1]);
  return { expect: `${one[1]} V`, min: round(v * 0.95), max: round(v * 1.05) };
}
/** "LiPo charger" stays, "USB-C power in" stays, "Two DC motors" becomes "two DC motors": only a plain first word drops its capital. */
export const lower = (s: string) => (/^[A-Z][a-z]*(\s|$)/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);
const round = (v: number) => Math.round(v * 100) / 100;

/** A supply's voltage from its name: 3V3, +5V, 12V, VBUS. */
function fromName(name: string): string | null {
  const w = lastWord(name).replace(/^\+/, "");
  const split = /^(\d+)V(\d+)$/i.exec(w);
  if (split) return `${split[1]}.${split[2]} V`;
  const plain = /^(\d+(?:\.\d+)?)V$/i.exec(w);
  if (plain) return `${plain[1]} V`;
  if (/^VBUS$/i.test(w)) return "5 V";
  return null;
}

const named = (pin: string) => pin && !/^Pin_\d+$/.test(pin) && !/^\d+$/.test(pin);

/** Where a probe goes on a net: a test point, else a connector pin, else a through-hole pad, else any pin. */
function probeAt(d: ElectronicsDesign, net: Net, ground = false): { at: string; testPoint: boolean } | null {
  const tp = (d.board?.marks ?? []).find((m) => m.kind === "testpoint" && m.net === net.name);
  if (tp) return { at: tp.ref, testPoint: true };
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const tpPart = net.pins.find((p) => d.defs[parts.get(p.part)?.def ?? ""]?.symbol.name === "TestPoint");
  if (tpPart) return { at: tpPart.ref, testPoint: true };
  const thru = (p: NetPin) => {
    const part = parts.get(p.part);
    const def = part && d.defs[part.def];
    const pkg = def?.packages[part!.pkg] ?? def?.packages[0];
    return pkg?.footprint.pads.some((pad) => pad.number === p.pin && pad.kind === "thru") ?? false;
  };
  // A shield or a mounting pad is on ground but no place for a probe; a pin named for its net is.
  const fit = (p: NetPin) => !/SHIELD|MP|EPAD|PAD/i.test(p.name) && (!ground || /GND/i.test(p.name) || !named(p.name));
  const pins = net.pins.filter(fit);
  const pick = pins.find((p) => /^J/.test(p.ref) && thru(p)) ?? pins.find(thru) ?? pins[0] ?? net.pins[0];
  if (!pick) return null;
  return { at: `${pick.ref} pin ${pick.pin}${named(pick.name) ? ` (${pick.name})` : ""}`, testPoint: false };
}

function voltageChecks(d: ElectronicsDesign, nl: Netlist, pts: Points): { ground: string | null; voltages: VoltageCheck[] } {
  const out: VoltageCheck[] = [];
  let ground: string | null = null;
  for (const net of nl.nets) {
    if (!net.pins.length) continue;
    if (isGround(net, pts)) {
      if (!ground || net.name === "GND") ground = probeAt(d, net, true)?.at ?? null;
      continue;
    }
    if (!isSupply(net, pts)) continue;
    const points = pts.of.get(net.name) ?? [];
    const maker = points.find((p) => p.kind === "power-out" && p.volts && range(p.volts));
    const said = maker?.volts ?? fromName(net.name) ?? net.power.map(fromName).find(Boolean);
    const r = said ? range(said) : null;
    const where = probeAt(d, net);
    if (!r || !where) continue;
    out.push({ net: net.name, label: maker?.name ?? lastWord(net.name), ...r, ...where, ...(maker ? { from: maker.block } : {}) });
  }
  out.sort((a, b) => b.max - a.max || a.net.localeCompare(b.net));
  return { ground, voltages: out };
}

// ---------------------------------------------------------------- what a controller pin drives

interface Reached {
  pin: NetPin;
  part: Part;
  def: ComponentDef;
}

interface PinJob {
  n: number;
  net: string;
  reached: Reached[];
  /** A resistor from the pin's net to a supply ("up") or to ground ("down"). */
  pull?: "up" | "down";
}

function follow(d: ElectronicsDesign, nl: Netlist, pts: Points, c: Controller): PinJob[] {
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const nets = new Map(nl.nets.map((n) => [n.name, n]));
  const jobs: PinJob[] = [];
  const seen = new Set<string>();
  for (const pin of c.def.symbol.pins) {
    const n = c.gpio(pin.name);
    if (n === null) continue;
    const name = nl.of.get(pinKey(c.part.id, pin.number));
    const net = name ? nets.get(name) : undefined;
    if (!net || seen.has(net.name) || isSupply(net, pts) || isGround(net, pts)) continue;
    seen.add(net.name);
    const job: PinJob = { n, net: net.name, reached: [] };
    const visit = (at: Net, depth: number) => {
      for (const p of at.pins) {
        if (p.part === c.part.id) continue;
        const part = parts.get(p.part);
        const def = part && d.defs[part.def];
        if (!part || !def || isPower(d, part)) continue;
        // One resistor in line: its far end is a pull to a supply or ground, or the next net to look along.
        if (def.symbol.name === "R" || def.symbol.name === "R_Small") {
          const other = def.symbol.pins.find((x) => x.number !== p.pin);
          const far = other && nets.get(nl.of.get(pinKey(part.id, other.number)) ?? "");
          if (!far) continue;
          if (isGround(far, pts)) job.pull = "down";
          else if (isSupply(far, pts)) job.pull = "up";
          else if (depth === 0) visit(far, 1);
          continue;
        }
        job.reached.push({ pin: p, part, def });
      }
    };
    visit(net, 0);
    jobs.push(job);
  }
  return jobs.sort((a, b) => a.n - b.n);
}

// ---------------------------------------------------------------- tests

/** One test: its card line and its Python. `order` puts lights first and things that move last. */
interface Test extends BoardTestStep {
  order: number;
  body: string[];
}

const LED_SYMBOLS = /^LED/;
const PIXEL_SYMBOLS = /^(WS2812B|SK6812|SK6812MINI|WS2812B-2020)$/;
const pyName = (s: string) =>
  s
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
const say = (s: string) => JSON.stringify(s);

/** Motor driver inputs: pin name to channel and job. `in1`/`in2` set the way round, `pwm` the speed, `on` wakes it. */
const DRIVERS: Record<string, Record<string, [string, "in1" | "in2" | "pwm" | "on" | "off"]>> = {
  DRV8833PW: { AIN1: ["A", "in1"], AIN2: ["A", "in2"], BIN1: ["B", "in1"], BIN2: ["B", "in2"], "~{SLEEP}": ["", "on"] },
  DRV8833PWP: { AIN1: ["A", "in1"], AIN2: ["A", "in2"], BIN1: ["B", "in1"], BIN2: ["B", "in2"], "~{SLEEP}": ["", "on"] },
  TB6612FNG: { AIN1: ["A", "in1"], AIN2: ["A", "in2"], PWMA: ["A", "pwm"], BIN1: ["B", "in1"], BIN2: ["B", "in2"], PWMB: ["B", "pwm"], STBY: ["", "on"] },
  L293D: { "1A": ["1", "in1"], "2A": ["1", "in2"], "EN1,2": ["1", "pwm"], "3A": ["2", "in1"], "4A": ["2", "in2"], "EN3,4": ["2", "pwm"] },
  L298N: { IN1: ["A", "in1"], IN2: ["A", "in2"], EnA: ["A", "pwm"], IN3: ["B", "in1"], IN4: ["B", "in2"], EnB: ["B", "pwm"] },
  DRV8871DDA: { IN1: ["", "in1"], IN2: ["", "in2"] },
};
/** Each driver's outputs by channel, to name the motor a channel turns. */
const OUTPUTS: Record<string, Record<string, string>> = {
  DRV8833PW: { AOUT1: "A", AOUT2: "A", BOUT1: "B", BOUT2: "B" },
  DRV8833PWP: { AOUT1: "A", AOUT2: "A", BOUT1: "B", BOUT2: "B" },
  TB6612FNG: { AO1: "A", AO2: "A", BO1: "B", BO2: "B" },
  L293D: { "1Y": "1", "2Y": "1", "3Y": "2", "4Y": "2" },
  L298N: { OUT1: "A", OUT2: "A", OUT3: "B", OUT4: "B" },
  DRV8871DDA: { OUT1: "", OUT2: "" },
};

/** I2C addresses each kind of part answers on, from their datasheets' address tables. */
const I2C_ADDRESSES: [RegExp, number[]][] = [
  [/MPU-?6050|GY-521/i, [0x68, 0x69]],
  [/ICM-20948/i, [0x68, 0x69]],
  [/BNO055/i, [0x28, 0x29]],
  [/LSM6DS3/i, [0x6a, 0x6b]],
  [/BME280|BME680/i, [0x76, 0x77]],
  [/MAX30102/i, [0x57]],
  [/VL53L[01]/i, [0x29]],
  [/SSD1306/i, [0x3c, 0x3d]],
  [/24LC256|24C\d+/i, [0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57]],
];
const hex = (a: number) => `0x${a.toString(16).padStart(2, "0")}`;

/** SDA or SCL, from the pin's name or the net's. BME280 and BME680 call theirs SDI and SCK. */
function i2cRole(r: Reached, net: string): "sda" | "scl" | null {
  const n = r.pin.name;
  if (/(^|[/_])SDA($|[/_])/.test(n) || (/^BME[26]80$/.test(r.def.symbol.name) && n === "SDI")) return "sda";
  if (/(^|[/_])SCL($|[/_])/.test(n) || (/^BME[26]80$/.test(r.def.symbol.name) && n === "SCK")) return "scl";
  const w = lastWord(net).toUpperCase();
  if (/SDA/.test(w)) return "sda";
  if (/SCL/.test(w)) return "scl";
  return null;
}

function makeTests(d: ElectronicsDesign, nl: Netlist, pts: Points, c: Controller): { tests: Test[]; untested: { pin: string; goesTo: string }[] } {
  const jobs = follow(d, nl, pts, c);
  const tests: Test[] = [];
  const untested: { pin: string; goesTo: string }[] = [];
  const used = new Set<number>();
  const P = (n: number) => pinWord(c, n);
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const netOf = (part: Part, pinName: string) => {
    const def = d.defs[part.def]!;
    const pin = def.symbol.pins.find((x) => x.name === pinName);
    return pin ? nl.of.get(pinKey(part.id, pin.number)) : undefined;
  };
  const partsOn = (net: string | undefined, not: Part) =>
    net ? (nl.nets.find((x) => x.name === net)?.pins ?? []).filter((p) => p.part !== not.id).map((p) => parts.get(p.part)!) : [];

  // I2C: one test per pair of pins, scanning for the parts on it.
  const sda = jobs.filter((j) => j.reached.some((r) => i2cRole(r, j.net) === "sda") || (!j.reached.length && /SDA/i.test(lastWord(j.net))));
  const scl = jobs.filter((j) => j.reached.some((r) => i2cRole(r, j.net) === "scl") || (!j.reached.length && /SCL/i.test(lastWord(j.net))));
  for (const [i, a] of sda.entries()) {
    const b = scl[i];
    if (!b) break;
    used.add(a.n).add(b.n);
    const devices = new Map<string, number[]>();
    const sockets: string[] = [];
    for (const r of [...a.reached, ...b.reached]) {
      const found = I2C_ADDRESSES.find(([re]) => re.test(r.def.symbol.name) || re.test(r.def.name));
      if (found) devices.set(r.part.ref, found[1]);
      else if (r.part.ref.startsWith("J") && !sockets.includes(r.part.ref)) sockets.push(r.part.ref);
    }
    const hw = c.family === "esp32" ? 0 : a.n % 2 === 0 && b.n % 2 === 1 && ((a.n >> 1) & 1) === ((b.n >> 1) & 1) ? (a.n >> 1) & 1 : null;
    const make = hw === null ? `SoftI2C(scl=Pin(${b.n}), sda=Pin(${a.n}))` : `I2C(${hw}, scl=Pin(${b.n}), sda=Pin(${a.n}), freq=100000)`;
    const want = [...devices.entries()];
    const body = [
      `bus = ${make}`,
      `found = bus.scan()`,
      `print("Found:", ", ".join(as_hex(a) for a in found) or "nothing")`,
      ...(sockets.length ? [`print(${say(`Plug something into ${sockets.join(" or ")} to see it here.`)})`] : []),
      ...(want.length
        ? want.flatMap(([ref, addrs]) => [
            `report(${say(`${ref} answers on I2C`)}, any(a in found for a in (${addrs.map(hex).join(", ")},)), ${say(`expected at ${addrs.map(hex).join(" or ")}`)})`,
          ])
        : [
            `report(${say(`I2C on ${P(a.n)} and ${P(b.n)}`)}, len(found) > 0 or ${sockets.length ? 'not answer("Was anything plugged in?")' : "False"}, "nothing answered")`,
          ]),
    ];
    tests.push({
      order: 4,
      title: `I2C on ${P(a.n)} and ${P(b.n)}`,
      pins: [P(a.n), P(b.n)],
      what: want.length
        ? `Looks for ${want.map(([ref, addrs]) => `${ref} at ${addrs.map(hex).join(" or ")}`).join(", ")}`
        : `Lists what answers${sockets.length ? ` on ${sockets.join(" and ")}: plug a sensor in first` : ""}`,
      body,
    });
  }

  // Motor drivers: gather each driver's inputs on controller pins.
  const drivers = new Map<string, { part: Part; def: ComponentDef; ch: Map<string, Partial<Record<"in1" | "in2" | "pwm", number>>>; on: number[] }>();
  for (const j of jobs)
    for (const r of j.reached) {
      const map = DRIVERS[r.def.symbol.name];
      const role = map?.[r.pin.name];
      if (!role) continue;
      const k = r.part.id;
      const drv = drivers.get(k) ?? { part: r.part, def: r.def, ch: new Map(), on: [] as number[] };
      drivers.set(k, drv);
      used.add(j.n);
      if (role[1] === "on") drv.on.push(j.n);
      else if (role[1] !== "off") drv.ch.set(role[0], { ...drv.ch.get(role[0]), [role[1]]: j.n });
    }
  for (const drv of drivers.values()) {
    const outs = OUTPUTS[drv.def.symbol.name] ?? {};
    for (const [ch, p] of [...drv.ch.entries()].sort()) {
      const motors = new Set<string>();
      for (const [out, of] of Object.entries(outs))
        if (of === ch) for (const m of partsOn(netOf(drv.part, out), drv.part)) if (m.ref.startsWith("M") || m.ref.startsWith("J")) motors.add(m.ref);
      const who = motors.size ? [...motors].sort().join(" and ") : `the motor on ${drv.part.ref}${ch ? ` channel ${ch}` : ""}`;
      const pins = [p.in1, p.in2, p.pwm, ...drv.on].filter((x) => x !== undefined) as number[];
      const body: string[] = [`ask(${say(`Lift the robot so ${who} can turn freely.`)})`];
      for (const n of drv.on) body.push(`Pin(${n}, Pin.OUT).value(1)`);
      if (p.pwm !== undefined) {
        body.push(`speed = PWM(Pin(${p.pwm}), freq=1000)`);
        const a = p.in1 !== undefined ? `Pin(${p.in1}, Pin.OUT)` : null;
        const b = p.in2 !== undefined ? `Pin(${p.in2}, Pin.OUT)` : null;
        body.push(`a = ${a ?? "None"}`, `b = ${b ?? "None"}`);
        body.push(
          `for way, name in ((1, "one way"), (0, "the other way")):`,
          `    if a is not None:`,
          `        a.value(way)`,
          `    if b is not None:`,
          `        b.value(1 - way)`,
          `    print("Turning", name)`,
          `    speed.duty_u16(26000)`,
          `    time.sleep(1)`,
          `    speed.duty_u16(0)`,
          `    time.sleep(0.5)`,
          `speed.deinit()`,
        );
      } else if (p.in1 !== undefined && p.in2 !== undefined) {
        // Two inputs, each its own speed: one turns, the other stays low; then the other way.
        body.push(
          `for fast, slow, name in ((${p.in1}, ${p.in2}, "one way"), (${p.in2}, ${p.in1}, "the other way")):`,
          `    Pin(slow, Pin.OUT).value(0)`,
          `    drive = PWM(Pin(fast), freq=1000)`,
          `    print("Turning", name)`,
          `    drive.duty_u16(26000)`,
          `    time.sleep(1)`,
          `    drive.deinit()`,
          `    Pin(fast, Pin.OUT).value(0)`,
          `    time.sleep(0.5)`,
        );
      } else continue;
      for (const n of drv.on) body.push(`Pin(${n}, Pin.OUT).value(0)`);
      body.push(`report(${say(`${who} turns both ways`)}, answer(${say(`Did ${who} turn one way, then the other?`)}))`);
      tests.push({ order: 8, title: `Motor ${who}`, pins: pins.map(P), what: `Turns ${who} slowly one way for a second, then the other way`, body });
    }
  }

  for (const j of jobs) {
    if (used.has(j.n)) continue;
    const r0 = j.reached;
    const pin = P(j.n);
    const servo = r0.find((r) => r.def.symbol.name === "Motor_Servo");
    const pixel = r0.find((r) => PIXEL_SYMBOLS.test(r.def.symbol.name) && r.pin.name === "DIN");
    const led = r0.filter((r) => LED_SYMBOLS.test(r.def.symbol.name));
    const sw = r0.find((r) => /^SW_/.test(r.def.symbol.name));
    const sound = r0.find((r) => r.def.symbol.name === "Buzzer" || r.def.symbol.name === "Speaker");
    const sonar = r0.find((r) => /HC-SR04/.test(r.def.symbol.name));
    const dht = r0.find((r) => /^DHT/.test(r.def.symbol.name) && r.pin.name === "DATA");
    const oneWire = r0.find((r) => r.def.symbol.name === "DS18B20" && r.pin.name === "DQ");
    const pot = r0.find((r) => r.def.symbol.name === "R_Potentiometer" && r.pin.pin === "2");
    const light = r0.find((r) => /^(R_Photo|Thermistor)/.test(r.def.symbol.name));
    const gate = r0.find((r) => r.part.ref.startsWith("Q") && (r.pin.name === "G" || r.pin.name === "B"));
    if (servo) {
      used.add(j.n);
      const who = servo.part.ref;
      tests.push({
        order: 7,
        title: `Servo ${who}`,
        pins: [pin],
        what: `Moves ${who} to the middle, a little each way, and back to the middle`,
        body: [
          `ask(${say(`Plug a servo into ${who}, with nothing on its arm that can hit anything.`)})`,
          `s = PWM(Pin(${j.n}), freq=50)`,
          `for ms in (1.5, 1.2, 1.8, 1.5):`,
          `    s.duty_u16(int(ms / 20 * 65535))`,
          `    time.sleep(0.8)`,
          `s.deinit()`,
          `report(${say(`${who} moves`)}, answer(${say(`Did the servo on ${who} go to the middle, one way, the other way and back?`)}))`,
        ],
      });
    } else if (pixel) {
      used.add(j.n);
      let count = 1;
      let at = pixel;
      for (let guard = 0; guard < 1000; guard += 1) {
        const next = partsOn(netOf(at.part, "DOUT"), at.part)
          .map((p) => ({ part: p, def: d.defs[p.def]! }))
          .find((x) => PIXEL_SYMBOLS.test(x.def.symbol.name));
        if (!next) break;
        count += 1;
        at = { ...at, part: next.part, def: next.def };
      }
      tests.push({
        order: 1,
        title: `${count === 1 ? "Colour LED" : `${count} colour LEDs`} from ${pixel.part.ref}`,
        pins: [pin],
        what: `Lights ${count === 1 ? "it" : "them all"} red, then green, then blue, dimly`,
        body: [
          `import neopixel`,
          `np = neopixel.NeoPixel(Pin(${j.n}), ${count})`,
          `for colour in ((32, 0, 0), (0, 32, 0), (0, 0, 32), (0, 0, 0)):`,
          `    np.fill(colour)`,
          `    np.write()`,
          `    time.sleep(0.6)`,
          `report(${say(`LEDs from ${pixel.part.ref}`)}, answer(${say(`Did ${count === 1 ? pixel.part.ref : `all ${count} LEDs`} go red, green and blue?`)}))`,
        ],
      });
    } else if (led.length) {
      used.add(j.n);
      const r = led[0]!;
      // Driven into the anode, high lights it; into a cathode, low does.
      const on = /K$/.test(r.pin.name) ? 0 : 1;
      tests.push({
        order: 1,
        title: `LED ${r.part.ref}`,
        pins: [pin],
        what: `Blinks ${r.part.ref} three times`,
        body: [
          `led = Pin(${j.n}, Pin.OUT)`,
          `for _ in range(3):`,
          `    led.value(${on})`,
          `    time.sleep(0.3)`,
          `    led.value(${1 - on})`,
          `    time.sleep(0.3)`,
          `report(${say(`${r.part.ref} blinks`)}, answer(${say(`Did ${r.part.ref} blink three times?`)}))`,
        ],
      });
    } else if (sw) {
      used.add(j.n);
      const other = sw.def.symbol.pins.find((x) => x.number !== sw.pin.pin && nl.of.get(pinKey(sw.part.id, x.number)) !== j.net);
      const far = other && nl.nets.find((x) => x.name === nl.of.get(pinKey(sw.part.id, other.number)));
      const toGround = far ? isGround(far, pts) : j.pull !== "down";
      const pull = toGround ? "Pin.PULL_UP" : "Pin.PULL_DOWN";
      const pressed = toGround ? 0 : 1;
      const verb = sw.def.symbol.name === "SW_Push" ? "Press" : "Flip";
      tests.push({
        order: 2,
        title: `Switch ${sw.part.ref}`,
        pins: [pin],
        what: `${verb} ${sw.part.ref} within 10 seconds`,
        body: [
          `sw = Pin(${j.n}, Pin.IN, ${pull})`,
          `start = sw.value()`,
          ...(sw.def.symbol.name === "SW_Push"
            ? [
                `if start == ${pressed}:`,
                `    report(${say(`${sw.part.ref} works`)}, False, "it reads pressed before you touch it: look for a short")`,
                `    return`,
              ]
            : []),
          `print(${say(`${verb} ${sw.part.ref} now.`)})`,
          `t = time.ticks_ms()`,
          `while time.ticks_diff(time.ticks_ms(), t) < 10000:`,
          `    if sw.value() != start:`,
          `        report(${say(`${sw.part.ref} works`)}, True)`,
          `        return`,
          `    time.sleep_ms(10)`,
          `report(${say(`${sw.part.ref} works`)}, False, "no change seen in 10 seconds")`,
        ],
      });
    } else if (sound) {
      used.add(j.n);
      tests.push({
        order: 3,
        title: `Sound ${sound.part.ref}`,
        pins: [pin],
        what: `Beeps ${sound.part.ref} for half a second`,
        body: [
          `bz = PWM(Pin(${j.n}), freq=1000)`,
          `bz.duty_u16(32768)`,
          `time.sleep(0.5)`,
          `bz.deinit()`,
          `report(${say(`${sound.part.ref} beeps`)}, answer("Did you hear a beep?"))`,
        ],
      });
    } else if (sonar && sonar.pin.name === "Trig") {
      const echo = jobs.find((x) => x.reached.some((r) => r.part.id === sonar.part.id && r.pin.name === "Echo"));
      if (!echo) continue;
      used.add(j.n).add(echo.n);
      tests.push({
        order: 5,
        title: `Distance sensor ${sonar.part.ref}`,
        pins: [pin, P(echo.n)],
        what: `Measures the distance to your hand five times`,
        body: [
          `from machine import time_pulse_us`,
          `trig = Pin(${j.n}, Pin.OUT, value=0)`,
          `echo = Pin(${echo.n}, Pin.IN)`,
          `ok = False`,
          `print("Hold your hand above the sensor and move it.")`,
          `for _ in range(5):`,
          `    trig.value(1)`,
          `    time.sleep_us(10)`,
          `    trig.value(0)`,
          `    us = time_pulse_us(echo, 1, 30000)`,
          `    cm = us / 58 if us > 0 else None`,
          `    print("Distance:", "no echo" if cm is None else "%d cm" % cm)`,
          `    ok = ok or (cm is not None and 2 <= cm <= 400)`,
          `    time.sleep(0.5)`,
          `report(${say(`${sonar.part.ref} measures`)}, ok, "no echo came back")`,
        ],
      });
    } else if (dht) {
      used.add(j.n);
      tests.push({
        order: 5,
        title: `Temperature sensor ${dht.part.ref}`,
        pins: [pin],
        what: `Reads the temperature and humidity`,
        body: [
          `import dht`,
          `s = dht.DHT11(Pin(${j.n}))`,
          `time.sleep(1)`,
          `s.measure()`,
          `print("Temperature:", s.temperature(), "°C  Humidity:", s.humidity(), "%")`,
          `report(${say(`${dht.part.ref} reads`)}, 0 <= s.temperature() <= 50)`,
        ],
      });
    } else if (oneWire) {
      used.add(j.n);
      tests.push({
        order: 5,
        title: `Temperature sensor ${oneWire.part.ref}`,
        pins: [pin],
        what: `Finds the sensor and reads the temperature`,
        body: [
          `import onewire, ds18x20`,
          `s = ds18x20.DS18X20(onewire.OneWire(Pin(${j.n})))`,
          `roms = s.scan()`,
          `if roms:`,
          `    s.convert_temp()`,
          `    time.sleep_ms(750)`,
          `    print("Temperature:", s.read_temp(roms[0]), "°C")`,
          `report(${say(`${oneWire.part.ref} answers`)}, len(roms) > 0, "nothing on the wire")`,
        ],
      });
    } else if ((pot || light) && c.adc(j.n)) {
      used.add(j.n);
      const r = (pot ?? light)!;
      const doing = pot
        ? `Turn ${r.part.ref} from one end to the other`
        : r.def.symbol.name === "R_Photo"
          ? `Cover ${r.part.ref} with your hand, then uncover it`
          : `Hold ${r.part.ref} between your fingers to warm it`;
      tests.push({
        order: 6,
        title: `${pot ? "Knob" : "Sensor"} ${r.part.ref}`,
        pins: [pin],
        what: `${doing} within 5 seconds`,
        body: [
          `adc = ADC(Pin(${j.n}))`,
          `print(${say(`${doing} now.`)})`,
          `low, high = 65535, 0`,
          `t = time.ticks_ms()`,
          `while time.ticks_diff(time.ticks_ms(), t) < 5000:`,
          `    v = adc.read_u16()`,
          `    low, high = min(low, v), max(high, v)`,
          `    time.sleep_ms(50)`,
          `print("Read from", low, "to", high)`,
          `report(${say(`${r.part.ref} changes`)}, high - low > ${pot ? 30000 : 2000}, "the reading hardly changed")`,
        ],
      });
    } else if (gate) {
      used.add(j.n);
      const outPin = gate.pin.name === "G" ? "D" : "C";
      const loads = partsOn(netOf(gate.part, outPin), gate.part).filter(
        (p) => (!/^[RC]\d/.test(p.ref) && !/^D\d/.test(p.ref)) || LED_SYMBOLS.test(d.defs[p.def]!.symbol.name),
      );
      const who = loads.length ? loads.map((p) => p.ref).join(" and ") : `what ${gate.part.ref} switches`;
      tests.push({
        order: 7,
        title: `Switched load ${who}`,
        pins: [pin],
        what: `Turns ${who} on through ${gate.part.ref} for a second`,
        body: [
          `q = Pin(${j.n}, Pin.OUT, value=0)`,
          `ask(${say(`Next, ${who} turns on for a second.`)})`,
          `q.value(1)`,
          `time.sleep(1)`,
          `q.value(0)`,
          `report(${say(`${who} turns on`)}, answer(${say(`Did ${who} turn on and off?`)}))`,
        ],
      });
    }
    if (!used.has(j.n)) {
      const where = r0.length ? r0.map((r) => `${r.part.ref} ${named(r.pin.name) ? r.pin.name : `pin ${r.pin.pin}`}`).join(", ") : "nothing else";
      if (r0.length) untested.push({ pin, goesTo: where });
    }
  }
  tests.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, "en", { numeric: true }));
  return { tests, untested };
}

// ---------------------------------------------------------------- the script

const HELPERS = [
  `from machine import Pin, PWM, ADC, I2C, SoftI2C`,
  `import time`,
  ``,
  `results = []`,
  ``,
  ``,
  `def as_hex(a):`,
  `    return "0x%02x" % a`,
  ``,
  ``,
  `def ask(text):`,
  `    input(text + " Press Enter when you're ready. ")`,
  ``,
  ``,
  `def answer(question):`,
  `    return input(question + " (y/n) ").strip().lower().startswith("y")`,
  ``,
  ``,
  `def report(name, ok, why=""):`,
  `    results.append((name, ok, why))`,
  `    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok or not why else ": " + why))`,
];

/** Writes the script and the card's lists for a design. `name` titles the script; `date` (YYYY-MM-DD) marks it. */
export function boardTest(d: ElectronicsDesign, opts: { name?: string; date?: string } = {}): BoardTest {
  const nl = netlist(d);
  const pts = blockPoints(d, nl);
  const { ground, voltages } = voltageChecks(d, nl, pts);
  const title = opts.name?.trim() || "your board";
  const fileName = `${pyName(opts.name ?? "") || "board"}_test.py`;
  let c: Controller | null = null;
  const others: string[] = [];
  for (const part of d.parts) {
    const def = d.defs[part.def];
    if (!def || isPower(d, part)) continue;
    const found = controllerOf(part, def);
    if (found && !c) c = found;
    else if (!found && /Arduino|Feather|ESP/i.test(def.symbol.name)) others.push(`${part.ref} (${def.name})`);
  }
  if (!c)
    return {
      controller: null,
      why: /raspberry-pi/.test(d.board?.standard?.id ?? "")
        ? "A Raspberry Pi runs Python rather than MicroPython, so BetterCad doesn't write its test yet. The voltages are still worth checking."
        : others.length
          ? `BetterCad writes tests for a Raspberry Pi Pico, an RP2040 or RP2350, or an ESP32. ${others.join(", ")} isn't one of those yet.`
          : "Add a Raspberry Pi Pico, an RP2040 or RP2350, or an ESP32 to the schematic, and BetterCad writes a test for it.",
      ground,
      voltages,
      tests: [],
      untested: [],
      script: "",
      fileName,
    };

  const { tests, untested } = makeTests(d, nl, pts, c);
  const first: Test[] = [];
  if (c.module)
    first.push({
      order: 0,
      title: `${c.part.ref} is running`,
      pins: [],
      what: `Blinks the LED on the ${c.def.name}${c.wireless ? "" : " and reads its VSYS voltage"}`,
      body: [
        `led = Pin("LED", Pin.OUT)`,
        `for _ in range(3):`,
        `    led.toggle()`,
        `    time.sleep(0.2)`,
        `    led.toggle()`,
        `    time.sleep(0.2)`,
        ...(c.wireless
          ? []
          : (() => {
              // VSYS reaches ADC 3 through a divide by three on the Pico's own board.
              const vsys = voltages.find((v) => nl.of.get(pinKey(c.part.id, "39")) === v.net);
              return [
                `vsys = ADC(29).read_u16() * 3 * 3.3 / 65535`,
                `print("VSYS: %.2f V" % vsys)`,
                ...(vsys ? [`report(${say(`VSYS is ${vsys.expect}`)}, ${vsys.min} <= vsys <= ${vsys.max}, "%.2f V" % vsys)`] : []),
              ];
            })()),
        `report(${say(`${c.part.ref} is running`)}, answer("Did the LED on the board blink?"))`,
      ],
    });
  const all = [...first, ...tests];

  const lines: string[] = [
    `# Board test for ${title}, made by BetterCad${opts.date ? ` on ${opts.date}` : ""}.`,
    `# Runs on ${c.part.ref} (${c.def.name}) with MicroPython. Open it in Thonny and press Run: each test`,
    `# tells you what to do, and the end lists what passed.`,
    `#`,
    `# Before you run it, check the voltages with a multimeter on DC volts.`,
    ...(ground ? [`# Black probe on ground: ${ground}.`] : []),
    ...voltages.map(
      (v) =>
        `#   ${v.at.padEnd(18)} ${`${v.label}${v.from ? ` from the ${lower(v.from)}` : ""}`.padEnd(34)} ${v.expect}${v.expect.includes("to") ? "" : ` (${v.min} to ${v.max} V)`}`,
    ),
    ...(voltages.length ? [] : [`#   (the design names no supply voltages to check)`]),
    `# If one is wrong, unplug the power and look for the fault before going on.`,
    ...(untested.length ? [`#`, `# Not tested here:`, ...untested.map((u) => `#   ${u.pin} goes to ${u.goesTo}`)] : []),
    ``,
    ...HELPERS,
  ];
  all.forEach((t, i) => {
    lines.push(
      ``,
      ``,
      `def test_${i + 1}():`,
      `    """${t.title}${t.pins.length ? ` (${t.pins.join(", ")})` : ""}"""`,
      ...t.body.map((l) => (l ? `    ${l}` : l)),
    );
  });
  lines.push(
    ``,
    ``,
    `TESTS = [`,
    ...all.map((t, i) => `    (${say(t.title)}, test_${i + 1}),`),
    `]`,
    ``,
    `ask("Have you checked the voltages at the top of this file?")`,
    `for name, test in TESTS:`,
    `    print()`,
    `    print("== " + name)`,
    `    try:`,
    `        test()`,
    `    except Exception as e:`,
    `        report(name, False, repr(e))`,
    ``,
    `print()`,
    `failed = [r for r in results if not r[1]]`,
    `print("%d of %d passed." % (len(results) - len(failed), len(results)))`,
    `for name, ok, why in failed:`,
    `    print("  FAIL  " + name + (": " + why if why else ""))`,
    ``,
  );
  return {
    controller: { ref: c.part.ref, name: c.def.name },
    ground,
    voltages,
    tests: all.map(({ title, pins, what }) => ({ title, pins, what })),
    untested,
    script: lines.join("\n"),
    fileName,
  };
}

// ---------------------------------------------------------------- test points

/**
 * Adds a test point on the board for each voltage to check (and ground) that has none, in a clear spot near the
 * net's own pads. Each is on its net, so routing joins it like any other pad. The design is unchanged without a board.
 */
export function addTestPoints(d: ElectronicsDesign): { design: ElectronicsDesign; added: string[] } {
  if (!d.board) return { design: d, added: [] };
  const nl = netlist(d);
  const pts = blockPoints(d, nl);
  const { voltages } = voltageChecks(d, nl, pts);
  const want = voltages.filter((v) => !v.testPoint).map((v) => v.net);
  const gnd = nl.nets.find((n) => n.pins.length && isGround(n, pts) && n.name === "GND") ?? nl.nets.find((n) => n.pins.length && isGround(n, pts));
  if (gnd && !(d.board.marks ?? []).some((m) => m.kind === "testpoint" && m.net === gnd.name)) want.push(gnd.name);
  const edge = outlinePoints(d.board.outline);
  let design = d;
  const added: string[] = [];
  for (const net of want) {
    const pads = boardPads(design, nl);
    const near = pads.find((p) => p.net === net)?.at;
    if (!near) continue;
    const spot = clearSpot(design, pads, edge, near);
    if (!spot) continue;
    const made = addMark(design, "testpoint", spot[0], spot[1], "top", net);
    design = made.design;
    added.push(design.board!.marks!.find((m) => m.id === made.id)!.ref);
  }
  return { design, added };
}

/** The nearest spot to `near`, on a 0.5 mm grid, at least 1.5 mm from the edge and clear of pads, tracks, vias and holes. */
function clearSpot(d: ElectronicsDesign, pads: ReturnType<typeof boardPads>, edge: P2[], near: P2): P2 | null {
  const b = d.board!;
  const r = 0.5; // the test point's radius
  const gap = 0.6;
  const ok = (p: P2) => {
    if (!pointInPolygon(p, edge)) return false;
    for (let i = 0; i < edge.length; i += 1) if (segDist(p, edge[i]!, edge[(i + 1) % edge.length]!) < 1.5) return false;
    for (const pad of pads) if (dist(p, pad.centre ?? pad.at) < r + gap + Math.hypot(pad.pad.w, pad.pad.h) / 2) return false;
    for (const t of b.tracks) for (let i = 1; i < t.pts.length; i += 1) if (segDist(p, t.pts[i - 1]!, t.pts[i]!) < r + gap + t.width / 2) return false;
    for (const v of b.vias) if (dist(p, [v.x, v.y]) < r + gap + v.diameter / 2) return false;
    for (const h of b.holes) if (dist(p, [h.x, h.y]) < r + gap + (h.pad ?? h.drill) / 2 + 0.5) return false;
    for (const k of b.keepouts) if (pointInPolygon(p, k.outline)) return false;
    return true;
  };
  for (let ring = 1; ring <= 80; ring += 1)
    for (let i = -ring; i <= ring; i += 1)
      for (const [dx, dy] of [
        [i, -ring],
        [i, ring],
        [-ring, i],
        [ring, i],
      ] as const) {
        const p: P2 = [Math.round((near[0] + dx * 0.5) * 2) / 2, Math.round((near[1] + dy * 0.5) * 2) / 2];
        if (ok(p)) return p;
      }
  return null;
}
