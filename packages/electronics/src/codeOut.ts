import { pointsJoined } from "./points";
import { netAt, netlist, type Netlist } from "./nets";
import type { ElectronicsDesign } from "./model";
import { moduleOf, modulePin } from "./standards/modules";

/**
 * Code out (#1089): the pins of every piece by name, and a short MicroPython starter for each piece BetterCad knows
 * how to drive. It reads the same joins the Pieces stage shows, so the code always matches the board.
 *
 * Pin numbers are the microcontroller's GPIO numbers, which is what MicroPython's Pin() takes on a Pico and an ESP32.
 * A board that prints other names on its pins (an Arduino Nano ESP32's "D2") gives the number from its pin table.
 */
export interface CodeOut {
  /** pins.py: one constant for each piece point that is on a GPIO pin. */
  pins: string;
  /** main.py: imports the pins and has a short starter for each piece. */
  main: string;
  /** How many piece points are on a pin. */
  count: number;
  /** Signal points with no GPIO pin yet, in words: "Two DC motors (MD1) AIN1". */
  left: string[];
  /** Why there is no code, when there is none. */
  why?: string;
}

interface Found {
  /** The block's id in the library. */
  def: string;
  name: string;
  tag: string;
  /** Point name to GPIO number. */
  pin: Record<string, number>;
}

const GPIO = /^(?:GPIO|GP|IO)(\d+)\b/;
const SIGNAL = new Set(["signal-in", "signal-out", "i2c-sda", "i2c-scl"]);
const py = (s: string) =>
  s
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();

/** Every block, with the GPIO pin each of its signal points is joined to. */
function find(d: ElectronicsDesign, nl: Netlist): { found: Found[]; left: string[] } {
  const nets = new Map(nl.nets.map((n) => [n.name, n]));
  const found: Found[] = [];
  const left: string[] = [];
  // The GPIO number of a pin: in its name ("GPIO5", "IO5"), or in its board's pin table.
  const tableOf = new Map(d.parts.map((part) => [part.id, moduleOf(d.defs[part.def]?.name)]));
  const numberOf = (x: { part: string; name: string }): number | undefined => {
    const m = GPIO.exec(x.name);
    if (m) return Number(m[1]);
    const table = tableOf.get(x.part);
    const pin = modulePin(table, x.name);
    return pin && table?.gpio?.[pin.name];
  };
  for (const sheet of d.sheets) {
    const inside = new Set<string>();
    for (const g of sheet.groups ?? []) if (g.block) for (const y of sheet.symbols) if (g.members.includes(y.id)) inside.add(y.part);
    for (const g of sheet.groups ?? []) {
      if (!g.block) continue;
      const f: Found = { def: g.block.def, name: g.name, tag: g.block.tag, pin: {} };
      for (const { point: p, at, joined } of pointsJoined(sheet, g)) {
        if (!SIGNAL.has(p.kind)) continue;
        const net = joined ? nets.get(netAt(nl, sheet.id, at) ?? "") : undefined;
        const gpio = net?.pins.map((x) => (inside.has(x.part) ? undefined : numberOf(x))).find((n) => n !== undefined);
        if (gpio !== undefined) f.pin[p.name] = gpio;
        else if (p.required) left.push(`${g.name} (${g.block.tag}) ${p.name}`);
      }
      found.push(f);
    }
  }
  return { found, left };
}

/** One piece's starter: the lines of a function, given the names of its pin constants. Null when a pin it needs is missing. */
type Starter = (c: (point: string) => string, has: (point: string) => boolean) => { imports: string[]; body: string[]; call: string } | null;

const motors =
  (kind: "two-pin" | "pwm-pin"): Starter =>
  (c, has) => {
    const need = kind === "two-pin" ? ["AIN1", "AIN2", "BIN1", "BIN2"] : ["AIN1", "AIN2", "PWMA", "BIN1", "BIN2", "PWMB"];
    if (!need.every(has)) return null;
    const wake = kind === "two-pin" ? "SLEEP" : "STBY";
    const body =
      kind === "two-pin"
        ? [
            `a1, a2 = PWM(Pin(${c("AIN1")}), freq=1000), PWM(Pin(${c("AIN2")}), freq=1000)`,
            `b1, b2 = PWM(Pin(${c("BIN1")}), freq=1000), PWM(Pin(${c("BIN2")}), freq=1000)`,
            ...(has(wake) ? [`Pin(${c(wake)}, Pin.OUT).value(1)  # wake the driver`] : []),
            "duty = int(65535 * speed)",
            "for forward, back in ((a1, a2), (b1, b2)):",
            "    forward.duty_u16(duty)",
            "    back.duty_u16(0)",
            "time.sleep(seconds)",
            "for p in (a1, a2, b1, b2):",
            "    p.duty_u16(0)",
          ]
        : [
            `Pin(${c("AIN1")}, Pin.OUT).value(1)`,
            `Pin(${c("AIN2")}, Pin.OUT).value(0)`,
            `Pin(${c("BIN1")}, Pin.OUT).value(1)`,
            `Pin(${c("BIN2")}, Pin.OUT).value(0)`,
            `pa, pb = PWM(Pin(${c("PWMA")}), freq=1000), PWM(Pin(${c("PWMB")}), freq=1000)`,
            ...(has(wake) ? [`Pin(${c(wake)}, Pin.OUT).value(1)  # wake the driver`] : []),
            "pa.duty_u16(int(65535 * speed))",
            "pb.duty_u16(int(65535 * speed))",
            "time.sleep(seconds)",
            "pa.duty_u16(0)",
            "pb.duty_u16(0)",
          ];
    return { imports: ["Pin", "PWM"], body, call: "(speed=0.5, seconds=1)" };
  };

const i2c = (c: (p: string) => string) => `i2c = SoftI2C(sda=Pin(${c("SDA")}), scl=Pin(${c("SCL")}), freq=100000)`;

const STARTERS: Record<string, { does: string; make: Starter }> = {
  drv8833: { does: "Drive both motors forward at half speed for a second", make: motors("two-pin") },
  tb6612fng: { does: "Drive both motors forward at half speed for a second", make: motors("pwm-pin") },
  "servo-headers": {
    does: "Sweep the first servo from one side to the other",
    make: (c, has) =>
      has("S1")
        ? {
            imports: ["Pin", "PWM"],
            body: [
              `servo = PWM(Pin(${c("S1")}), freq=50)`,
              "for pulse in (1000, 1500, 2000, 1500):  # microseconds: one side, the middle, the other side",
              "    servo.duty_ns(pulse * 1000)",
              "    time.sleep(0.5)",
            ],
            call: "()",
          }
        : null,
  },
  "ultrasonic-header": {
    does: "Measure the distance in front, in centimetres",
    make: (c, has) =>
      has("TRIG") && has("ECHO")
        ? {
            imports: ["Pin", "time_pulse_us"],
            body: [
              `trig, echo = Pin(${c("TRIG")}, Pin.OUT), Pin(${c("ECHO")}, Pin.IN)`,
              "trig.value(0)",
              "time.sleep_us(2)",
              "trig.value(1)",
              "time.sleep_us(10)",
              "trig.value(0)",
              "took = time_pulse_us(echo, 1, 30000)  # microseconds there and back; negative when nothing came back",
              "return took / 58 if took > 0 else None",
            ],
            call: "()",
          }
        : null,
  },
  button: {
    does: "True while the button is pressed",
    make: (c, has) => (has("BTN") ? { imports: ["Pin"], body: [`return Pin(${c("BTN")}, Pin.IN).value() == 0  # low while pressed`], call: "()" } : null),
  },
  "button-led": {
    does: "Light the LED while the button is pressed, for five seconds",
    make: (c, has) =>
      has("BTN") && has("LED")
        ? {
            imports: ["Pin"],
            body: [
              `button, led = Pin(${c("BTN")}, Pin.IN), Pin(${c("LED")}, Pin.OUT)`,
              "end = time.ticks_add(time.ticks_ms(), 5000)",
              "while time.ticks_diff(end, time.ticks_ms()) > 0:",
              "    led.value(button.value() == 0)  # the button reads low while pressed",
            ],
            call: "()",
          }
        : null,
  },
  "status-led": {
    does: "Blink the light three times",
    make: (c, has) =>
      has("LED")
        ? {
            imports: ["Pin"],
            body: [
              `led = Pin(${c("LED")}, Pin.OUT)`,
              "for _ in range(3):",
              "    led.value(1)",
              "    time.sleep(0.2)",
              "    led.value(0)",
              "    time.sleep(0.2)",
            ],
            call: "()",
          }
        : null,
  },
  buzzer: {
    does: "Beep once",
    make: (c, has) =>
      has("IN")
        ? {
            imports: ["Pin", "PWM"],
            body: [`buzz = PWM(Pin(${c("IN")}), freq=2000)`, "buzz.duty_u16(32768)", "time.sleep(0.2)", "buzz.duty_u16(0)"],
            call: "()",
          }
        : null,
  },
  "battery-monitor": {
    does: "The battery's voltage",
    make: (c, has) =>
      has("ADC")
        ? {
            imports: ["Pin", "ADC"],
            body: [`raw = ADC(Pin(${c("ADC")})).read_u16()`, "return raw * 3.3 / 65535 * 2  # the piece halves the battery voltage"],
            call: "()",
          }
        : null,
  },
  "line-sensors": {
    does: "What the two line sensors see, left then right",
    make: (c, has) =>
      has("LEFT") && has("RIGHT")
        ? { imports: ["Pin"], body: [`return Pin(${c("LEFT")}, Pin.IN).value(), Pin(${c("RIGHT")}, Pin.IN).value()`], call: "()" }
        : null,
  },
  "wheel-encoders": {
    does: "Count the left wheel's encoder ticks for a second",
    make: (c, has) =>
      has("A1") && has("B1")
        ? {
            imports: ["Pin"],
            body: [
              `a, b = Pin(${c("A1")}, Pin.IN), Pin(${c("B1")}, Pin.IN)`,
              "ticks = 0",
              "def tick(pin):",
              "    nonlocal ticks",
              "    ticks += 1 if b.value() else -1  # channel B tells you which way the wheel turns",
              "a.irq(tick, Pin.IRQ_RISING)",
              "time.sleep(1)",
              "a.irq(None)",
              "return ticks",
            ],
            call: "()",
          }
        : null,
  },
  "imu-module": {
    does: "How the board is tilting: acceleration on x, y and z, in g",
    make: (c, has) =>
      has("SDA") && has("SCL")
        ? {
            imports: ["Pin", "SoftI2C"],
            body: [
              i2c(c),
              "i2c.writeto_mem(0x68, 0x6B, b'\\x00')  # wake the MPU-6050",
              "raw = i2c.readfrom_mem(0x68, 0x3B, 6)",
              "return tuple(v / 16384 for v in struct.unpack('>hhh', raw))",
            ],
            call: "()",
          }
        : null,
  },
  "oled-display": {
    does: "Write a line on the display. Needs the ssd1306 package: in Thonny, Tools, Manage packages",
    make: (c, has) =>
      has("SDA") && has("SCL")
        ? {
            imports: ["Pin", "SoftI2C"],
            body: [
              i2c(c),
              "import ssd1306",
              "screen = ssd1306.SSD1306_I2C(128, 64, i2c, addr=0x3C)",
              "screen.fill(0)",
              "screen.text(words, 0, 0)",
              "screen.show()",
            ],
            call: '("Hello")',
          }
        : null,
  },
  qwiic: {
    does: "The addresses of everything plugged into the socket",
    make: (c, has) => (has("SDA") && has("SCL") ? { imports: ["Pin", "SoftI2C"], body: [i2c(c), "return [hex(a) for a in i2c.scan()]"], call: "()" } : null),
  },
};
const PARAMS: Record<string, string> = { drv8833: "speed=0.5, seconds=1", tb6612fng: "speed=0.5, seconds=1", "oled-display": "words" };

/** The pins file and a starter program for a design's pieces. */
export function codeOut(d: ElectronicsDesign, opts: { name?: string } = {}, nl: Netlist = netlist(d)): CodeOut {
  const { found, left } = find(d, nl);
  const used = found.filter((f) => Object.keys(f.pin).length);
  const count = used.reduce((n, f) => n + Object.keys(f.pin).length, 0);
  if (!count)
    return {
      pins: "",
      main: "",
      count: 0,
      left,
      why: found.length
        ? "No piece is joined to a microcontroller pin yet. Join the pieces first, then come back for the code."
        : "There are no pieces yet. Add pieces and join them, then come back for the code.",
    };
  const title = opts.name?.trim() || "your board";
  const pins = [`# Pins for ${title}, written by BetterCad from its pieces.`, "# Each number is a GPIO number, for machine.Pin().", ""];
  const main: string[] = [];
  const imports = new Set<string>();
  const calls: string[] = [];
  let pulse = false;
  let packed = false;
  for (const f of used) {
    pins.push(`# ${f.name} (${f.tag})`);
    for (const [point, n] of Object.entries(f.pin)) pins.push(`${py(f.tag)}_${py(point)} = ${n}`);
    pins.push("");
    const s = STARTERS[f.def];
    const made = s?.make(
      (p) => `pins.${py(f.tag)}_${py(p)}`,
      (p) => f.pin[p] !== undefined,
    );
    if (!s || !made) continue;
    for (const i of made.imports) {
      if (i === "time_pulse_us") pulse = true;
      else imports.add(i);
    }
    if (made.body.some((l) => l.includes("struct."))) packed = true;
    const fn = `${py(f.tag).toLowerCase()}_${f.def.replace(/[^a-z0-9]+/g, "_")}`;
    main.push(`def ${fn}(${PARAMS[f.def] ?? ""}):`, `    """${s.does}."""`, ...made.body.map((l) => `    ${l}`), "", "");
    calls.push(`print("${f.name} (${f.tag}):", ${fn}${made.call})`);
  }
  const head = [
    `# A starter for ${title}, written by BetterCad from its pieces.`,
    "# Save pins.py and this file to the microcontroller, then run this one. Change it to make it yours.",
    ...(packed ? ["import struct"] : []),
    "import time",
    ...(imports.size || pulse ? [`from machine import ${[...imports].sort().join(", ")}${pulse ? `${imports.size ? ", " : ""}time_pulse_us` : ""}`] : []),
    "import pins",
    "",
    "",
  ];
  const tail = calls.length ? ["# Try each piece once.", ...calls] : ["# No piece here has a starter yet. Your pins are in pins.py."];
  return { pins: `${pins.join("\n").trimEnd()}\n`, main: `${[...head, ...main, ...tail].join("\n")}\n`, count, left };
}
