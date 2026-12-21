/**
 * The shield and HAT samples (#964): "Motor shield for an Uno" and "Robot HAT for a Pi". Each starts from its
 * standard, places blocks from the Blocks shelf, joins them with Join it for me, is pushed to the board and laid out
 * with Lay it out, the way the guide walks a beginner through it.
 */
import { buildBlock, placeBlock } from "./blocks";
import { joinAll, joinPoint } from "./connect";
import { addNoConnect, placePart } from "./edit";
import { STARTER_BLOCKS } from "./library/blocks";
import { inflate, type LibraryPack } from "./library/pack";
import starter from "../library/starter.json";
import { emptyDesign, withFixedIds, type ElectronicsDesign, type Id, type P2 } from "./model";
import { netlist, placedPins } from "./nets";
import { layOut } from "./pcb/layout";
import { applyPreset } from "./pcb/rules";
import { slim } from "./sampleBlocks";
import { applyStandard, PI_HAT, UNO_SHIELD, type BoardStandard } from "./standards";
import { pushToBoard } from "./sync";

const pack = starter as unknown as LibraryPack;
const lookup = (id: string) => {
  const p = pack.parts.find((x) => x.id === id);
  return p && inflate(pack, p);
};

interface Recipe {
  standard: BoardStandard;
  /** Blocks in the order they are placed and joined, with where each goes on the sheet, mm. */
  blocks: [id: string, at: P2][];
  /** Joins Join it for me leaves to the person: a block's point to a pin of the host by its name. */
  joins: [block: string, point: string, hostPin: string][];
  /** Motors on the first motor driver's outputs. */
  motors: number;
}

/** What a recipe built, and what Join it for me said as it went: the tests read both. */
export interface Built {
  design: ElectronicsDesign;
  left: string[];
}

function make(r: Recipe, laid: boolean): Built {
  const left: string[] = [];
  const design = withFixedIds(() => {
    let d = applyStandard(emptyDesign(), r.standard, lookup)!.design;
    const sheet = d.sheets[0]!.id;
    const host = d.board!.standard!.host!;
    const groups: Record<string, Id> = {};
    const point = (block: string, name: string): P2 => {
      const s = d.sheets[0]!;
      const g = s.groups!.find((x) => x.id === groups[block])!;
      const l = s.labels.find((x) => x.id === g.block!.points.find((p) => p.name === name)!.label)!;
      return [l.x, l.y];
    };
    const pin = (part: Id, by: (p: { pin: string; name: string }) => boolean): P2 => placedPins(d).find((p) => p.part === part && by(p))!.at;
    for (const [id, at] of r.blocks) {
      const placed = placeBlock(
        d,
        sheet,
        buildBlock(
          STARTER_BLOCKS.find((b) => b.id === id)!,
          lookup,
        ),
        at,
      );
      d = placed.design;
      groups[id] = placed.group!;
      for (const [block, name, hostPin] of r.joins)
        if (block === id)
          d = joinPoint(
            d,
            sheet,
            point(block, name),
            pin(host, (p) => p.name.split("/").includes(hostPin)),
          );
      const joined = joinAll(d, sheet, placed.group!);
      d = joined.design;
      left.push(...joined.left.map((l) => `${id} ${l.name}: ${l.why}`));
    }
    const driver = r.blocks.map(([id]) => id).find((id) => id === "drv8833" || id === "tb6612fng");
    for (let i = 0; i < r.motors && driver; i += 1) {
      const side = "AB"[i]!;
      const motor = placePart(d, sheet, lookup("motor-dc")!, { x: 420, y: 160 - i * 60 });
      d = motor.design;
      d = joinPoint(
        d,
        sheet,
        point(driver, `${side}+`),
        pin(motor.part.id, (p) => p.pin === "1"),
      );
      d = joinPoint(
        d,
        sheet,
        point(driver, `${side}-`),
        pin(motor.part.id, (p) => p.pin === "2"),
      );
    }
    // The host's pins nothing uses are marked Not connected, as Mark unused pins does.
    const nl = netlist(d);
    for (const p of placedPins(d))
      if (p.part === host && !p.hidden && !nl.of.has(`${p.part}:${p.pin}`) && !nl.noConnect.has(`${p.part}:${p.pin}`))
        d = addNoConnect(d, sheet, p.at[0], p.at[1]);
    d = applyPreset(pushToBoard(slim(d)).design, "pcbway-2layer");
    return laid ? layOut(d).design : d;
  });
  return { design, left };
}

const MOTOR_SHIELD: Recipe = {
  standard: UNO_SHIELD,
  blocks: [["drv8833", [260, 120]]],
  joins: [["drv8833", "VM", "VIN"]],
  motors: 2,
};

const ROBOT_HAT: Recipe = {
  standard: PI_HAT,
  blocks: [
    ["hat-id-memory", [-260, 120]],
    ["tb6612fng", [260, 120]],
    ["qwiic", [-260, -60]],
  ],
  joins: [
    ["tb6612fng", "VM", "5V"],
    ["tb6612fng", "VCC", "3V3"],
    // The direction pins are plain on and off, so any free pin does: these four sit together at the end of the header.
    ["tb6612fng", "AIN1", "GPIO5"],
    ["tb6612fng", "AIN2", "GPIO6"],
    ["tb6612fng", "BIN1", "GPIO16"],
    ["tb6612fng", "BIN2", "GPIO26"],
  ],
  motors: 2,
};

/** Motor shield for an Uno: a two-motor driver fed from VIN, with its motors. `laid` false stops after Push to PCB. */
export const motorShield = (laid = true): Built => make(MOTOR_SHIELD, laid);
/** Robot HAT for a Pi: the ID memory, a two-motor driver on the Pi's 5 V and a Qwiic socket. */
export const robotHat = (laid = true): Built => make(ROBOT_HAT, laid);
export const motorShieldBoard = (): ElectronicsDesign => motorShield().design;
export const robotHatBoard = (): ElectronicsDesign => robotHat().design;
