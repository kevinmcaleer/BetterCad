import { boardTest } from "./bringup";
import { check } from "./erc";
import { supplierOf } from "./fab/parts";
import type { ElectronicsDesign } from "./model";
import { modulePower } from "./modulePower";
import { netlist, type Netlist } from "./nets";
import { checkBoard } from "./pcb/drc";
import { intentChecks, realParts } from "./purpose";

/**
 * Common circuit board design mistakes (#1095, epic #1093): one list to read, to learn from and to add to. Each says
 * why it matters in a sentence, how it is found and the fix. What a rule can prove is found by that rule; only what
 * no rule can prove is left for the AI to judge, with what to look at.
 *
 * To add one, add an entry here. `npm run test:golden` with UPDATE_GOLDEN=1 writes docs/electronics-mistakes.md again.
 */
export type MistakeFound =
  /** Rules of the schematic check (erc.ts). */
  | { by: "schematic"; rules: string[] }
  /** Rules of the board check (pcb/drc.ts and pcb/robot.ts). Needs a board. */
  | { by: "board"; rules: string[] }
  /** The plain design checks (purpose.ts `intentChecks`). */
  | { by: "design"; rules: string[] }
  /** A finder of its own, in `FINDERS` below. */
  | { by: "finder"; needsBoard?: boolean }
  /** No rule can prove it: the AI reads the circuit and judges, looking at this. */
  | { by: "ai"; look: string };

export interface Mistake {
  id: string;
  name: string;
  /** Why it matters, in a sentence. */
  why: string;
  found: MistakeFound[];
  fix: string;
}

export const MISTAKES: Mistake[] = [
  {
    id: "decoupling",
    name: "No decoupling capacitor by a chip",
    why: "A chip draws short bursts of current, and without a small capacitor right at its supply pin the voltage dips and it resets or misreads.",
    found: [
      { by: "design", rules: ["decoupling"] },
      { by: "board", rules: ["cap-far"] },
    ],
    fix: "Put a 100 nF capacitor from each supply pin to ground, within a few millimetres of the pin.",
  },
  {
    id: "i2c-pullups",
    name: "Missing I2C pull-ups",
    why: "I2C lines are only ever pulled low, so with no resistors pulling them up the bus never reads high and nothing answers.",
    found: [{ by: "schematic", rules: ["i2c-pullups"] }],
    fix: "Add one pair of pull-up resistors to 3.3 V on SDA and SCL. One pair for the whole bus.",
  },
  {
    id: "i2c-address",
    name: "Two I2C parts with one address",
    why: "Every part on an I2C bus needs its own address. Two with the same one both answer at once, and neither can be read.",
    found: [{ by: "schematic", rules: ["i2c-address"] }],
    fix: "Put one of them on the microcontroller's other I2C bus, or change one part's address with its address pin.",
  },
  {
    id: "floating-inputs",
    name: "Floating inputs and enable pins",
    why: "An input joined to nothing picks up noise, so an enable or sleep pin left open turns its chip on and off at random.",
    found: [{ by: "schematic", rules: ["input-undriven", "pin-open", "block-point-open"] }],
    fix: "Join every enable, sleep and reset pin to a microcontroller pin, or tie it high or low with a resistor.",
  },
  {
    id: "reverse-battery",
    name: "No reverse-battery protection",
    why: "A battery plugged in backwards puts the full voltage the wrong way across every chip, and most die at once.",
    found: [{ by: "design", rules: ["reverse-battery"] }],
    fix: "Add the Reverse battery protection piece between the battery and the rest of the board.",
  },
  {
    id: "supply-overload",
    name: "A regulator asked for too much current",
    why: "A regulator asked for more than it gives overheats, shuts down or sags, and the microcontroller resets when the motors start.",
    found: [{ by: "schematic", rules: ["block-amps"] }],
    fix: "Use a stronger supply, or feed the motors and servos from the battery and keep the regulator for the logic.",
  },
  {
    id: "regulator-headroom",
    name: "A regulator with too little headroom",
    why: "A linear regulator needs its input about 1 V above its output, so 3.3 V from a nearly flat single LiPo cell drops out.",
    found: [
      { by: "schematic", rules: ["block-volts"] },
      {
        by: "ai",
        look: "For each regulator, compare the lowest voltage its input can fall to (a single LiPo cell goes down to 3 V, USB to 4.5 V) with its output plus its dropout. A linear 3.3 V regulator fed from one LiPo cell has too little headroom; a buck or boost converter suits.",
      },
    ],
    fix: "Feed it from a higher voltage, or use a low-dropout or switching regulator that suits the battery.",
  },
  {
    id: "module-power",
    name: "A microcontroller board fed the wrong way",
    why: "A board's input pin takes a set range, and its USB power pin is live only with a cable in. Feed it wrongly and the robot works on the bench and stops on its battery.",
    found: [{ by: "finder" }],
    fix: "Join a supply inside the range to the board's input pin, and feed 5 V pieces from a 5 V supply piece, not from the board's USB power pin.",
  },
  {
    id: "thin-track",
    name: "A track too thin for its current",
    why: "A thin track carrying motor current heats up and drops voltage, and in the worst case burns through.",
    found: [{ by: "board", rules: ["track-amps", "track-width"] }],
    fix: "Widen the track. Lay it out again does this for every net that carries current.",
  },
  {
    id: "shared-ground",
    name: "Motor current sharing a thin ground with the logic",
    why: "Motor current returning through the same thin ground as a sensor lifts that ground, so readings jump whenever a motor runs.",
    found: [
      {
        by: "ai",
        look: "On the board, check that ground is a pour on at least one side, and that the motor driver's ground reaches the battery or supply connector without passing along a thin track shared with the microcontroller or a sensor.",
      },
    ],
    fix: "Pour ground on both sides, and bring the motor driver's ground straight back to the supply.",
  },
  {
    id: "bulk-capacitor",
    name: "No bulk capacitor by servos or motors",
    why: "A servo starting to move draws a burst the supply cannot give at once, and the dip resets the microcontroller.",
    found: [
      {
        by: "ai",
        look: "Wherever servos or motors take their supply, look for a large capacitor (100 µF or more) from that supply to ground close by. The Four servo headers piece has its own 470 µF; loose headers and motor drivers may not.",
      },
    ],
    fix: "Add a 470 µF capacitor across the servo or motor supply, next to its connector.",
  },
  {
    id: "five-volts-to-3v3",
    name: "5 V into a 3.3 V pin",
    why: "A 3.3 V microcontroller pin is not built for 5 V, and a 5 V signal into it can damage the pin or the whole chip.",
    found: [
      { by: "schematic", rules: ["block-volts", "pin-conflict"] },
      {
        by: "ai",
        look: "For every signal that reaches a 3.3 V microcontroller pin, check that what drives it runs from 3.3 V. A 5 V sensor's output (an HC-SR04's echo, a 5 V encoder) needs a divider or a level shifter.",
      },
    ],
    fix: "Add a level shifter or a two-resistor divider on the signal, or use the 3.3 V version of the part.",
  },
  {
    id: "fast-lines",
    name: "Crystal or USB lines routed long or apart",
    why: "USB's two data lines and a crystal's two lines only work when short and kept together; long or uneven ones give a device that will not connect.",
    found: [
      { by: "board", rules: ["length-match"] },
      {
        by: "ai",
        look: "Find any USB D+ and D- pair and any crystal. Their tracks should be short, run side by side, be about the same length, and have no other track between them.",
      },
    ],
    fix: "Move the connector or crystal next to its chip, and route the pair together before anything else.",
  },
  {
    id: "connector-inside",
    name: "A connector not at the board's edge",
    why: "A socket in the middle of the board cannot take its plug once the board is in its case, or the cable lies across other parts.",
    found: [{ by: "board", rules: ["connector-inside"] }],
    fix: "Move the socket to the nearest edge, facing out.",
  },
  {
    id: "no-holes",
    name: "No mounting holes",
    why: "A board with nowhere for a screw ends up held by tape or its own wires, and a robot shakes it loose.",
    found: [{ by: "board", rules: ["no-holes"] }],
    fix: "Add M3 holes in the corners with the Hole tool, clear of tracks.",
  },
  {
    id: "no-test-points",
    name: "No test points on the supplies",
    why: "When a new board does not work, the first thing to measure is each supply, and without a pad to probe you are poking at chip pins.",
    found: [{ by: "finder", needsBoard: true }],
    fix: "Open Test the board and choose Add test points.",
  },
  {
    id: "silk-over-pads",
    name: "Silkscreen over pads, or too small to print",
    why: "Ink over a pad is cut away, and text below the board house's smallest size prints as a smudge, so the label you need is gone.",
    found: [{ by: "board", rules: ["silk-pad", "silk-size"] }],
    fix: "Open Silkscreen and choose Tidy, and make small text at least 1.4 mm.",
  },
  {
    id: "no-part-number",
    name: "A part with no part number to order",
    why: "The board house fits parts by their number, so a part without one is left off the board or holds up the order.",
    found: [{ by: "schematic", rules: ["no-footprint"] }, { by: "finder" }],
    fix: "Open the parts table and give the part a maker's number or an LCSC number.",
  },
];

/** Finders for mistakes no existing rule covers: each returns what it found, in plain words. */
const FINDERS: Record<string, (d: ElectronicsDesign, nl: Netlist) => string[]> = {
  "module-power": (d, nl) => modulePower(d, nl),
  "no-test-points": (d) => {
    const t = boardTest(d);
    const bare = t.voltages.filter((v) => !v.testPoint).map((v) => v.label);
    return bare.length ? [`No test point on ${bare.join(", ")}.`] : [];
  },
  "no-part-number": (d) => {
    const bare = realParts(d)
      .filter((p) => {
        const s = supplierOf(d, p);
        return !s.mpn && !s.lcsc;
      })
      .map((p) => p.ref);
    return bare.length
      ? [`${bare.slice(0, 12).join(", ")}${bare.length > 12 ? ` and ${bare.length - 12} more` : ""} ${bare.length === 1 ? "has" : "have"} no part number.`]
      : [];
  },
};

export interface MistakeReport {
  id: string;
  name: string;
  /** fine: checked and clear. found: the rules found it. judge: for the AI to read and judge. later: needs a board first. */
  state: "fine" | "found" | "judge" | "later";
  /** What the rules found, in their own words. */
  found: string[];
  /** What the AI is to look at, when part of it is its to judge. */
  look?: string;
  fix: string;
}

/** Runs the list over a design: every rule-backed item is checked now, and the rest say what to look at. */
export function reviewMistakes(d: ElectronicsDesign, nl: Netlist = netlist(d)): MistakeReport[] {
  const live = <T extends { waived?: unknown }>(rs: T[]) => rs.filter((r) => r.waived === undefined);
  const sch = live(check(d, nl));
  const brd = d.board ? live(checkBoard(d, nl)) : [];
  const intent = intentChecks(d);
  return MISTAKES.map((m): MistakeReport => {
    const found: string[] = [];
    let later = false;
    let proved = false;
    let look: string | undefined;
    for (const f of m.found) {
      if (f.by === "ai") look = f.look;
      else if ((f.by === "board" || (f.by === "finder" && f.needsBoard)) && !d.board) later = true;
      else {
        proved = true;
        if (f.by === "schematic") found.push(...sch.filter((r) => f.rules.includes(r.rule)).map((r) => r.text));
        else if (f.by === "board") found.push(...brd.filter((r) => f.rules.includes(r.rule)).map((r) => r.text));
        else if (f.by === "design") found.push(...intent.filter((r) => f.rules.includes(r.id)).map((r) => r.text));
        else found.push(...(FINDERS[m.id]?.(d, nl) ?? []));
      }
    }
    const state = found.length ? "found" : look ? "judge" : later && !proved ? "later" : "fine";
    return { id: m.id, name: m.name, state, found: [...new Set(found)], ...(look ? { look } : {}), fix: m.fix };
  });
}

/** The review as the AI reads it: one line an item, with what to do next. */
export function mistakesText(report: MistakeReport[]): string {
  return report
    .map((r) => {
      const head = `${r.name}: `;
      if (r.state === "found")
        return `${head}FOUND. ${r.found.slice(0, 4).join(" ")}${r.found.length > 4 ? ` And ${r.found.length - 4} more.` : ""} Fix: ${r.fix}${r.look ? ` Also judge: ${r.look}` : ""}`;
      if (r.state === "judge") return `${head}the rules found nothing, and the rest is for you to judge. ${r.look}`;
      if (r.state === "later") return `${head}checked once there is a board.`;
      return `${head}fine.`;
    })
    .join("\n");
}

const HOW: Record<MistakeFound["by"], string> = {
  schematic: "The schematic check",
  board: "The board check",
  design: "The design check",
  finder: "A check of its own",
  ai: "Ask AI reading the circuit",
};

/** The list as a page of the docs: generated, so the page and the checks never drift apart. */
export function mistakesDoc(): string {
  const rows = MISTAKES.map((m, i) => {
    const how = [...new Set(m.found.map((f) => HOW[f.by]))].map((h, n) => (n ? h[0]!.toLowerCase() + h.slice(1) : h)).join(", then ");
    return `## ${i + 1}. ${m.name}\n\n${m.why}\n\n- **How it is found:** ${how}.\n- **The fix:** ${m.fix}\n`;
  });
  return [
    "# Common circuit board mistakes",
    "",
    "The mistakes that most often stop a first robot board from working, and how BetterCad looks for each. Where a rule",
    "can prove a mistake, a rule finds it. Where it takes judgement, Ask AI reads the circuit and says what it thinks.",
    "Ask AI runs this whole list after it builds a board and tells you which are fine, which it fixed and which need you.",
    "",
    "This page is written from `packages/electronics/src/mistakes.ts`. To add a mistake, add an entry there.",
    "",
    ...rows,
  ].join("\n");
}
