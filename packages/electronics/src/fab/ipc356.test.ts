import { describe, expect, it } from "vitest";
import { boardPads } from "../board";
import { addVia } from "../pcb/route";
import { fabBoard } from "./fixture";
import { ipc356, shortNets } from "./ipc356";
import { orderPack } from "./pack";

/** Reads the records back by their columns, the way a tester's software does. */
function read(text: string) {
  return text
    .split("\n")
    .filter((l) => /^3[12]7/.test(l))
    .map((l) => ({
      smd: l.startsWith("327"),
      net: l.slice(3, 17).trim(),
      ref: l.slice(20, 26).trim(),
      pin: l.slice(27, 31).trim(),
      hole: l[32] === "D" ? { d: Number(l.slice(33, 37)) * 0.00254, plated: l[37] === "P" } : null,
      access: Number(l.slice(39, 41)),
      x: Number(l.slice(42, 49)) * 0.00254,
      y: Number(l.slice(50, 57)) * 0.00254,
      w: Number(l.slice(58, 62)) * 0.00254,
      h: Number(l.slice(63, 67)) * 0.00254,
      rot: Number(l.slice(68, 71)),
      mask: Number(l.slice(72, 73)),
    }));
}

describe("the IPC-D-356 netlist (#936)", () => {
  it("reads back with the board's own pads, vias and nets, and matches the golden file", async () => {
    const { d, nets } = fabBoard();
    const text = ipc356(d, "Fab board")!;
    await expect(text).toMatchFileSnapshot("./golden/fab-board.ipc");
    expect(text.split("\n").slice(-2)).toEqual(["999", ""]);
    // Every record is the same width, so a reader that goes by columns finds each field.
    const lines = text.split("\n").filter((l) => /^3[12]7/.test(l));
    // 73 columns: type 3, net 14, gap 3, part 6, dash 1, pin 4, gap 1, hole 6, access 3, X 8, Y 8, sizes 5 + 5, turn 4, mask 2.
    expect(new Set(lines.map((l) => l.length))).toEqual(new Set([73]));

    const back = read(text);
    const short = shortNets(nets);
    const pads = boardPads(d);
    expect(back.filter((r) => r.ref !== "VIA")).toHaveLength(pads.length);
    for (const p of pads) {
      const r = back.find((x) => x.ref === p.ref && x.pin === p.pad.number)!;
      expect(r.net).toBe(short.get(p.net));
      expect(r.x).toBeCloseTo(p.at[0], 2);
      expect(r.y).toBeCloseTo(p.at[1], 2);
      expect(r.smd).toBe(p.pad.kind === "smd");
      // A surface pad is probed from its own side, bare of mask there; a hole from either.
      expect([r.access, r.mask]).toEqual(p.pad.kind === "smd" ? [1, 2] : [0, 0]);
    }
    expect(back.find((r) => r.ref === "R1")!.rot).toBe(30);
    const via = back.find((r) => r.ref === "VIA")!;
    expect(via).toMatchObject({ net: short.get(nets[0]), pin: "", access: 0, mask: 3, hole: { plated: true } });
    expect([via.x, via.y]).toEqual([expect.closeTo(20, 2), expect.closeTo(30, 2)]);
    expect(via.hole!.d).toBeCloseTo(d.board!.vias[0]!.drill, 2);
  });

  it("keeps long net names apart in the 14 characters a record holds", () => {
    const short = shortNets(["MOTOR_DRIVER_LEFT_A", "MOTOR_DRIVER_LEFT_B", "GND", "Net-(R1-1)", "µ sense"]);
    expect(short.get("GND")).toBe("GND");
    expect(short.get("MOTOR_DRIVER_LEFT_A")).toBe("MOTOR_DRIVER_L");
    expect(short.get("MOTOR_DRIVER_LEFT_B")).toBe("MOTOR_DRIVER~1");
    expect(short.get("µ sense")).toBe("__sense");
    expect(new Set(short.values()).size).toBe(5);
    // The file says which is which.
    const { d } = fabBoard();
    const long = addVia(d, "MOTOR_DRIVER_LEFT_A", 40, 10);
    expect(ipc356(long, "x")).toContain("C  Net MOTOR_DRIVER_L is MOTOR_DRIVER_LEFT_A");
  });

  it("goes in the pack for one board, and stays out of a panel's", () => {
    const { d } = fabBoard();
    expect(orderPack(d, "pcbway", "My board")!.netlist).toMatchObject({ name: "My-board.ipc" });
    expect(orderPack(d, "pcbway", "My board", { rows: 2, cols: 2, join: "tabs", gap: 2, rail: 5 } as never)!.netlist).toBeNull();
  });
});
