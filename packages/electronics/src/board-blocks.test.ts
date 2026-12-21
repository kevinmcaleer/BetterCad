import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "./blocks";
import { lookup } from "./blocks.test";
import { placePart, rotateOnBoard } from "./edit";
import { STARTER_BLOCKS } from "./library/blocks";
import { emptyDesign, packageOf, type ElectronicsDesign, type Placement } from "./model";
import { addMountingHoles, boardGroups, clusters, footprintBox, pickGroups, pushToBoard, turnedBox } from "./sync";

const spec = (id: string) => STARTER_BLOCKS.find((b) => b.id === id)!;
const place = (d: ElectronicsDesign, id: string, at: [number, number]) => placeBlock(d, "sh1", buildBlock(spec(id), lookup), at).design;
const boxOf = (d: ElectronicsDesign, at: Placement) => {
  const part = d.parts.find((p) => p.id === at.part)!;
  const b = turnedBox(footprintBox(packageOf(d, part)!.footprint), at.rot);
  return { x1: at.x + b.x1, y1: at.y + b.y1, x2: at.x + b.x2, y2: at.y + b.y2 };
};
const overlap = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) =>
  a.x1 < b.x2 - 1e-6 && b.x1 < a.x2 - 1e-6 && a.y1 < b.y2 - 1e-6 && b.y1 < a.y2 - 1e-6;
const span = (boxes: ReturnType<typeof boxOf>[]) => ({
  x1: Math.min(...boxes.map((b) => b.x1)),
  x2: Math.max(...boxes.map((b) => b.x2)),
  y1: Math.min(...boxes.map((b) => b.y1)),
  y2: Math.max(...boxes.map((b) => b.y2)),
});

describe("blocks on the board (#774)", () => {
  it("lays every block's guide out with no courtyards overlapping", () => {
    const guided = STARTER_BLOCKS.filter((b) => b.layout);
    expect(guided.length).toBeGreaterThanOrEqual(4);
    for (const b of guided) {
      const d = place(emptyDesign(), b.id, [0, 0]);
      const [c] = clusters(
        d,
        d.parts.map((p) => p.id),
      );
      expect(c!.placements).toHaveLength(d.parts.length);
      const boxes = c!.placements.map((at) => boxOf(d, at));
      for (let i = 0; i < boxes.length; i += 1)
        for (let j = i + 1; j < boxes.length; j += 1) expect(overlap(boxes[i]!, boxes[j]!), `${b.id} ${i} ${j}`).toBe(false);
      // The regulator's capacitors sit right by it: the whole block fits in a small square.
      const all = span(boxes);
      expect(all.x2 - all.x1).toBeLessThan(20);
    }
  });

  // The RP2350's 0.4 mm pins need room to get out: its own capacitors, crystal and flash in rows beside it walled them in.
  it("sets a microcontroller core block out round its chip, each part by the pins it joins (#998)", () => {
    for (const id of ["rp2350a-core", "rp2350b-core", "rp2040-core"]) {
      const d = place(emptyDesign(), id, [0, 0]);
      const [c] = clusters(
        d,
        d.parts.map((p) => p.id),
      );
      expect(c!.placements).toHaveLength(d.parts.length);
      const at = (ref: string) => c!.placements.find((p) => p.ref === ref)!;
      const chip = boxOf(d, at("U1"));
      const room = { x1: chip.x1 - 2.5, y1: chip.y1 - 2.5, x2: chip.x2 + 2.5, y2: chip.y2 + 2.5 };
      const others = c!.placements.filter((p) => p.ref !== "U1").map((p) => boxOf(d, p));
      // Nothing in the room round the chip, nothing on top of anything else, and parts on more than one side.
      for (const b of others) expect(overlap(b, room), id).toBe(false);
      for (let i = 0; i < others.length; i += 1) for (let j = i + 1; j < others.length; j += 1) expect(overlap(others[i]!, others[j]!)).toBe(false);
      const mid = [(chip.x1 + chip.x2) / 2, (chip.y1 + chip.y2) / 2];
      const side = (b: ReturnType<typeof boxOf>) => {
        const [x, y] = [(b.x1 + b.x2) / 2 - mid[0]!, (b.y1 + b.y2) / 2 - mid[1]!];
        return Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : y > 0 ? "top" : "bottom";
      };
      expect(new Set(others.map(side)).size, id).toBeGreaterThan(1);
      // The crystal sits by the chip's XIN pin.
      const u1 = d.parts.find((p) => p.id === at("U1").part)!;
      const pkg = packageOf(d, u1)!;
      const pin = d.defs[u1.def]!.symbol.pins.find((p) => p.name === "XIN")!;
      const pad = pkg.footprint.pads.find((p) => (pkg.pinMap?.[pin.number] ?? [pin.number]).includes(p.number))!;
      const y1 = boxOf(d, at("Y1"));
      expect(Math.hypot((y1.x1 + y1.x2) / 2 - at("U1").x - pad.x, (y1.y1 + y1.y2) / 2 - at("U1").y - pad.y), id).toBeLessThan(10);
    }
  });

  it("pushes each group's footprints together, on the board, apart from the others", () => {
    let d = place(emptyDesign(), "reg-3v3-linear", [0, 0]);
    d = place(d, "i2c-level-shifter", [200, 0]);
    d = placePart(d, "sh1", lookup("resistor")!, { x: 0, y: 200 }).design;
    const { design } = pushToBoard(d);
    const board = design.board!;
    const edge = { x: Math.max(...board.outline.map((c) => c.x)), y: Math.max(...board.outline.map((c) => c.y)) };
    const groups = design.sheets[0]!.groups!;
    const boxes = groups.map((g) => {
      const parts = new Set(design.sheets[0]!.symbols.filter((y) => g.members.includes(y.id)).map((y) => y.part));
      return span(board.placements.filter((p) => parts.has(p.part)).map((at) => boxOf(design, at)));
    });
    for (const b of boxes) expect(b.x1 > 0 && b.y1 > 0 && b.x2 < edge.x && b.y2 < edge.y).toBe(true);
    // Each cluster stays compact, and the two clusters don't overlap.
    expect(boxes[1]!.x2 - boxes[1]!.x1).toBeLessThan(20);
    expect(overlap(boxes[0]!, boxes[1]!)).toBe(false);
    const all = board.placements.map((at) => boxOf(design, at));
    for (let i = 0; i < all.length; i += 1) for (let j = i + 1; j < all.length; j += 1) expect(overlap(all[i]!, all[j]!)).toBe(false);
    expect(board.placements).toHaveLength(design.parts.length);
    // Until the first track is laid, each cluster shows its group's name.
    expect(boardGroups(design, new Set()).map((g) => g.name)).toEqual(groups.map((g) => g.name));
  });

  it("picks a group's footprints from one of them, and turns them as one", () => {
    let d = place(emptyDesign(), "drv8833", [0, 0]);
    d = placePart(d, "sh1", lookup("resistor")!, { x: 0, y: 200 }).design;
    const { design } = pushToBoard(d);
    const lone = design.parts.find(
      (p) => p.ref.startsWith("R") && !design.sheets[0]!.groups![0]!.members.some((m) => design.sheets[0]!.symbols.find((y) => y.id === m)?.part === p.id),
    )!;
    const block = design.parts.filter((p) => p.id !== lone.id).map((p) => p.id);
    expect(pickGroups(design, [block[1]!]).sort()).toEqual([...block].sort());
    expect(pickGroups(design, [lone.id])).toEqual([lone.id]);
    const before = design.board!.placements.filter((p) => block.includes(p.part)).map((at) => boxOf(design, at));
    const turned = rotateOnBoard(design, block);
    const after = turned.board!.placements.filter((p) => block.includes(p.part)).map((at) => boxOf(turned, at));
    for (let i = 0; i < after.length; i += 1) for (let j = i + 1; j < after.length; j += 1) expect(overlap(after[i]!, after[j]!)).toBe(false);
    // A quarter turn swaps the cluster's width and height.
    const [b, a] = [span(before), span(after)];
    expect(a.x2 - a.x1).toBeCloseTo(b.y2 - b.y1, 0);
    expect(a.y2 - a.y1).toBeCloseTo(b.x2 - b.x1, 0);
  });
});

describe("mounting holes on a first push (#983)", () => {
  it("puts an M3 hole near each corner of a new board, clear of every part", () => {
    let d = place(emptyDesign(), "drv8833", [0, 0]);
    d = place(d, "reg-3v3-linear", [120, 0]);
    const pushed = addMountingHoles(pushToBoard(d).design);
    const board = pushed.board!;
    expect(board.holes.length).toBeGreaterThanOrEqual(3);
    for (const h of board.holes) {
      expect(h.drill).toBe(3.2);
      for (const at of board.placements) {
        const b = boxOf(pushed, at);
        const gap = Math.hypot(Math.max(b.x1 - h.x, 0, h.x - b.x2), Math.max(b.y1 - h.y, 0, h.y - b.y2));
        expect(gap, `${h.x}, ${h.y}`).toBeGreaterThan(1.6);
      }
    }
    // A board that has its holes already, or no board at all, is left alone.
    expect(addMountingHoles(pushed)).toBe(pushed);
    expect(addMountingHoles(d)).toBe(d);
  });

  // Ask AI placed four mounting hole parts, and Push to PCB set them out among the parts like any other.
  it("moves the schematic's own mounting hole parts to the corners instead of adding holes (#998)", () => {
    let d = place(emptyDesign(), "drv8833", [0, 0]);
    d = place(d, "reg-3v3-linear", [120, 0]);
    for (let i = 0; i < 4; i += 1) d = placePart(d, "sh1", lookup("mounting-hole")!, { x: 40 * i, y: 200 }).design;
    const before = pushToBoard(d).design;
    const pushed = addMountingHoles(before);
    const board = pushed.board!;
    expect(board.holes).toEqual([]);
    const own = new Set(pushed.parts.filter((p) => /mounting/i.test(pushed.defs[p.def]!.name)).map((p) => p.id));
    const holes = board.placements.filter((p) => own.has(p.part));
    expect(holes).toHaveLength(4);
    const e = { x: Math.max(...board.outline.map((c) => c.x)), y: Math.max(...board.outline.map((c) => c.y)) };
    // Each within a third of the board of a different corner, and clear of the other parts.
    const corners = new Set(
      holes.map((h) => `${h.x < e.x / 3 ? "l" : h.x > (2 * e.x) / 3 ? "r" : "?"}${h.y < e.y / 3 ? "b" : h.y > (2 * e.y) / 3 ? "t" : "?"}`),
    );
    expect([...corners].filter((c) => !c.includes("?"))).toHaveLength(holes.length);
    for (const h of holes) for (const at of board.placements.filter((p) => !own.has(p.part))) expect(overlap(boxOf(pushed, h), boxOf(pushed, at))).toBe(false);
    expect(before.board!.placements.filter((p) => own.has(p.part))).not.toEqual(holes);
  });
});
