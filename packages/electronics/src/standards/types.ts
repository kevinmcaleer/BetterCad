import type { CatalogueBody, Corner, P2, Side } from "../model";

/**
 * A board standard (#954): what a board must match to plug into a host, as data. An Arduino Uno shield and a
 * Raspberry Pi HAT are two. Everything is in millimetres on the board's own axes: x to the right and y up, seen
 * from the top of the board, with the outline's box at the origin.
 *
 * Never guess a number here. Each group of numbers names where it was read and the day it was read (`sources`), and
 * a test fails a standard that leaves one out.
 */

/** What a host pin can do. Every pin that takes a signal can also be a plain on or off pin ("digital"). */
export type PinJob = "digital" | "pwm" | "analogue-in" | "i2c-sda" | "i2c-scl" | "uart-tx" | "uart-rx" | "spi";

export interface StandardPin {
  /** The pin's number on the host connector's symbol. */
  pin: string;
  /** The name printed on the host board: "D3", "GPIO18". */
  name: string;
  jobs: PinJob[];
  /** Why Join it for me never hands this pin out, in the words shown: "Used by USB when you upload a sketch". */
  avoid?: string;
  /** The only thing allowed on this pin: "id" for a HAT's ID memory. */
  only?: "id";
  /** A job this pin loses when the board also does something else: PWM on an Uno's D9 while servos are on the board. */
  loses?: { job: PinJob; when: "servos"; why: string };
  /** Shown beside the pin where it helps: "Has the Uno's own light on it". */
  note?: string;
}

/** A supply the host gives the board, or takes from it. */
export interface StandardRail {
  /** The pins it is on, by number. */
  pins: string[];
  name: string;
  volts: number;
  /** The most the board may draw from it, mA, where the maker states one. */
  maxMa?: number;
  /** A range the board may feed in on these pins, where the host takes power there. */
  takes?: [min: number, max: number];
  note?: string;
}

/** An area where the host is tall under the board: pins through the board and parts on its underside stay out. */
export interface KeepClear {
  id: string;
  name: string;
  outline: P2[];
  why: string;
}

/** A choice the standard allows: a HAT with or without slots for the camera and display cables. */
export interface StandardOption {
  id: string;
  label: string;
  /** The outline and cut-outs with this option on, where it changes them. */
  outline?: Corner[];
  cutouts?: Corner[][];
}

/** Where a group of the standard's numbers was read, and when. */
export interface Sourced {
  title: string;
  url: string;
  /** The day it was read, as 2026-12-21. */
  checked: string;
}

export interface BoardStandard {
  id: string;
  /** "Arduino Uno shield". */
  name: string;
  /** "an" or "a", for "This is an Arduino Uno shield". */
  article: "a" | "an";
  /** The board it plugs into: "Arduino Uno". */
  host: string;
  /** What to call the answer to "What does it plug into?": "An Arduino Uno (a shield)". */
  answer: string;
  summary: string;
  outline: Corner[];
  cutouts?: Corner[][];
  /** The host connector: a part of the starter library, placed and locked. */
  connector: { part: string; pkg: number; value: string; x: number; y: number; rot: number; side: Side };
  /** Mounting holes. `land` is the width of bare board or isolated copper the maker asks for round the hole. */
  holes: { x: number; y: number; drill: number; land?: number }[];
  keepClear: KeepClear[];
  options: StandardOption[];
  /** The voltage of the host's signal pins, and whether they survive 5 V. */
  logic: { volts: number; takes5V: boolean };
  rails: StandardRail[];
  /**
   * The host board itself, to show under this one in 3D (#960): its catalogue record, where its middle sits in this
   * board's own x and y, and the gap between its top face and this board's underside.
   */
  under?: { body: CatalogueBody; at: [number, number]; gap: number; thickness: number; why: string };
  /** Blocks the standard asks for (#959): the one that names the board to its host, and the one a board that powers its host must have. */
  blocks?: { id?: { block: string; without: string }; power?: { block: string; rail: string; why: string } };
  pins: StandardPin[];
  /** What the locked parts are, in the words of the Board shape step. */
  locks: string[];
  /** One entry for each of these groups of numbers. */
  sources: Record<"outline" | "connector" | "holes" | "keepClear" | "pins" | "rails", Sourced>;
}
