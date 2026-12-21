import { asBody, UNO_R3 } from "./hosts";
import type { BoardStandard, PinJob, StandardPin } from "./types";

/**
 * An Arduino Uno R3 shield (#955).
 *
 * The outline, header rows, holes and the two tall connectors come from KiCad's `Arduino_UNO_R3` footprint, which
 * the starter library already carries, and its sister `Arduino_UNO_R3_WithMountingHoles` for the holes. That
 * footprint is drawn as the row of pins under the shield, so it sits on the board's bottom side, turned half way:
 * seen from the top of the shield the digital row is then along the top edge and the USB socket is at the left,
 * as on the Uno itself. Pad 1 (the unused pin beside IOREF) is 27.94 mm from the left edge and 2.54 mm up.
 */
const X0 = 27.94;
const Y0 = 2.54;
/** A point of the footprint (x right, y up, pad 1 at the origin) on the shield, seen from its top. */
const at = (x: number, y: number): [number, number] => [Math.round((x + X0) * 1000) / 1000, Math.round((Y0 - y) * 1000) / 1000];
const box = (x1: number, y1: number, x2: number, y2: number, w: number): [number, number][] => {
  const [ax, ay] = at(x1, y1);
  const [bx, by] = at(x2, y2);
  const lo = Math.max(0, Math.min(ax, bx));
  const hi = Math.min(w, Math.max(ax, bx));
  return [
    [lo, Math.min(ay, by)],
    [hi, Math.min(ay, by)],
    [hi, Math.max(ay, by)],
    [lo, Math.max(ay, by)],
  ];
};

const KICAD = {
  title: "KiCad footprint library 9.0.0, Module:Arduino_UNO_R3 and Arduino_UNO_R3_WithMountingHoles",
  url: "https://gitlab.com/kicad/libraries/kicad-footprints/-/tree/master/Module.pretty",
  checked: "2026-12-21",
};
const ARDUINO = { title: "Arduino Uno Rev3, tech specs and datasheet A000066", url: "https://docs.arduino.cc/hardware/uno-rev3/", checked: "2026-12-21" };

const d = (pin: number, n: number, jobs: PinJob[] = ["digital"], more: Partial<StandardPin> = {}): StandardPin => ({
  pin: String(pin),
  name: `D${n}`,
  jobs,
  ...more,
});
const NO_PWM_WITH_SERVOS = { job: "pwm" as const, when: "servos" as const, why: "The Servo library takes the timer that gives D9 and D10 their PWM." };

/** Board to board: an 8.5 mm socket and 2.5 mm of pin strip plastic (2.54 mm pin header and socket datasheets), mm. */
const STACK_GAP = 11;

export const UNO_SHIELD: BoardStandard = {
  id: "arduino-uno-shield",
  name: "Arduino Uno shield",
  article: "an",
  host: "Arduino Uno",
  answer: "An Arduino Uno (a shield)",
  summary: "Plugs on top of an Arduino Uno R3. The Uno is the brain; the shield adds what it drives.",
  // Anticlockwise from the bottom left corner, with the Uno's stepped right end.
  outline: [
    { x: 0, y: 0 },
    { x: 66.04, y: 0 },
    { x: 66.04, y: 2.54 },
    { x: 68.58, y: 5.08 },
    { x: 68.58, y: 37.85 },
    { x: 66.04, y: 40.39 },
    { x: 66.04, y: 51.82 },
    { x: 64.52, y: 53.34 },
    { x: 0, y: 53.34 },
  ],
  connector: { part: "arduino-uno-r3", pkg: 0, value: "Arduino Uno headers", x: X0, y: Y0, rot: 180, side: "bottom" },
  holes: [at(-13.97, 0), at(-12.7, -48.26), at(38.1, -5.08), at(38.1, -33.02)].map(([x, y]) => ({ x, y, drill: 3.2 })),
  keepClear: [
    {
      id: "usb",
      name: "USB socket",
      outline: box(-34.29, -41.27, -18.41, -29.84, 68.58),
      why: "The Uno's USB socket is tall and its shell is metal: a pin through the board here can short on it.",
    },
    {
      id: "jack",
      name: "Power jack",
      outline: box(-29.84, -9.53, -16.51, -0.64, 68.58),
      why: "The Uno's power jack is tall: a pin through the board here can touch it.",
    },
  ],
  options: [],
  logic: { volts: 5, takes5V: true },
  // Middle of the Uno in the shield's own x and y: the two outlines are the same box.
  under: {
    body: asBody(UNO_R3),
    at: [34.29, 26.67],
    gap: STACK_GAP,
    thickness: 1.6,
    why: "8.5 mm header sockets on the Uno and the 2.5 mm plastic of the shield's pin strips: 11 mm between the boards.",
  },
  rails: [
    {
      pins: ["5"],
      name: "5 V",
      volts: 5,
      note: "From the Uno's regulator or its USB socket. Enough for logic and small loads, not for motors or several servos.",
    },
    { pins: ["4"], name: "3.3 V", volts: 3.3, maxMa: 50 },
    { pins: ["8"], name: "VIN", volts: 9, takes: [7, 12], note: "A battery joined here powers the Uno too." },
  ],
  pins: [
    { pin: "2", name: "IOREF", jobs: [], avoid: "It tells a shield the Uno's logic voltage." },
    { pin: "3", name: "RESET", jobs: [], avoid: "Pulling it low restarts the Uno." },
    { pin: "9", name: "A0", jobs: ["analogue-in", "digital"] },
    { pin: "10", name: "A1", jobs: ["analogue-in", "digital"] },
    { pin: "11", name: "A2", jobs: ["analogue-in", "digital"] },
    { pin: "12", name: "A3", jobs: ["analogue-in", "digital"] },
    { pin: "13", name: "A4", jobs: ["i2c-sda", "analogue-in", "digital"] },
    { pin: "14", name: "A5", jobs: ["i2c-scl", "analogue-in", "digital"] },
    d(15, 0, ["uart-rx", "digital"], { avoid: "Used by USB when you upload a sketch." }),
    d(16, 1, ["uart-tx", "digital"], { avoid: "Used by USB when you upload a sketch." }),
    d(17, 2),
    d(18, 3, ["pwm", "digital"]),
    d(19, 4),
    d(20, 5, ["pwm", "digital"]),
    d(21, 6, ["pwm", "digital"]),
    d(22, 7),
    d(23, 8),
    d(24, 9, ["pwm", "digital"], { loses: NO_PWM_WITH_SERVOS }),
    d(25, 10, ["pwm", "digital"], { loses: NO_PWM_WITH_SERVOS }),
    d(26, 11, ["pwm", "digital"]),
    d(27, 12),
    d(28, 13, ["digital"], { note: "Has the Uno's own light on it." }),
    { pin: "30", name: "AREF", jobs: [], avoid: "It sets the top of the analogue range." },
    { pin: "31", name: "SDA", jobs: ["i2c-sda"], note: "The same pin as A4." },
    { pin: "32", name: "SCL", jobs: ["i2c-scl"], note: "The same pin as A5." },
  ],
  locks: [
    "The outline, 68.6 × 53.3 mm",
    "Four header rows, with the Uno's odd gap between the two top rows",
    "Four mounting holes",
    "Keep-clear areas over the USB socket and power jack",
  ],
  sources: {
    outline: KICAD,
    connector: KICAD,
    holes: KICAD,
    keepClear: KICAD,
    pins: ARDUINO,
    rails: ARDUINO,
  },
};
