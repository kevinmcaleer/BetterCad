import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pointInPolygon, ratsnest } from "../board";
import { lookup } from "../blocks.test";
import { addLabel, placePart } from "../edit";
import { emptyDesign, packageOf } from "../model";
import { placedPins } from "../nets";
import { footprintBox, pushToBoard, turnedBox } from "../sync";
import { netRules } from "./copper";
import { areaRect } from "./customRules";
import type { ElectronicsDesign } from "../model";
import { sampleBoard } from "../sample";
import { applyRoutes, autoroute, type RouteProgress } from "./autoroute";
import { checkBoard } from "./drc";
import { addKeepout } from "./route";
import { boardState } from "./state";

const bare = (d: ElectronicsDesign): ElectronicsDesign => ({ ...d, board: { ...d.board!, tracks: [], vias: [] } });
const left = (d: ElectronicsDesign) => {
  const s = boardState(d);
  return ratsnest(s.pads, s.joined);
};
const errors = (d: ElectronicsDesign) => checkBoard(d).filter((r) => r.rule !== "unrouted");

describe("the autorouter (#647)", () => {
  const start = bare(sampleBoard());

  // Each of these searches a whole board. On a CI runner, two to three times slower than a laptop, they run past the
  // usual 5 s (the walled-in one took 5.5 s on 2026-12-21), so they get the 30 s the tests below already have.
  it("routes every connection of the sample board, and the result passes the board check", () => {
    const seen: RouteProgress[] = [];
    const todo = left(start).length;
    expect(todo).toBeGreaterThan(10);
    const r = autoroute(start, { onProgress: (p) => seen.push(p) });
    expect(r).toMatchObject({ routed: todo, total: todo, failed: [] });
    expect(checkBoard(r.design)).toEqual([]);
    expect(seen).toHaveLength(todo);
    expect(seen[todo - 1]).toMatchObject({ done: todo, total: todo, routed: todo, failed: 0 });
    // The routes alone lay the same board, so the page can lay them as one step.
    expect(applyRoutes(start, r.routes).board!.tracks.map((t) => t.pts)).toEqual(r.design.board!.tracks.map((t) => t.pts));
  }, 30000);

  it("leaves tracks and vias already on the board as they are", () => {
    const whole = sampleBoard();
    const kept = whole.board!.tracks.filter((_, i) => i % 2 === 0);
    const half = { ...whole, board: { ...whole.board!, tracks: kept } };
    const r = autoroute(half);
    expect(r.routed).toBeGreaterThan(0);
    for (const t of kept) expect(r.design.board!.tracks.find((x) => x.id === t.id)!.pts.slice(0, t.pts.length)).toEqual(t.pts);
    expect(r.design.board!.vias.slice(0, whole.board!.vias.length)).toEqual(whole.board!.vias);
    // The tracks taken out left their neighbours ending in mid air: a warning of this test's own making.
    expect(errors(r.design).filter((e) => e.rule !== "track-open")).toEqual([]);
  }, 30000);

  it("routes only the nets or the parts asked for", () => {
    const net = left(start)[0]!.net;
    const one = autoroute(start, { nets: [net] });
    expect(one.routed).toBeGreaterThan(0);
    expect(new Set(one.design.board!.tracks.map((t) => t.net))).toEqual(new Set([net]));
    expect(left(one.design).some((a) => a.net === net)).toBe(false);

    const part = boardState(start).pads.find((p) => p.net === net)!.part;
    const some = autoroute(start, { parts: [part] });
    expect(some.routed).toBeGreaterThan(0);
    expect(some.total).toBeLessThan(left(start).length);
  }, 30000);

  it("keeps to one side when asked, with no vias", () => {
    const r = autoroute(start, { layers: ["top"] });
    expect(r.routed).toBeGreaterThan(0);
    expect(r.design.board!.vias).toEqual([]);
    expect(r.design.board!.tracks.every((t) => t.layer === "top")).toBe(true);
    expect(errors(r.design)).toEqual([]);
  }, 30000);

  it("lists the connections it finds no way for, and lays nothing for them", () => {
    const air = left(start).sort((x, y) => Math.hypot(y.a[0] - y.b[0], y.a[1] - y.b[1]) - Math.hypot(x.a[0] - x.b[0], x.a[1] - x.b[1]))[0]!;
    // A keep-out all round one end.
    const [x, y] = air.a;
    let walled = start;
    for (const [p, c] of [
      [
        [x - 6, y - 6],
        [x + 6, y - 5],
      ],
      [
        [x - 6, y + 5],
        [x + 6, y + 6],
      ],
      [
        [x - 6, y - 6],
        [x - 5, y + 6],
      ],
      [
        [x + 5, y - 6],
        [x + 6, y + 6],
      ],
    ] as [[number, number], [number, number]][])
      walled = addKeepout(walled, p, c);
    const r = autoroute(walled, { nets: [air.net] });
    expect(r.failed.length).toBeGreaterThan(0);
    expect(r.failed[0]!.net).toBe(air.net);
    expect(errors(r.design).filter((e) => e.rule === "keepout" && /track/.test(e.text))).toEqual([]);
  }, 30000);

  it("does nothing on a design with no board", () => {
    const d = { ...start, board: undefined } as ElectronicsDesign;
    expect(autoroute(d)).toMatchObject({ design: d, routes: [], routed: 0, total: 0 });
  });
});

describe("the autorouter takes its own tracks up, and reaches pads off its grid (#754)", () => {
  const fixture = (name: string): ElectronicsDesign =>
    bare(JSON.parse(readFileSync(join(__dirname, `../../../../fixtures/electronics/${name}.design.json`), "utf8")) as ElectronicsDesign);

  it("routes the sample board and two denser boards from bare, and each passes the board check", () => {
    for (const d of [bare(sampleBoard()), fixture("pico-servo-board"), fixture("tangle")]) {
      const r = autoroute(d);
      expect(r.failed).toEqual([]);
      expect(r.routed).toBe(r.total);
      expect(checkBoard(r.design).filter((e) => e.level === "error")).toEqual([]);
    }
  }, 30000);

  it("makes a connection it had no way for by taking up its own routes nearby and laying them again", () => {
    const d = fixture("tangle");
    const once = autoroute(d, { layers: ["top"], ripUp: false });
    const again = autoroute(d, { layers: ["top"] });
    expect(again.routed).toBeGreaterThan(once.routed);
    expect(again.failed.length).toBeLessThan(once.failed.length);
    expect(errors(again.design).filter((e) => e.level === "error")).toEqual([]);
    expect(applyRoutes(d, again.routes).board!.tracks.length).toBe(again.design.board!.tracks.length);
  }, 30000);

  it("never moves a track that was on the board before it started", () => {
    const whole = JSON.parse(readFileSync(join(__dirname, "../../../../fixtures/electronics/tangle.design.json"), "utf8")) as ElectronicsDesign;
    const kept = whole.board!.tracks.filter((_, i) => i % 3 === 0);
    const some = { ...whole, board: { ...whole.board!, tracks: kept, vias: [] } };
    const r = autoroute(some, { layers: ["top"] });
    for (const t of kept) expect(r.design.board!.tracks.find((x) => x.id === t.id)!.pts.slice(0, t.pts.length)).toEqual(t.pts);
  }, 30000);

  it("reaches a pad between its grid lines with a short exact piece", () => {
    const start = bare(sampleBoard());
    const r = autoroute(start, { pitch: 0.4, fanout: false });
    expect(r.failed).toEqual([]);
    const pads = boardState(start).pads.map((p) => p.at);
    const onPad = (p: [number, number]) => pads.some((a) => Math.abs(a[0] - p[0]) < 1e-6 && Math.abs(a[1] - p[1]) < 1e-6);
    // Every route starts and ends dead on a pad, whatever the grid.
    for (const route of r.routes) {
      const first = route.tracks[0]!.pts[0]!;
      const last = route.tracks.at(-1)!.pts.at(-1)!;
      expect(onPad(first) && onPad(last)).toBe(true);
    }
    expect(errors(r.design).filter((e) => e.level === "error")).toEqual([]);
  }, 30000);
});

describe("the autorouter keeps to area rules (#989)", () => {
  /** An RP2350A with eight GPIO pins in a row each joined to a header pin, pushed to a board. */
  function fine(): ElectronicsDesign {
    let d = placePart(emptyDesign(), "sh1", lookup("rp2350a")!, { x: 0, y: 0 }).design;
    const header = placePart(d, "sh1", lookup("header-1x08")!, { x: 60, y: 0 });
    d = header.design;
    const pins = placedPins(d);
    for (let k = 0; k < 8; k += 1) {
      const a = pins.find((p) => p.ref === "U1" && p.name === `GPIO${k}`)!;
      const b = pins.find((p) => p.ref === header.part.ref && p.pin === String(k + 1))!;
      d = addLabel(addLabel(d, "sh1", `G${k}`, a.at[0], a.at[1]), "sh1", `G${k}`, b.at[0], b.at[1]);
    }
    return pushToBoard(d).design;
  }
  /** A rule round the chip's footprint, as KiCad's `A.intersectsCourtyard('U1')` would be. */
  function withArea(d: ElectronicsDesign): ElectronicsDesign {
    const u = d.parts.find((p) => p.ref === "U1")!;
    const at = d.board!.placements.find((p) => p.part === u.id)!;
    const b = turnedBox(footprintBox(packageOf(d, u)!.footprint), at.rot);
    const area = areaRect(at.x + b.x1 - 1, at.y + b.y1 - 1, at.x + b.x2 + 1, at.y + b.y2 + 1);
    return { ...d, board: { ...d.board!, customRules: [{ id: "r", name: "RP2350 fan-out", kind: "area", area, trackWidth: 0.15, clearance: 0.15 }] } };
  }

  it("necks tracks down round a 0.4 mm pitch chip, widens them once clear, and the board check passes", () => {
    const d = withArea(fine());
    const r = autoroute(d);
    expect(r.failed).toEqual([]);
    expect(r.routed).toBe(r.total);
    // Without the rule the net's own tracks and gaps are too wide to leave the pins.
    expect(autoroute(fine()).failed.length).toBeGreaterThan(0);
    expect(errors(r.design)).toEqual([]);
    const widths = new Set(r.design.board!.tracks.map((t) => t.width));
    expect([...widths].sort()).toEqual([0.15, netRules(d.board!, "G0").trackWidth].sort());
    // Every narrow piece reaches into the area; every wide one stays out of it.
    const area = d.board!.customRules![0]!.area!;
    for (const t of r.design.board!.tracks)
      expect(t.pts.some((p) => pointInPolygon(p, area)), `${t.net} ${t.width}`).toBe(t.width === 0.15);
  }, 30000);
});
