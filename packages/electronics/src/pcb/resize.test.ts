import { describe, expect, it } from "vitest";
import { boardSize } from "../board";
import { emptyBoard, emptyDesign, type ElectronicsDesign } from "../model";
import { addPour, wholeBoard } from "./pour";
import { boardGripAt, boxOutline, boxResized, gripCursor, plainBoard, resizeBoard, setBoardBox } from "./resize";
import { roundedOutline, setBoard } from "./route";

const design = (w = 50, h = 40, r = 0): ElectronicsDesign => ({ ...emptyDesign(), board: { ...emptyBoard(w, h), outline: roundedOutline(w, h, r) } });

describe("resizing a plain board by its edges (#950)", () => {
  it("knows a plain board from one that follows the model or has its own shape", () => {
    expect(plainBoard(design().board!)).toEqual({ x: 0, y: 0, w: 50, h: 40, r: 0 });
    expect(plainBoard(design(50, 40, 3).board!)).toEqual({ x: 0, y: 0, w: 50, h: 40, r: 3 });
    expect(plainBoard({ ...design().board!, outlineFrom: { sketch: "s1" } })).toBeNull();
    const slanted = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 40, y: 40 },
      { x: 0, y: 40 },
    ];
    expect(plainBoard({ outline: slanted })).toBeNull();
    expect(plainBoard({ outline: [...slanted, { x: -5, y: 20 }] })).toBeNull();
  });

  it("finds the edge or corner under the pointer", () => {
    const box = plainBoard(design().board!)!;
    expect(boardGripAt(box, [50.3, 20], 0.5)).toEqual({ x: "max" });
    expect(boardGripAt(box, [0.2, 20], 0.5)).toEqual({ x: "min" });
    expect(boardGripAt(box, [25, 39.8], 0.5)).toEqual({ y: "max" });
    expect(boardGripAt(box, [49.8, 0.1], 0.5)).toEqual({ x: "max", y: "min" });
    expect(boardGripAt(box, [25, 20], 0.5)).toBeNull();
    // In line with an edge but past the end of it.
    expect(boardGripAt(box, [50, 60], 0.5)).toBeNull();
  });

  it("moves only the sides held, and keeps the others", () => {
    const box = plainBoard(design().board!)!;
    expect(boxResized(box, { x: "max" }, [70, 99])).toEqual({ x: 0, y: 0, w: 70, h: 40, r: 0 });
    expect(boxResized(box, { x: "min" }, [-10, 5])).toEqual({ x: -10, y: 0, w: 60, h: 40, r: 0 });
    expect(boxResized(box, { x: "min", y: "max" }, [10, 55])).toEqual({ x: 10, y: 0, w: 40, h: 55, r: 0 });
  });

  it("stops at 2 mm and at 500 mm", () => {
    const box = plainBoard(design().board!)!;
    expect(boxResized(box, { x: "max" }, [-30, 0])).toMatchObject({ x: 0, w: 2 });
    expect(boxResized(box, { x: "min" }, [80, 0])).toMatchObject({ x: 48, w: 2 });
    expect(boxResized(box, { y: "max" }, [0, 9000])).toMatchObject({ y: 0, h: 500 });
  });

  it("resizes the board and keeps its round corners", () => {
    const d = resizeBoard(design(50, 40, 3), { x: "min", y: "min" }, [-5, -10]);
    expect(boardSize(d.board!)).toEqual({ x: -5, y: -10, w: 55, h: 50 });
    expect(plainBoard(d.board!)).toEqual({ x: -5, y: -10, w: 55, h: 50, r: 3 });
    expect(boxOutline({ x: 1, y: 2, w: 10, h: 5, r: 0 })).toEqual([
      { x: 1, y: 2 },
      { x: 11, y: 2 },
      { x: 11, y: 7 },
      { x: 1, y: 7 },
    ]);
  });

  it("takes a pour over the whole board with it, and leaves a smaller pour alone", () => {
    let d = design();
    d = addPour(d, "GND", "top", wholeBoard(d.board!));
    d = addPour(d, "VCC", "bottom", [
      [5, 5],
      [20, 5],
      [20, 20],
      [5, 20],
    ]);
    const small = d.board!.pours[1]!.outline;
    const next = resizeBoard(d, { x: "max", y: "max" }, [80, 60]);
    expect(next.board!.pours[0]!.outline).toEqual(wholeBoard(next.board!));
    expect(next.board!.pours[1]!.outline).toEqual(small);
  });

  it("leaves a board that follows the model, or has a shape of its own, as it is", () => {
    const d = design();
    const following = { ...d, board: { ...d.board!, outlineFrom: { sketch: "s1" } } };
    expect(resizeBoard(following, { x: "max" }, [80, 0])).toBe(following);
    const own = setBoard(d, { outline: [...d.board!.outline, { x: -5, y: 20 }] });
    expect(setBoardBox(own, { x: 0, y: 0, w: 10, h: 10, r: 0 })).toBe(own);
  });

  it("shows which way a grip drags", () => {
    expect(gripCursor({ x: "max" })).toBe("ew-resize");
    expect(gripCursor({ y: "min" })).toBe("ns-resize");
    // Y runs up the board and down the screen: the bottom left and top right corners share a pointer.
    expect(gripCursor({ x: "min", y: "min" })).toBe("nesw-resize");
    expect(gripCursor({ x: "max", y: "min" })).toBe("nwse-resize");
  });
});
