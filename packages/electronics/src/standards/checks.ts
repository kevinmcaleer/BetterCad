/**
 * Does the board still fit its standard (#959)? What a board house cannot know: the outline, connector and holes
 * where the host needs them, each host pin doing a job it can do, voltages that match the host's, no more current
 * than the host's supply pins give, and the blocks the standard asks for. One line each, with why it matters.
 */
import { ampsPoints } from "../amps";
import { signalJob } from "../connect";
import type { ElectronicsDesign, Id, P2 } from "../model";
import { netAt, netlist, type Netlist } from "../nets";
import { pointsJoined, voltRange, voltsOf } from "../points";
import { applyStandard, pinsByNumber, standardOf, standardShape } from "./index";
import type { PinJob } from "./types";

export interface StandardFinding {
  /** "standard" is something that will not work; "standard-advice" is worth knowing and can be waived. */
  rule: "standard" | "standard-advice";
  key: string;
  text: string;
  fix: string;
  at?: P2;
  parts: Id[];
}

/** "Two DC motors'" and "Buzzer's". */
const own = (name: string) => (name.endsWith("s") ? `${name}'` : `${name}'s`);
const near = (a: number, b: number) => Math.abs(a - b) < 0.011;
const JOB: Record<PinJob, string> = {
  digital: "plain on and off",
  pwm: "PWM",
  "analogue-in": "analogue in",
  "i2c-sda": "I2C data",
  "i2c-scl": "I2C clock",
  "uart-tx": "serial out",
  "uart-rx": "serial in",
  spi: "SPI",
};
const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}` : (words[0] ?? ""));

/** What has moved off the standard: "outline", "connector", "holes". Nothing when the board has no standard. */
export function movedFromStandard(d: ElectronicsDesign): ("outline" | "connector" | "holes")[] {
  const board = d.board;
  const std = standardOf(board);
  if (!board || !std) return [];
  const out: ("outline" | "connector" | "holes")[] = [];
  const shape = standardShape(std, board.standard?.options);
  const same = (a: { x: number; y: number; bulge?: number }[], b: typeof a) =>
    a.length === b.length && a.every((c, i) => near(c.x, b[i]!.x) && near(c.y, b[i]!.y) && near(c.bulge ?? 0, b[i]!.bulge ?? 0));
  const cuts = board.cutouts ?? [];
  if (!same(board.outline, shape.outline) || !shape.cutouts.every((c) => cuts.some((x) => same(x, c)))) out.push("outline");
  const at = board.placements.find((p) => p.part === board.standard?.host);
  const c = std.connector;
  if (!at || !near(at.x, c.x) || !near(at.y, c.y) || at.rot !== c.rot || at.side !== c.side) out.push("connector");
  if (!std.holes.every((h) => board.holes.some((x) => near(x.x, h.x) && near(x.y, h.y) && near(x.drill, h.drill)))) out.push("holes");
  return out;
}

/** Puts the outline, connector and holes back where the standard has them, and locks them. Null when the connector is gone from the schematic. */
export function restoreStandard(d: ElectronicsDesign): ElectronicsDesign | null {
  const std = standardOf(d.board);
  const host = d.parts.find((p) => p.id === d.board?.standard?.host);
  if (!std || !host) return null;
  return applyStandard(d, std, () => d.defs[host.def], d.board?.standard?.options)?.design ?? null;
}

export function standardChecks(d: ElectronicsDesign, nl: Netlist = netlist(d)): StandardFinding[] {
  const board = d.board;
  const std = standardOf(board);
  if (!board || !std) return [];
  const out: StandardFinding[] = [];
  const hostId = board.standard?.host;
  const host = d.parts.find((p) => p.id === hostId);
  const what = `${std.name} standard`;

  // 1. The shape the host needs.
  const moved = movedFromStandard(d);
  const WHY = {
    outline: `The outline no longer matches the ${what}, so the board may foul the ${std.host} or its case.`,
    connector: host
      ? `${std.connector.value} has moved from where the ${what} puts it, so the board will not plug in.`
      : `${std.connector.value} is gone, so the board cannot plug into ${std.article === "an" ? "an" : "a"} ${std.host}.`,
    holes: `The mounting holes no longer line up with the ${std.host}'s, so it cannot be screwed down.`,
  };
  for (const m of moved)
    out.push({
      rule: "standard",
      key: `moved:${m}`,
      text: WHY[m],
      fix: host
        ? "Press Put it back. To change the shape on purpose, pick Nothing under What it plugs into in Board setup."
        : "Pick the standard again in Board setup.",
      parts: m === "connector" && host ? [host.id] : [],
    });
  if (!host) return out;

  const table = pinsByNumber(std);
  const def = d.defs[host.def];
  const printed = (pin: string) => def?.symbol.pins.find((p) => p.number === pin)?.name ?? table.get(pin)?.name ?? pin;
  const netOf = (pin: string) => nl.of.get(`${host.id}:${pin}`);
  const nets = new Map(nl.nets.map((n) => [n.name, n]));
  const others = (pin: string) => (nets.get(netOf(pin) ?? "")?.pins ?? []).filter((p) => p.part !== host.id);
  /** The block each part belongs to. */
  const blockOf = new Map<Id, { def: string; name: string }>();
  const blocks: string[] = [];
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? []) {
      if (!g.block) continue;
      blocks.push(g.block.def);
      for (const y of sheet.symbols) if (g.members.includes(y.id)) blockOf.set(y.part, { def: g.block.def, name: g.name });
    }
  const servos = blocks.some((b) => /servo/i.test(b));

  // 2. Pins kept for one job, and pins best left alone.
  for (const [pin, hp] of table) {
    const on = others(pin);
    if (!on.length) continue;
    if (hp.only) {
      const wrong = on.filter((p) => blockOf.get(p.part)?.def !== std.blocks?.id?.block);
      if (wrong.length)
        out.push({
          rule: "standard",
          key: `only:${pin}`,
          text: `${printed(pin)} is joined to ${list([...new Set(wrong.map((p) => p.ref))])}. ${hp.note ?? `The ${std.host} keeps that pin for one job.`}`,
          fix: "Move that wire to another pin. Only the ID memory block goes on the ID pins.",
          at: undefined,
          parts: [...new Set(wrong.map((p) => p.part))],
        });
    } else if (hp.avoid && hp.jobs.length)
      out.push({
        rule: "standard-advice",
        key: `avoid:${pin}`,
        text: `${printed(pin)} is in use. ${hp.avoid}`,
        fix: "Move it to another pin if one is free, or waive this if you mean it.",
        parts: [...new Set(on.map((p) => p.part))],
      });
  }

  // 3. Each block's signals on pins that can do the job, at a voltage the host takes.
  const hostPinsOn = (net: string | undefined) => (net ? [...table.keys()].filter((pin) => netOf(pin) === net) : []);
  const free = (job: PinJob) =>
    [...table.values()]
      .filter((x) => !x.avoid && !x.only && x.jobs.includes(job) && !others(x.pin).length && !(job === "pwm" && servos && x.loses))
      .map((x) => printed(x.pin));
  const logic = std.logic.volts;
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? []) {
      if (!g.block) continue;
      const parts = [...new Set(sheet.symbols.filter((y) => g.members.includes(y.id)).map((y) => y.part))];
      const points = pointsJoined(sheet, g).filter((p) => p.joined);
      const feeds = g.block.points.flatMap((p) => (p.kind === "power-in" && voltRange(p.volts) ? [voltRange(p.volts)!] : []));
      const offLogic = feeds.length > 0 && !feeds.some((r) => logic >= r[0] - 0.3 && logic <= r[1] + 0.3);
      let shifted = false;
      for (const { point, at } of points) {
        const pins = hostPinsOn(netAt(nl, sheet.id, at));
        if (!pins.length) continue;
        const bus = point.kind === "i2c-sda" || point.kind === "i2c-scl";
        if (bus && offLogic && !shifted) {
          shifted = true;
          out.push({
            rule: "standard",
            key: `volts:${g.id}`,
            text: `${g.name} runs on ${g.block.points.find((p) => p.kind === "power-in")?.volts} and is wired straight to the ${std.host}'s ${logic} V I2C pins. One side will not read the other, and the lower-voltage side can be damaged.`,
            fix: "Put the I2C level shifter block between them.",
            at,
            parts,
          });
        }
        if (point.kind !== "signal-in" && point.kind !== "signal-out" && !bus) continue;
        const job: PinJob = bus ? (point.kind as PinJob) : signalJob(point);
        const high = voltsOf(point.volts);
        for (const pin of pins) {
          const hp = table.get(pin)!;
          if (hp.only || hp.avoid) continue;
          if (point.kind === "signal-out" && high !== null && high > logic + 0.3)
            out.push({
              rule: "standard",
              key: `high:${g.id}:${point.name}`,
              text: `${own(g.name)} ${point.name} puts out ${point.volts} and ${printed(pin)} takes ${logic} V at most. It can damage the ${std.host}.`,
              fix: "Put a level shifter block between them.",
              at,
              parts,
            });
          const lost = job === "pwm" && servos && hp.loses;
          if (hp.jobs.includes(job) && !lost) continue;
          const to = free(job);
          out.push({
            rule: "standard",
            key: `job:${g.id}:${point.name}`,
            text: lost
              ? `${own(g.name)} ${point.name} needs PWM, and ${printed(pin)} loses it while servos are on the board. ${hp.loses!.why}`
              : `${own(g.name)} ${point.name} needs ${JOB[job]}, which ${printed(pin)} on the ${std.host} cannot do.`,
            fix: to.length ? `Move it to ${list(to.slice(0, 4))}.` : `No pin that can do it is free. Free one, or add a chip that does ${JOB[job]}.`,
            at,
            parts,
          });
        }
      }
    }

  // 4. Power: what the host's pins can give, and power fed back into the host.
  const amps = ampsPoints(d, nl);
  for (const rail of std.rails) {
    const net = netOf(rail.pins[0]!);
    if (!net) continue;
    const draws = amps.filter((a) => a.kind === "power-in" && a.net === net);
    const total = Math.round(draws.reduce((sum, a) => sum + a.amps, 0) * 1000);
    if (rail.maxMa && total > rail.maxMa)
      out.push({
        rule: "standard",
        key: `rail:${rail.name}`,
        text: `${list(draws.map((a) => a.name)).replace(" or ", " and ")} can draw ${total} mA from the ${std.host}'s ${rail.name} pin, which gives ${rail.maxMa} mA. The ${std.host} will reset or its regulator will overheat.`,
        fix: "Give them a regulator block of their own.",
        at: draws[0]?.at,
        parts: [...new Set(draws.flatMap((a) => a.parts))],
      });
    const feeds = amps.filter((a) => a.kind === "power-out" && a.net === net);
    const fed = (nets.get(net)?.pins ?? []).filter((p) => p.part !== host.id && p.type === "power_out");
    const guard = std.blocks?.power;
    const through =
      feeds.some((a) => a.parts.some((id) => blockOf.get(id)?.def === guard?.block)) || fed.some((p) => blockOf.get(p.part)?.def === guard?.block);
    if ((feeds.length || fed.length) && !through) {
      const who = feeds[0]?.name ?? fed[0]!.ref;
      if (guard && guard.rail === rail.name)
        out.push({
          rule: "standard",
          key: `feed:${rail.name}`,
          text: `${who} powers the ${std.host} through its ${rail.name} pins with no protection. ${guard.why}`,
          fix: "Add the HAT power protection block between your supply and those pins.",
          at: feeds[0]?.at,
          parts: [...new Set([...feeds.flatMap((a) => a.parts), ...fed.map((p) => p.part)])],
        });
      else if (!rail.takes)
        out.push({
          rule: "standard",
          key: `backfeed:${rail.name}`,
          text: `${who} feeds the ${std.host}'s ${rail.name} pin, which is an output. Two supplies will fight, and one can be damaged.`,
          fix: "Take that wire off. Power the block from the pin; do not power the pin from the block.",
          at: feeds[0]?.at,
          parts: [...new Set([...feeds.flatMap((a) => a.parts), ...fed.map((p) => p.part)])],
        });
    }
  }

  // 5. The block that names the board to its host.
  const idBlock = std.blocks?.id;
  if (idBlock && !blocks.includes(idBlock.block))
    out.push({
      rule: "standard-advice",
      key: "id",
      text: idBlock.without,
      fix: "Add the HAT ID memory block and press Join it for me. Or waive this: the board still works as an add-on.",
      parts: [],
    });
  return out;
}
