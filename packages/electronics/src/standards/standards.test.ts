import { describe, expect, it } from "vitest";
import { boardPads, boardSize } from "../board";
import { lookup } from "../blocks.test";
import { buildBlock, placeBlock } from "../blocks";
import { STARTER_BLOCKS } from "../library/blocks";
import { footprintBox, pushToBoard, turnedBox } from "../sync";
import { packageOf } from "../model";
import { moveOnBoard, removeFromBoard } from "../edit";
import { emptyBoard, emptyDesign, type ElectronicsDesign } from "../model";
import { q } from "../geom";
import { checkBoard } from "../pcb/drc";
import { boardSolid } from "../pcb/solid";
import { plainBoard } from "../pcb/resize";
import { leaveStandard, PI_HAT, STANDARDS, standardLocked, standardOf, standardShape, unlockStandard, UNO_SHIELD, applyStandard } from "./index";

const made = (std = UNO_SHIELD, options: string[] = [], from: ElectronicsDesign = emptyDesign()) => applyStandard(from, std, lookup, options)!.design;
const padAt = (d: ElectronicsDesign, pin: string) => boardPads(d).find((p) => p.pad.number === pin)!.at;

describe("board standards (#954)", () => {
  it("names where every group of numbers was read, and when", () => {
    for (const std of STANDARDS) {
      for (const key of ["outline", "connector", "holes", "keepClear", "pins", "rails"] as const) {
        const s = std.sources[key];
        expect(s.title.length, `${std.id} ${key}`).toBeGreaterThan(10);
        expect(s.url).toMatch(/^https:\/\//);
        expect(s.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  });

  it("only names pins the host connector has, each once", () => {
    for (const std of STANDARDS) {
      const def = lookup(std.connector.part)!;
      const numbers = new Set(def.symbol.pins.map((p) => p.number));
      const seen = new Set<string>();
      for (const p of [...std.pins.map((x) => x.pin), ...std.rails.flatMap((r) => r.pins)]) {
        expect(numbers.has(p), `${std.id} pin ${p}`).toBe(true);
        expect(seen.has(p), `${std.id} pin ${p} twice`).toBe(false);
        seen.add(p);
      }
    }
  });

  it("puts the connector on the schematic and locks it on the board", () => {
    const d = made();
    const b = d.board!;
    expect(b.standard).toMatchObject({ id: "arduino-uno-shield", host: d.parts[0]!.id });
    expect(d.parts[0]!.value).toBe("Arduino Uno headers");
    expect(d.sheets[0]!.symbols).toHaveLength(1);
    expect(b.placements[0]).toMatchObject({ locked: true, side: "bottom" });
    expect(b.holes.every((h) => h.locked)).toBe(true);
    expect(standardLocked(b)).toBe(true);
    // A locked connector does not move, and the outline cannot be dragged.
    expect(moveOnBoard(d, [d.parts[0]!.id], 5, 5).board!.placements[0]).toEqual(b.placements[0]);
    expect(moveOnBoard(d, [b.holes[0]!.id], 5, 5).board!.holes).toEqual(b.holes);
    expect(removeFromBoard(d, [b.holes[0]!.id]).board!.holes).toEqual(b.holes);
    expect(plainBoard(b)).toBeNull();
  });

  it("keeps what was on the board and moves only its own parts when used again", () => {
    const start = { ...emptyDesign(), board: { ...emptyBoard(), holes: [{ id: "mine", x: 10, y: 10, drill: 3 }] } };
    const uno = made(UNO_SHIELD, [], start);
    expect(uno.board!.holes.map((h) => h.id)).toEqual(["mine", "std-hole1", "std-hole2", "std-hole3", "std-hole4"]);
    const again = made(UNO_SHIELD, [], uno);
    expect(again.parts).toHaveLength(1);
    expect(again.board!.holes).toHaveLength(5);
    // Another standard swaps the connector for its own.
    const hat = made(PI_HAT, [], again);
    expect(hat.parts.map((p) => p.value)).toEqual(["Raspberry Pi 40-pin socket"]);
    expect(hat.board!.placements).toHaveLength(1);
    expect(hat.board!.holes.filter((h) => h.locked)).toHaveLength(4);
    expect(hat.board!.keepouts).toHaveLength(4 + PI_HAT.keepClear.length);
  });

  it("unlocks, locks again and leaves", () => {
    const d = made();
    const open = unlockStandard(d);
    expect(standardLocked(open.board)).toBe(false);
    expect(open.board!.placements[0]!.locked).toBeUndefined();
    expect(open.board!.holes.some((h) => h.locked)).toBe(false);
    expect(standardOf(open.board)).toBe(UNO_SHIELD);
    expect(unlockStandard(open, false).board).toEqual(d.board);
    const left = leaveStandard(d);
    expect(left.board!.standard).toBeUndefined();
    expect(left.board!.holes).toHaveLength(4);
    expect(left.board!.outline).toEqual(d.board!.outline);
  });

  it("opens a board whose standard this build does not know as a plain board", () => {
    const d = made();
    const odd = { ...d.board!, standard: { id: "from-the-future" } };
    expect(standardOf(odd)).toBeUndefined();
    expect(standardLocked(odd)).toBe(false);
  });
});

describe("Arduino Uno shield (#955)", () => {
  const d = made();
  it("is 68.58 × 53.34 mm", () => {
    expect(boardSize(d.board!)).toMatchObject({ x: 0, y: 0, w: 68.58, h: 53.34 });
  });
  it("has the power row along the bottom and the digital row along the top, as on the Uno", () => {
    // Pad 1, the unused pin beside IOREF: 1.1 in from the left edge, 0.1 in up.
    expect(padAt(d, "1")).toEqual([27.94, 2.54]);
    expect(padAt(d, "8")).toEqual([45.72, 2.54]); // VIN
    expect(padAt(d, "9")).toEqual([50.8, 2.54]); // A0, after the gap
    expect(padAt(d, "14")).toEqual([63.5, 2.54]); // A5
    expect(padAt(d, "15")).toEqual([63.5, 50.8]); // D0, top right
    expect(padAt(d, "22")).toEqual([45.72, 50.8]); // D7
    // D8 starts 0.16 in from D7, not 0.1 or 0.2: the Uno's odd gap.
    expect(padAt(d, "23")).toEqual([41.66, 50.8]);
    expect(padAt(d, "32")).toEqual([18.8, 50.8]); // SCL, top left
  });
  it("has the Uno's four holes", () => {
    expect(d.board!.holes.map((h) => [h.x, h.y, h.drill])).toEqual([
      [13.97, 2.54, 3.2],
      [15.24, 50.8, 3.2],
      [66.04, 7.62, 3.2],
      [66.04, 35.56, 3.2],
    ]);
  });
  it("keeps clear of the USB socket by the digital row and the power jack by the power row", () => {
    const [usb, jack] = UNO_SHIELD.keepClear;
    expect(usb!.outline[0]).toEqual([0, 32.38]);
    expect(usb!.outline[2]).toEqual([9.53, 43.81]);
    expect(jack!.outline[0]).toEqual([0, 3.18]);
    expect(jack!.outline[2]).toEqual([11.43, 12.07]);
  });
  it("gives PWM to the six pins the Uno marks, and holds back D0 and D1", () => {
    const pwm = UNO_SHIELD.pins.filter((p) => p.jobs.includes("pwm")).map((p) => p.name);
    expect(pwm).toEqual(["D3", "D5", "D6", "D9", "D10", "D11"]);
    expect(UNO_SHIELD.pins.filter((p) => p.avoid).map((p) => p.name)).toEqual(["IOREF", "RESET", "D0", "D1", "AREF"]);
    // The table's names are the host symbol's own.
    const def = lookup("arduino-uno-r3")!;
    for (const p of UNO_SHIELD.pins) {
      const name = def.symbol.pins.find((x) => x.number === p.pin)!.name;
      expect(name.replace(/[~{}+]/g, "").split("/"), `${p.name} is ${name}`).toContain(p.name);
    }
  });
});

describe("Raspberry Pi HAT (#956)", () => {
  const d = made(PI_HAT);
  it("is 65 × 56 mm with 3 mm corners", () => {
    expect(boardSize(d.board!)).toMatchObject({ x: 0, y: 0, w: 65, h: 56 });
    expect(plainBoard({ outline: d.board!.outline })).toMatchObject({ r: 3 });
    // Locked, its edges cannot be dragged; unlocked, they can.
    expect(plainBoard(d.board!)).toBeNull();
    expect(plainBoard(unlockStandard(d).board!)).toMatchObject({ w: 65, h: 56 });
  });
  it("centres the socket 29 mm from the left holes, on the line of the top two", () => {
    const pads = boardPads(d);
    const xs = pads.map((p) => p.at[0]);
    const ys = pads.map((p) => p.at[1]);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(3.5 + 29, 6);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(52.5, 6);
    // Pin 1 at the left end of the inner row; pin 2 outside it; pin 3 next along.
    expect(padAt(d, "1")).toEqual([8.37, 51.23]);
    expect(padAt(d, "2")).toEqual([8.37, 53.77]);
    expect(padAt(d, "3")).toEqual([10.91, 51.23]);
    expect(padAt(d, "40")).toEqual([56.63, 53.77]);
  });
  it("has four 2.75 mm holes 58 × 49 mm apart, each with bare board round it", () => {
    expect(d.board!.holes.map((h) => [h.x, h.y, h.drill])).toEqual([
      [3.5, 3.5, 2.75],
      [61.5, 3.5, 2.75],
      [3.5, 52.5, 2.75],
      [61.5, 52.5, 2.75],
    ]);
    for (const k of d.board!.keepouts) expect(k).toMatchObject({ tracks: true, pours: true });
  });
  it("cuts the camera slot and the display notch when asked", () => {
    const slots = made(PI_HAT, ["slots"]);
    expect(slots.board!.standard!.options).toEqual(["slots"]);
    expect(slots.board!.cutouts).toHaveLength(1);
    const { outline } = standardShape(PI_HAT, ["slots"]);
    expect(outline.some((c) => c.x === 5 && c.y === 20.5)).toBe(true);
    // Back to no slots: the cut-out goes.
    expect(made(PI_HAT, [], slots).board!.cutouts).toBeUndefined();
  });
  it("keeps the ID pins for the ID memory and gives hardware PWM to four pins", () => {
    expect(PI_HAT.pins.filter((p) => p.only === "id").map((p) => p.pin)).toEqual(["27", "28"]);
    expect(PI_HAT.pins.filter((p) => p.jobs.includes("pwm")).map((p) => p.name)).toEqual(["GPIO18", "GPIO12", "GPIO13", "GPIO19"]);
    const def = lookup("pi-header")!;
    for (const p of PI_HAT.pins) {
      const name = def.symbol.pins.find((x) => x.number === p.pin)!.name;
      expect(name.replace(/[~{}]/g, "").split("/"), `${p.name} is ${name}`).toContain(p.name);
    }
  });
});

describe("Push to PCB on a standard's board", () => {
  const block = (d: ElectronicsDesign, id: string, at: [number, number]) =>
    placeBlock(
      d,
      "sh1",
      buildBlock(
        STARTER_BLOCKS.find((b) => b.id === id)!,
        lookup,
      ),
      at,
    ).design;

  for (const std of STANDARDS)
    it(`lands new parts inside ${std.name}, clear of the host's pins, holes and tall parts`, () => {
      let d = made(std);
      d = block(d, "qwiic", [300, 0]);
      d = block(d, std.id === "raspberry-pi-hat" ? "hat-id-memory" : "button-led", [300, 200]);
      const { design } = pushToBoard(d);
      const board = design.board!;
      expect(board.outline).toEqual(made(std).board!.outline);
      const pins = boardPads(design).filter((p) => p.part === board.standard!.host);
      const added = board.placements.filter((at) => at.part !== board.standard!.host);
      expect(added.length).toBeGreaterThan(3);
      const size = boardSize(board);
      for (const at of added) {
        const part = design.parts.find((p) => p.id === at.part)!;
        const b = turnedBox(footprintBox(packageOf(design, part)!.footprint), at.rot);
        const box = { x1: at.x + b.x1, y1: at.y + b.y1, x2: at.x + b.x2, y2: at.y + b.y2 };
        expect(box.x1 >= 0 && box.y1 >= 0 && box.x2 <= size.w && box.y2 <= size.h, `${part.ref} on the board`).toBe(true);
        const hits = (x1: number, y1: number, x2: number, y2: number) => box.x1 < x2 && x1 < box.x2 && box.y1 < y2 && y1 < box.y2;
        for (const p of pins) expect(hits(p.at[0] - 0.5, p.at[1] - 0.5, p.at[0] + 0.5, p.at[1] + 0.5), `${part.ref} off pin ${p.pad.number}`).toBe(false);
        for (const h of board.holes)
          expect(hits(h.x - h.drill / 2, h.y - h.drill / 2, h.x + h.drill / 2, h.y + h.drill / 2), `${part.ref} off a hole`).toBe(false);
        for (const k of std.keepClear) {
          const xs = k.outline.map((q) => q[0]);
          const ys = k.outline.map((q) => q[1]);
          expect(hits(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), `${part.ref} off ${k.name}`).toBe(false);
        }
      }
    });
});

describe("the board check on a standard's board", () => {
  for (const std of STANDARDS)
    it(`has nothing to say about ${std.name}'s own connector, holes and keep-clear areas`, () => {
      const d = made(std);
      // A bare HAT is told it has no ID memory yet, which is advice of its own (#959).
      const found = checkBoard(d).filter((r) => r.rule !== "unrouted" && r.rule !== "standard-advice");
      expect(found.map((r) => r.text)).toEqual([]);
    });
});

describe("the host under the board in 3D (#960)", () => {
  it("puts the Pi under a HAT with its holes under the HAT's, 11 mm down", () => {
    const d = made(PI_HAT);
    const body = boardSolid(d)!.bodies.find((b) => b.part === "host")!;
    expect(body.ref).toBe("Raspberry Pi 5");
    expect(body.at).toEqual([42.5, 28, -12.4]);
    const holes = (body.catalogue!.part as unknown as { cutout: { holes: { at: [number, number] }[] } }).cutout.holes.map((h) => [
      h.at[0] + body.at[0],
      h.at[1] + body.at[1],
    ]);
    expect(holes.sort()).toEqual(PI_HAT.holes.map((h) => [h.x, h.y]).sort());
  });

  it("puts the Uno under a shield, outline on outline and holes under holes", () => {
    const d = made(UNO_SHIELD);
    const body = boardSolid(d)!.bodies.find((b) => b.part === "host")!;
    expect(body.ref).toBe("Arduino Uno R3");
    expect(body.at).toEqual([34.29, 26.67, -12.6]);
    const holes = (body.catalogue!.part as unknown as { cutout: { holes: { at: [number, number] }[] } }).cutout.holes.map((h) => [
      q(h.at[0] + body.at[0]),
      q(h.at[1] + body.at[1]),
    ]);
    expect(holes.sort()).toEqual(UNO_SHIELD.holes.map((h) => [h.x, h.y]).sort());
  });

  it("goes when the board leaves its standard", () => {
    expect(boardSolid(leaveStandard(made(PI_HAT)))!.bodies.some((b) => b.part === "host")).toBe(false);
  });
});
