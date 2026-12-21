import { asBody, PI_5 } from "./hosts";
import type { Corner } from "../model";
import type { BoardStandard, PinJob, StandardPin } from "./types";

/**
 * A Raspberry Pi HAT (#956), from Raspberry Pi's own mechanical drawing: 65 × 56 mm for a through-hole socket,
 * 3 mm corners, four holes 58 × 49 mm apart and 3.5 mm in, and the 40-way socket centred 29 mm from the left holes,
 * on the line of the top two. Seen from the top of the HAT, pin 1 is at the left end of the row nearer the middle.
 * The socket is under the board, so its footprint is on the bottom side.
 */
const W = 65;
const H = 56;
const R = 3;
/** A quarter turn, anticlockwise. */
const Q = Math.SQRT2 - 1;

const rounded: Corner[] = [
  { x: R, y: 0 },
  { x: W - R, y: 0, bulge: Q },
  { x: W, y: R },
  { x: W, y: H - R, bulge: Q },
  { x: W - R, y: H },
  { x: R, y: H, bulge: Q },
  { x: 0, y: H - R },
  { x: 0, y: R, bulge: Q },
];
/** The same outline with the display cable's cut-out in the left edge: 5 mm deep, 17 mm tall, 19.5 mm up. */
const notched: Corner[] = [
  ...rounded.slice(0, 7),
  { x: 0, y: 36.5 },
  { x: 4, y: 36.5, bulge: -Q },
  { x: 5, y: 35.5 },
  { x: 5, y: 20.5, bulge: -Q },
  { x: 4, y: 19.5 },
  { x: 0, y: 19.5 },
  { x: 0, y: R, bulge: Q },
];
/** The camera cable's slot: 2 mm wide, 17 mm long, its middle 45 mm from the left edge, its foot 11.5 mm up. */
const cameraSlot: Corner[] = [
  { x: 46, y: 12.5 },
  { x: 46, y: 27.5, bulge: 1 },
  { x: 44, y: 27.5 },
  { x: 44, y: 12.5, bulge: 1 },
];

const DRAWING = {
  title: "Raspberry Pi HAT board mechanical specification (hat-board-mechanical.pdf)",
  url: "https://github.com/raspberrypi/hats/blob/master/hat-board-mechanical.pdf",
  checked: "2026-12-21",
};
const SPEC = { title: "Raspberry Pi HAT+ specification", url: "https://datasheets.raspberrypi.com/hat/hat-plus-specification.pdf", checked: "2026-12-21" };

const g = (pin: number, n: number, jobs: PinJob[] = ["digital"], more: Partial<StandardPin> = {}): StandardPin => ({
  pin: String(pin),
  name: `GPIO${n}`,
  jobs,
  ...more,
});
const ID_ONLY = { only: "id" as const, avoid: "Kept for the HAT's ID memory. Nothing else may join it." };

export const PI_HAT: BoardStandard = {
  id: "raspberry-pi-hat",
  name: "Raspberry Pi HAT",
  article: "a",
  host: "Raspberry Pi",
  answer: "A Raspberry Pi (a HAT)",
  summary: "Sits on a Raspberry Pi's 40 pins. The Pi is the brain; the HAT adds what it drives.",
  outline: rounded,
  connector: { part: "pi-header", pkg: 0, value: "Raspberry Pi 40-pin socket", x: 8.37, y: 51.23, rot: 90, side: "bottom" },
  holes: [
    [3.5, 3.5],
    [61.5, 3.5],
    [3.5, 52.5],
    [61.5, 52.5],
  ].map(([x, y]) => ({ x: x!, y: y!, drill: 2.75, land: 6.2 })),
  keepClear: [],
  options: [{ id: "slots", label: "Slots for the camera and display cables", outline: notched, cutouts: [cameraSlot] }],
  logic: { volts: 3.3, takes5V: false },
  blocks: {
    id: { block: "hat-id-memory", without: "This is a Pi add-on, not a HAT: it has no ID memory, so a Pi cannot tell what it is or set itself up for it." },
    power: {
      block: "hat-back-power",
      rail: "5 V",
      why: "Without protection, power can flow back when the Pi has its own supply plugged in too, and damage one of them.",
    },
  },
  // The Pi's middle in the HAT's own x and y: the holes line up, and the Pi runs 20 mm further to the USB end.
  under: {
    body: asBody(PI_5),
    at: [42.5, 28],
    gap: 11,
    thickness: 1.4,
    why: "An 8.5 mm socket on the HAT over the 2.5 mm plastic of the Pi's header: 11 mm standoffs. A Pi 5 with its cooler wants 16 mm and a taller socket.",
  },
  rails: [
    {
      pins: ["2", "4"],
      name: "5 V",
      volts: 5,
      takes: [4.75, 5.25],
      note: "From the Pi's supply. A HAT that powers the Pi feeds 5 V in here, through a protection circuit.",
    },
    { pins: ["1", "17"], name: "3.3 V", volts: 3.3, note: "From the Pi's regulator, for logic and small sensors. Never feed power in here." },
  ],
  pins: [
    g(3, 2, ["i2c-sda"], { note: "The Pi has its own pull-up on it." }),
    g(5, 3, ["i2c-scl"], { note: "The Pi has its own pull-up on it." }),
    g(7, 4),
    g(8, 14, ["uart-tx", "digital"]),
    g(10, 15, ["uart-rx", "digital"]),
    g(11, 17),
    g(12, 18, ["pwm", "digital"]),
    g(13, 27),
    g(15, 22),
    g(16, 23),
    g(18, 24),
    g(19, 10, ["spi", "digital"]),
    g(21, 9, ["spi", "digital"]),
    g(22, 25),
    g(23, 11, ["spi", "digital"]),
    g(24, 8, ["spi", "digital"]),
    g(26, 7, ["spi", "digital"]),
    { pin: "27", name: "ID_SD", jobs: [], ...ID_ONLY },
    { pin: "28", name: "ID_SC", jobs: [], ...ID_ONLY },
    g(29, 5),
    g(31, 6),
    g(32, 12, ["pwm", "digital"]),
    g(33, 13, ["pwm", "digital"]),
    g(35, 19, ["pwm", "digital"]),
    g(36, 16),
    g(37, 26),
    g(38, 20),
    g(40, 21),
  ],
  locks: [
    "The outline, 65 × 56 mm with rounded corners",
    "The 40-pin socket and its place on the board",
    "Four M2.5 mounting holes",
    "The ID memory's two pins, kept for it alone",
  ],
  sources: {
    outline: DRAWING,
    connector: DRAWING,
    holes: DRAWING,
    keepClear: DRAWING,
    pins: {
      title: "Raspberry Pi documentation, GPIO and the 40-pin header",
      url: "https://www.raspberrypi.com/documentation/computers/raspberry-pi.html",
      checked: "2026-12-21",
    },
    rails: SPEC,
  },
};
