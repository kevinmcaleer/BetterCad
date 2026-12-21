/**
 * The boards a shield or HAT plugs into, as robot parts catalogue records (#960). They live here so a board built to
 * a standard can carry its host with it, and `@bettercad/kernel` lists the same records in its catalogue: one copy.
 * Models are blocks, as in the rest of the catalogue: right for the outline and holes, close enough for the tall
 * parts to design a case round and to see a clash.
 */
import type { CatalogueBody } from "../model";

type V3 = [number, number, number];
const box = (size: V3, at: V3) => ({ kind: "box" as const, size, at });
const corners = (dx: number, dy: number, cx = 0, cy = 0): [number, number][] => [
  [cx - dx / 2, cy - dy / 2],
  [cx + dx / 2, cy - dy / 2],
  [cx + dx / 2, cy + dy / 2],
  [cx - dx / 2, cy + dy / 2],
];

/** A full-size Pi: 85 × 56 mm, holes 58 × 49 mm apart, 3.5 mm in from the edges at the end away from the USB. */
const bigPi = (id: string, name: string, ethernet: number, usb: [number, number], mass: number, source: string) => ({
  id,
  version: 2,
  name,
  category: "board" as const,
  description: `${name}. Board's underside at z = 0, on M2.5 standoffs. USB and Ethernet stand 2 mm past the +x edge.`,
  model: [
    box([85, 56, 1.4], [0, 0, 0]),
    box([21, 16, 13.5], [34, ethernet, 1.4]),
    box([17.5, 13.1, 16], [35.75, usb[0], 1.4]),
    box([17.5, 13.1, 16], [35.75, usb[1], 1.4]),
    box([15, 15, 2.4], [-10, 0, 1.4]),
    // The 40-pin header along the +y edge: 2.5 mm of plastic, pins to 8.5 mm.
    box([50.8, 5.08, 8.5], [-10, 24.5, 1.4]),
  ],
  cutout: { pocket: [], depth: 0, holes: corners(58, 49, -10, 0).map((at) => ({ at, screw: "M2.5" })) },
  mass,
  source,
  checked: true,
  licence: "MIT" as const,
});

export const PI_4 = bigPi(
  "pi-4",
  "Raspberry Pi 4 Model B",
  17.75,
  [-19, -1],
  46,
  "Outline and holes from the Raspberry Pi 4 mechanical drawing. Connector blocks are approximate.",
);
export const PI_5 = bigPi(
  "pi-5",
  "Raspberry Pi 5",
  -17.8,
  [1.1, 19],
  46,
  "Outline and holes from the Raspberry Pi 5 mechanical drawing. Connector blocks are approximate.",
);

/**
 * An Arduino Uno R3, centred on its 68.58 × 53.34 mm box. Holes and header rows are from KiCad's
 * Arduino_UNO_R3_WithMountingHoles footprint (read 2026-12-21); the USB socket, power jack and chip are blocks of
 * about the right size.
 */
export const UNO_R3 = {
  id: "arduino-uno-r3",
  version: 1,
  name: "Arduino Uno R3",
  category: "board" as const,
  description: "The classic Arduino. Board's underside at z = 0, on M3 standoffs. The USB socket stands 6.5 mm past the -x edge.",
  model: [
    box([68.58, 53.34, 1.6], [0, 0, 0]),
    // USB-B socket and power jack, at the -x end.
    box([16, 12, 10.9], [-32.76, 11.43, 1.6]),
    box([14, 9, 11], [-29.86, -19.05, 1.6]),
    // Header sockets: the digital row along +y, power and analogue along -y.
    box([47.2, 2.54, 8.5], [6.86, 24.13, 1.6]),
    box([38.1, 2.54, 8.5], [11.43, -24.13, 1.6]),
    // The microcontroller in its socket.
    box([35.6, 7.6, 7], [8, -12, 1.6]),
  ],
  cutout: {
    pocket: [],
    depth: 0,
    holes: (
      [
        [-20.32, -24.13],
        [-19.05, 24.13],
        [31.75, -19.05],
        [31.75, 8.89],
      ] as [number, number][]
    ).map((at) => ({ at, screw: "M3" })),
  },
  mass: 25,
  source:
    "Outline, holes and header rows from KiCad's Arduino_UNO_R3_WithMountingHoles footprint (68.58 × 53.34 mm, Ø3.2 mm holes). Connector and chip blocks are approximate.",
  checked: true,
  licence: "MIT" as const,
};

/** A record as a board carries it. */
export const asBody = (record: { id: string; version: number; name: string; model: unknown[] }): CatalogueBody => record as unknown as CatalogueBody;
