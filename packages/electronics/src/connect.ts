/**
 * Hooking a circuit block up (#770): for one of its connection points, the pins and other blocks' points it fits,
 * best first, and the edit that joins them.
 */
import { addWires } from "./edit";
import { key, onSegment, q } from "./geom";
import type { BlockPoint, ElectronicsDesign, Id, P2, PinType, Speaks } from "./model";
import { netAt, netlist, placedPins, type Netlist } from "./nets";
import { isJoined, pointsJoined, voltRange, voltsOf } from "./points";
import { pinsByNumber, standardOf, type BoardStandard, type PinJob, type StandardPin } from "./standards";
import { modulePin, moduleOf } from "./standards/modules";

export type Target =
  | { kind: "pin"; part: Id; pin: string; ref: string; name: string; at: P2; text: string; note: string; score: number }
  | { kind: "point"; group: Id; label: Id; name: string; at: P2; text: string; note: string; score: number };

// The Raspberry Pi Pico family's I2C pins (RP2040 and RP2350 datasheets, GPIO function table): SDA on even pins of
// each pair, SCL on the odd one after it.
const PICO_SDA = new Set([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 26]);
const PICO_SCL = new Set([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 27]);
const gpio = (name: string): number | null => {
  const m = /^GP(?:IO)?(\d+)/i.exec(name);
  return m ? Number(m[1]) : null;
};
const isPico = (defName: string) => /pico|rp2040|rp2350/i.test(defName);
/**
 * The board a shield or HAT plugs into (#958): its connector on the sheet stands in for the microcontroller, and the
 * standard's table says what each of its pins can do.
 */
interface Host {
  part: Id;
  std: BoardStandard;
  pins: Map<string, StandardPin>;
}
function hostOf(d: ElectronicsDesign): Host | null {
  const std = standardOf(d.board);
  const part = d.board?.standard?.host;
  return std && part ? { part, std, pins: pinsByNumber(std) } : null;
}
/** A host pin free for general use that can do a job. */
const can = (pin: StandardPin | undefined, job: PinJob) => !!pin && !pin.avoid && !pin.only && pin.jobs.includes(job);
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Names alike but for case and spacing: A+ and A- stay apart. */
const alike = (s: string) => s.toUpperCase().replace(/[\s_]/g, "");
const DRIVES: PinType[] = ["output", "bidirectional", "tristate", "open_collector", "unspecified"];
/** What a point could join, best first, at most `limit`. Things inside its own block are left out. */
export function suggestTargets(d: ElectronicsDesign, sheetId: Id, groupId: Id, label: Id, limit = 8, nl: Netlist = netlist(d)): Target[] {
  const sheet = d.sheets.find((s) => s.id === sheetId);
  const g = sheet?.groups?.find((x) => x.id === groupId);
  const point = g?.block?.points.find((p) => p.label === label);
  if (!sheet || !g || !point) return [];
  const inside = new Set(sheet.symbols.filter((s) => g.members.includes(s.id)).map((s) => s.part));
  const want = norm(point.name);
  const volts = voltsOf(point.volts) ?? voltsOf(point.name);
  const out: Target[] = [];
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const host = hostOf(d);
  for (const pin of placedPins(d)) {
    if (pin.sheet !== sheetId || inside.has(pin.part) || pin.hidden) continue;
    const part = parts.get(pin.part)!;
    const def = d.defs[part.def];
    if (!def || def.symbol.power) continue;
    const name = pin.name && pin.name !== "~" ? pin.name : pin.pin;
    const n = gpio(name);
    const used = !!nl.of.get(`${pin.part}:${pin.pin}`);
    // On the host's connector the standard's table decides, not the pin's name or type.
    const onHost = host?.part === pin.part;
    const hp = onHost ? host.pins.get(pin.pin) : undefined;
    const rail = onHost ? host.std.rails.find((r) => r.pins.includes(pin.pin)) : undefined;
    let score = 0;
    const same = norm(name) === want || norm(name).includes(want) || (want.length > 2 && want.includes(norm(name)));
    switch (point.kind) {
      case "power-in":
        if (rail) score = 40 + (volts && rail.volts === volts ? 40 : 0) + (same ? 30 : 0);
        else if (pin.type === "power_out") score = 40 + (volts && voltsOf(name) === volts ? 40 : 0) + (same ? 30 : 0);
        else if (same) score = 30;
        break;
      case "power-out":
        if (pin.type === "power_in") score = 40 + (same ? 30 : 0) + (volts && voltsOf(name) === volts ? 30 : 0);
        break;
      case "i2c-sda":
      case "i2c-scl": {
        const sda = point.kind === "i2c-sda";
        if (onHost) {
          score = can(hp, sda ? "i2c-sda" : "i2c-scl") ? 80 : 0;
          break;
        }
        if (isPico(def.name) && n !== null) score = (sda ? PICO_SDA : PICO_SCL).has(n) ? 70 : 0;
        // A module with a pin table (#943): the pins its maker gives the bus.
        if (can(modulePin(moduleOf(def.name), name), sda ? "i2c-sda" : "i2c-scl")) score = 70;
        if (norm(name).includes(sda ? "SDA" : "SCL")) score = 80;
        break;
      }
      case "signal-in":
        if (onHost) score = can(hp, "digital") ? 40 + (same ? 30 : 0) : 0;
        else if (DRIVES.includes(pin.type) && (n !== null || pin.type !== "bidirectional" || modulePin(moduleOf(def.name), name))) score = 40 + (same ? 30 : 0);
        break;
      case "signal-out":
        if (onHost) score = can(hp, "digital") || can(hp, "analogue-in") ? 35 + (same ? 30 : 0) : 0;
        else if (pin.type === "input" || pin.type === "bidirectional") score = 35 + (same ? 30 : 0) + (want.includes("ADC") && /ADC/i.test(name) ? 40 : 0);
        break;
      case "load":
        if (pin.type === "passive" && /^(J|M|P)/.test(part.ref)) score = 40 + (same ? 20 : 0);
        break;
      case "plain":
        if (same) score = 40;
        break;
      case "ground":
        if (/GND/i.test(name)) score = 50;
        break;
    }
    if (!score) continue;
    if (used) score -= 25;
    out.push({
      kind: "pin",
      part: pin.part,
      pin: pin.pin,
      ref: part.ref,
      name,
      at: pin.at,
      text: `${part.ref} ${name}`,
      note: used ? `${def.name}, already on ${nl.of.get(`${pin.part}:${pin.pin}`)}` : def.name,
      score,
    });
  }
  // Other blocks' points that fit: an output to an input, I2C to I2C of the same line.
  const fits: Record<BlockPoint["kind"], BlockPoint["kind"][]> = {
    "power-in": ["power-out", "plain"],
    "power-out": ["power-in", "plain"],
    ground: [],
    "i2c-sda": ["i2c-sda"],
    "i2c-scl": ["i2c-scl"],
    "signal-in": ["signal-out", "plain"],
    "signal-out": ["signal-in", "plain"],
    // A driver's motor wires go to a connector's (#982).
    load: ["load", "plain"],
    plain: ["plain", "power-in", "power-out", "signal-in", "signal-out"],
  };
  for (const other of sheet.groups ?? []) {
    if (other.id === g.id || !other.block) continue;
    for (const p of other.block.points) {
      if (!fits[point.kind].includes(p.kind)) continue;
      const l = sheet.labels.find((x) => x.id === p.label);
      if (!l) continue;
      const pv = voltsOf(p.volts) ?? voltsOf(p.name);
      const score = 60 + (norm(p.name) === want ? 25 : 0) + (volts && pv === volts ? 20 : 0) - (isJoined(sheet, [l.x, l.y]) ? 10 : 0);
      out.push({ kind: "point", group: other.id, label: p.label, name: p.name, at: [l.x, l.y], text: `${other.name}: ${p.name}`, note: p.volts ?? "", score });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text, undefined, { numeric: true })).slice(0, limit);
}

/**
 * A wire from a point to a target. It runs across, up or down, then across again, at a column chosen so it touches
 * nothing on the way: no other pin, wire or label joins it by accident.
 */
export function joinPoint(d: ElectronicsDesign, sheetId: Id, from: P2, to: P2): ElectronicsDesign {
  const sheet = d.sheets.find((s) => s.id === sheetId);
  if (!sheet) return d;
  const a: P2 = [q(from[0]), q(from[1])];
  const b: P2 = [q(to[0]), q(to[1])];
  const nodes: P2[] = [
    ...placedPins(d)
      .filter((p) => p.sheet === sheetId)
      .map((p) => p.at),
    ...sheet.wires.flatMap((w) => [w.a, w.b]),
    ...sheet.labels.map((l): P2 => [l.x, l.y]),
    ...sheet.junctions.map((j): P2 => [j.x, j.y]),
  ];
  const ends = new Set([key(a[0], a[1]), key(b[0], b[1])]);
  // No pin, wire end or label but the two ends on any piece, and no bend on an existing wire.
  const segment = (p: P2, r: P2) => !nodes.some((n) => !ends.has(key(n[0], n[1])) && onSegment(n, p, r));
  const clear = (pts: P2[]): boolean =>
    pts.every((p, i) => i === 0 || segment(pts[i - 1]!, p)) && pts.slice(1, -1).every((c) => !sheet.wires.some((w) => onSegment(c, w.a, w.b)));
  // The wire may join the two ends' nets and nothing else: a path that picks up a third net is a short (#946).
  const before = netlist(d);
  const pinsOn = (nl: Netlist, at: P2) => nl.nets.find((n) => n.name === netAt(nl, sheetId, at))?.pins.length ?? 0;
  const same = netAt(before, sheetId, a) !== undefined && netAt(before, sheetId, a) === netAt(before, sheetId, b);
  // An end with nothing on it yet still brings its own pin, where it is one.
  const pinsAt = (at: P2) => placedPins(d).filter((p) => p.sheet === sheetId && key(q(p.at[0]), q(p.at[1])) === key(at[0], at[1])).length;
  const brings = (at: P2) => pinsOn(before, at) || pinsAt(at);
  const most = same ? pinsOn(before, a) : brings(a) + brings(b);
  const wired = (path: P2[], looked = true): ElectronicsDesign | null => {
    if (looked && !clear(path)) return null;
    const next = addWires(d, sheetId, path);
    const after = netlist(next);
    // Its own net gains no stranger's pins, and no two other nets become one where the wire crosses them.
    return pinsOn(after, a) <= most && after.nets.length >= before.nets.length - (same ? 0 : 1) ? next : null;
  };
  const straight = a[1] === b[1] ? wired([a, b]) : null;
  if (straight) return straight;
  const G = 2.54;
  const mid = Math.round((a[0] + b[0]) / 2 / G) * G;
  for (let step = 0; step < 60; step += 1) {
    const mx = q(mid + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * G);
    const pts: P2[] = [a, [mx, a[1]], [mx, b[1]], b];
    const path = pts.filter((p, i) => i === 0 || key(p[0], p[1]) !== key(pts[i - 1]![0], pts[i - 1]![1]));
    const next = wired(path);
    if (next) return next;
  }
  // The plain path, even where it runs close to something, as long as the nets say it joins nothing else.
  const plain = wired([a, [q(mid), a[1]], [q(mid), b[1]], b], false);
  if (plain) return plain;
  // No way straight across: something is in between, such as the other side of the part the pin is on. Go round it,
  // leaving each end on either side and crossing above or below everything on the sheet.
  const ys = nodes.map((n) => n[1]);
  const [low, high] = [Math.min(...ys, a[1], b[1]), Math.max(...ys, a[1], b[1])];
  for (let out = 2; out <= 12; out += 1)
    for (const my of [q(Math.round((high + out * G) / G) * G), q(Math.round((low - out * G) / G) * G)])
      for (let k = 0; k <= 8; k += 1)
        for (const sa of [1, -1])
          for (const sb of [1, -1]) {
            const ax = q(a[0] + sa * k * G);
            const bx = q(b[0] + sb * k * G);
            // k = 0 leaves an end straight up or down, as a pin on the top or bottom of a part needs.
            const pts: P2[] = [a, [ax, a[1]], [ax, my], [bx, my], [bx, b[1]], b];
            const next = wired(pts.filter((p, i) => i === 0 || key(p[0], p[1]) !== key(pts[i - 1]![0], pts[i - 1]![1])));
            if (next) return next;
          }
  // Better no wire than one that shorts two nets: the caller says it found no way.
  return d;
}

const defName = (d: ElectronicsDesign, part: Id) => d.defs[d.parts.find((p) => p.id === part)?.def ?? ""]?.name;

/**
 * Joins a block's open I2C points at once: SDA and SCL to the best pair, the same bus for both (a Pico's SDA on
 * GPIO 4 goes with SCL on GPIO 5).
 */
export function joinI2c(d: ElectronicsDesign, sheetId: Id, groupId: Id): { design: ElectronicsDesign; joined: string[] } {
  const sheet = d.sheets.find((s) => s.id === sheetId);
  const g = sheet?.groups?.find((x) => x.id === groupId);
  if (!sheet || !g) return { design: d, joined: [] };
  const open = pointsJoined(sheet, g).filter((p) => !p.joined && (p.point.kind === "i2c-sda" || p.point.kind === "i2c-scl"));
  // A block with two sides (a level shifter) joins the host on the side that works at the host's voltage.
  const host = hostOf(d);
  if (host) {
    const off = (p: (typeof open)[number]) => (voltsOf(p.point.name) === host.std.logic.volts ? 0 : 1);
    open.sort((a, b) => off(a) - off(b));
  }
  const sda = open.find((p) => p.point.kind === "i2c-sda");
  const scl = open.find((p) => p.point.kind === "i2c-scl");
  let next = d;
  const joined: string[] = [];
  const nl = netlist(d);
  const tSda = sda && suggestTargets(d, sheetId, groupId, sda.point.label, 8, nl)[0];
  let tScl = scl && suggestTargets(d, sheetId, groupId, scl.point.label, 30, nl);
  // SCL on the same bus as the SDA chosen: the pin after it on a Pico, or the same block's SCL.
  if (tSda && tScl) {
    const pair = tScl.find((t) =>
      tSda.kind === "pin" && t.kind === "pin"
        ? t.part === tSda.part && (t.part === host?.part || gpio(t.name) === (gpio(tSda.name) ?? -9) + 1 || !!moduleOf(defName(d, t.part)))
        : tSda.kind === "point" && t.kind === "point" && t.group === tSda.group,
    );
    if (pair) tScl = [pair];
  }
  if (sda && tSda) {
    const was = next;
    next = joinPoint(next, sheetId, sda.at, tSda.at);
    if (next !== was) joined.push(`${sda.point.name} to ${tSda.text}`);
  }
  if (scl && tScl?.[0]) {
    const was = next;
    next = joinPoint(next, sheetId, scl.at, tScl[0].at);
    if (next !== was) joined.push(`${scl.point.name} to ${tScl[0].text}`);
  }
  return { design: next, joined };
}

/** A microcontroller module's logic level, by its name: the Pico family's pins take 3.3 V and no more. */
const logicVolts = (defName: string): number | null => (isPico(defName) ? 3.3 : null);
// The Pico family's analogue inputs (RP2040 and RP2350A datasheets: ADC0 to ADC2 on GPIO 26 to 28).
const PICO_ADC = new Set([26, 27, 28]);
// The Pico family's UART pins (same tables): UART0 and UART1 transmit on these, and receive on the pin after each.
const PICO_UART_TX = new Set([0, 4, 8, 12, 16]);
const PICO_UART_RX = new Set([1, 5, 9, 13, 17]);

// The Pico family's SPI pins (same tables), by bus: the clock, the microcontroller's data out (TX) and data in (RX).
// GP20 to GP22 and GP26 to GP28 can do SPI too; they are left for plain and analogue jobs.
const PICO_SPI = [
  { sck: new Set([2, 6, 18]), out: new Set([3, 7, 19]), in: new Set([0, 4, 16]) },
  { sck: new Set([10, 14]), out: new Set([11, 15]), in: new Set([8, 12]) },
];

/**
 * What a signal point speaks (#1082): what its block says, or, for a point placed before blocks said, what its name
 * and note give away. A point named TX is the microcontroller's TX, so the piece listens on it.
 */
export function speaksOf(point: Pick<BlockPoint, "name" | "note" | "speaks">): Speaks | undefined {
  if (point.speaks) return point.speaks;
  const words = `${point.name} ${point.note ?? ""}`;
  if (/^TX\b/i.test(point.name)) return "uart-rx";
  if (/^RX\b/i.test(point.name)) return "uart-tx";
  if (/ADC|analog/i.test(words)) return "analog-out";
  // A servo signal is made by a timer library on any pin, so it does not need one of the host's few PWM pins.
  return /PWM/i.test(words) && !/servo/i.test(words) ? "pwm-in" : undefined;
}

/**
 * A board that prints SPI's roles on its pins ("D11/COPI", "D12/CIPO", "D13/SCK") gives each line its own pin: a
 * piece's data in is the controller's data out, and the pin printed CS carries no clock or data. A pin with no role in
 * its name can take any line.
 */
function spiRoleFits(pinName: string, speaks: Speaks | undefined): boolean {
  const role = /(?:^|\/)(SCK|COPI|CIPO|MOSI|MISO|CS|SS)\b/i.exec(pinName)?.[1]?.toUpperCase();
  if (!role) return true;
  if (speaks === "spi-sck") return role === "SCK";
  if (speaks === "spi-sdi") return role === "COPI" || role === "MOSI";
  return speaks === "spi-sdo" && (role === "CIPO" || role === "MISO");
}

/** What a signal point asks of the microcontroller pin it joins: a job from a standard's pin table. Serial crosses. */
export function signalJob(point: Pick<BlockPoint, "name" | "note" | "speaks">): PinJob {
  const s = speaksOf(point);
  if (s === "uart-rx") return "uart-tx";
  if (s === "uart-tx") return "uart-rx";
  if (s === "analog-out") return "analogue-in";
  if (s === "pwm-in") return "pwm";
  return s === "spi-sck" || s === "spi-sdi" || s === "spi-sdo" ? "spi" : "digital";
}

const NO_WAY = "I found no clear way for a wire. Move the block closer to what it joins and try again.";

/**
 * Join it for me (#943): joins every open point of a block that has one clear place to go. I2C goes to a bus as a
 * pair; power in goes to a supply of a voltage the point allows; a signal goes to a free microcontroller pin that can
 * do the job. Nothing is joined on a guess: a point with no safe place is left, with the reason. A 5 V output is never
 * joined to a pin that takes 3.3 V.
 */
export function joinAll(
  d: ElectronicsDesign,
  sheetId: Id,
  groupId: Id,
): { design: ElectronicsDesign; joined: string[]; left: { name: string; why: string }[] } {
  const host = hostOf(d);
  // A module whose pin table gives its voltage (#943) is held to it as a host is.
  const brain = host ? undefined : d.parts.map((p) => moduleOf(d.defs[p.def]?.name)).find((m) => m);
  const logic = host?.std.logic.volts ?? brain?.volts ?? null;
  const left: { name: string; why: string }[] = [];
  const done = new Set<Id>();
  // A 3.3 V part's I2C lines must not go straight to a 5 V host, nor a 5 V part's to a 3.3 V one.
  const start = d.sheets.find((s) => s.id === sheetId)?.groups?.find((x) => x.id === groupId)?.block?.points ?? [];
  const feeds = start.flatMap((p) => (p.kind === "power-in" && voltRange(p.volts) ? [voltRange(p.volts)!] : []));
  const clash = logic !== null && feeds.length > 0 && !feeds.some((r) => logic >= r[0] - 0.3 && logic <= r[1] + 0.3);
  if (clash)
    for (const p of start)
      if (p.kind === "i2c-sda" || p.kind === "i2c-scl") {
        done.add(p.label);
        left.push({
          name: p.name,
          why: `The ${host?.std.host ?? brain!.name}'s I2C pins work at ${logic} V and this block runs on ${start.find((x) => x.kind === "power-in")?.volts}. Put the I2C level shifter block between them.`,
        });
      }
  const first = clash ? { design: d, joined: [] as string[] } : joinI2c(d, sheetId, groupId);
  let next = first.design;
  const joined = [...first.joined];
  const servos = d.sheets.some((s) => s.groups?.some((g) => /servo/i.test(g.block?.def ?? "")));
  // Which of a Pico's two SPI buses this block's lines are on, once the first one has a pin.
  let spiBus: number | null = null;
  const points = () => {
    const sheet = next.sheets.find((s) => s.id === sheetId);
    const g = sheet?.groups?.find((x) => x.id === groupId);
    return sheet && g ? pointsJoined(sheet, g).filter((p) => !p.joined) : [];
  };
  for (;;) {
    const open = points().find((p) => !done.has(p.point.label));
    if (!open) break;
    done.add(open.point.label);
    const { point } = open;
    const leave = (why: string) => left.push({ name: point.name, why });
    if (point.kind === "i2c-sda" || point.kind === "i2c-scl") {
      leave("There is no I2C bus to join it to yet. Place a microcontroller first.");
      continue;
    }
    // A point another block names the same way, and only one (a driver's A+ and a terminal's A+, a socket's D+ and a
    // microcontroller's D+), is where it goes (#982). With two of them it is yours to choose.
    const partner = () => {
      const nl = netlist(next);
      const sheet = next.sheets.find((s) => s.id === sheetId)!;
      const same = suggestTargets(next, sheetId, groupId, point.label, 40, nl).filter(
        (t) => t.kind === "point" && alike(t.name) === alike(point.name) && !isJoined(sheet, t.at),
      );
      if (same.length !== 1) return false;
      const was = next;
      next = joinPoint(next, sheetId, open.at, same[0]!.at);
      if (next === was) return false;
      joined.push(`${point.name} to ${same[0]!.text}`);
      return true;
    };
    if (point.kind === "load") {
      if (!partner()) leave("It goes to the thing the block drives, such as a motor's connector, so that one is yours to choose.");
      continue;
    }
    if (point.kind === "power-out" || point.kind === "ground") {
      if (point.kind === "power-out") leave("It is a supply: join what it powers to it.");
      continue;
    }
    const nl = netlist(next);
    const targets = suggestTargets(next, sheetId, groupId, point.label, 40, nl);
    const hostPin = (t: Target) => (t.kind === "pin" && t.part === host?.part ? host.pins.get(t.pin) : undefined);
    if (point.kind === "plain") {
      if (partner()) continue;
      // A pin the standard keeps for one job, such as a HAT's ID pins, takes the point named for it. Elsewhere, the one
      // microcontroller pin the point is named for, or its note names ("To the RP2350's GPIO0"), as PSRAM's are (#981).
      const named = (t: Target) =>
        t.kind === "pin" && (norm(t.name) === norm(point.name) || new RegExp(`\\b${t.name.replace(/[^\w]/g, "")}\\b`).test(point.note ?? ""));
      const byName = targets.filter((t) => t.kind === "pin" && /^~?\{?(QSPI|GPIO|GP|USB)/i.test(t.name) && named(t));
      const own =
        targets.find((t) => hostPin(t)?.only && !nl.of.get(`${(t as { part: Id }).part}:${(t as { pin: string }).pin}`)) ??
        (byName.length === 1 ? byName[0] : undefined);
      const was = next;
      if (own) next = joinPoint(next, sheetId, open.at, own.at);
      if (!own) leave("I could not tell what it is for.");
      else if (next === was) leave(NO_WAY);
      else joined.push(`${point.name} to ${own.text}`);
      continue;
    }
    const defOf = (t: Target) => (t.kind === "pin" ? next.defs[next.parts.find((p) => p.id === t.part)?.def ?? ""] : undefined);
    if (point.kind === "power-in") {
      const range = voltRange(point.volts) ?? voltRange(point.name);
      if (!range) {
        leave("I could not tell what voltage it needs.");
        continue;
      }
      // A point that takes a range (a battery, a motor supply) has more than one right answer, so it is yours.
      if (range[0] !== range[1]) {
        leave(`It takes ${point.volts}, so choose which supply powers it.`);
        continue;
      }
      const fits = targets.find((t) => {
        const v = voltsOf(t.kind === "point" ? t.note || t.name : t.name);
        return v !== null && v >= range[0] - 1e-6 && v <= range[1] + 1e-6;
      });
      if (!fits) {
        leave(`Nothing on the sheet supplies ${point.volts ?? "the voltage it needs"} yet.`);
        continue;
      }
      // A host's small supply pin cannot run a hungry block.
      const rail = fits.kind === "pin" && fits.part === host?.part ? host.std.rails.find((r) => r.pins.includes(fits.pin)) : undefined;
      if (rail?.maxMa && point.amps && point.amps * 1000 > rail.maxMa) {
        leave(
          `The ${host!.std.host}'s ${rail.name} pin gives ${rail.maxMa} mA and this block can draw ${Math.round(point.amps * 1000)} mA. Add a regulator block for it.`,
        );
        continue;
      }
      const was = next;
      next = joinPoint(next, sheetId, open.at, fits.at);
      if (next === was) leave(NO_WAY);
      else joined.push(`${point.name} to ${fits.text}`);
      continue;
    }
    // A signal: a free pin of a microcontroller that can do the job.
    const out = point.kind === "signal-out";
    const high = voltsOf(point.volts);
    const words = `${point.name} ${point.note ?? ""}`;
    if (/USB/i.test(words)) {
      if (partner()) continue;
      leave("USB data goes to a microcontroller's own USB pins: place a microcontroller block (a Pico module has its own socket).");
      continue;
    }
    // Only a signal the block needs, or one its note says is the microcontroller's, has one clear place to go.
    if (!point.required && !point.speaks && !/microcontroller|GPIO|PWM|ADC/i.test(words)) {
      leave("It is optional, so I left it. Use Connect to… if you want it.");
      continue;
    }
    const speaks = speaksOf(point);
    const job = signalJob(point);
    const analogue = job === "analogue-in";
    const uart = job === "uart-tx" ? PICO_UART_TX : job === "uart-rx" ? PICO_UART_RX : null;
    const pwm = job === "pwm";
    const spi = job === "spi";
    if (spi) {
      // SPI is one bus: a piece's clock and data join the lines another piece already put on the microcontroller.
      const sheet = next.sheets.find((s) => s.id === sheetId)!;
      const mate = (sheet.groups ?? [])
        .filter((g) => g.id !== groupId && g.block)
        .flatMap((g) => pointsJoined(sheet, g).map((p) => ({ ...p, text: `${g.name}: ${p.point.name}` })))
        .find((p) => p.joined && p.point.speaks === speaks);
      if (mate) {
        const was = next;
        next = joinPoint(next, sheetId, open.at, mate.at);
        if (next === was) leave(NO_WAY);
        else joined.push(`${point.name} to ${mate.text}`);
        continue;
      }
    }
    // The Pico pins that can do an SPI line, on the bus this block's other lines took.
    const spiPins = (n: number) =>
      PICO_SPI.some((bus, i) => (spiBus === null || spiBus === i) && bus[speaks === "spi-sck" ? "sck" : speaks === "spi-sdi" ? "out" : "in"].has(n));
    let tooHigh = false;
    // The voltage the pins take where a signal is too high for them, and the module whose pin table was read.
    let takes = logic ?? 3.3;
    let named: string | undefined;
    const free = targets.filter((t) => {
      if (t.kind !== "pin" || nl.of.get(`${t.part}:${t.pin}`)) return false;
      const hp = hostPin(t);
      if (host && t.part === host.part) {
        if (out && high !== null && high > host.std.logic.volts + 0.3) {
          tooHigh = true;
          return false;
        }
        // A servo library takes PWM away from some pins: leave those for plain on and off.
        return can(hp, job) && !(pwm && servos && hp?.loses?.when === "servos");
      }
      const def = defOf(t);
      const n = gpio(t.name);
      const mod = moduleOf(def?.name);
      if (mod) {
        if (out && high !== null && high > mod.volts + 0.3) {
          tooHigh = true;
          takes = mod.volts;
          return false;
        }
        const mp = modulePin(mod, t.name);
        named = mod.name;
        if (spi && !spiRoleFits(t.name, speaks)) return false;
        return can(mp, job) && !(pwm && servos && mp?.loses?.when === "servos");
      }
      if (!def || n === null) return false;
      const logic = logicVolts(def.name);
      if (out && high !== null && logic !== null && high > logic + 0.3) {
        tooHigh = true;
        return false;
      }
      if (uart) return isPico(def.name) && uart.has(n);
      if (spi) return isPico(def.name) && spiPins(n);
      return !analogue || (isPico(def.name) && PICO_ADC.has(n));
    });
    // On a host, a plain signal takes the pin with the fewest other jobs, so PWM, analogue and bus pins stay free.
    const jobs = (t: Target) => (hostPin(t) ?? modulePin(moduleOf(defOf(t)?.name), t.kind === "pin" ? t.name : ""))?.jobs.length ?? 0;
    const pin = host || named ? [...free].sort((a, b) => jobs(a) - jobs(b))[0] : free[0];
    if (!pin) {
      const has = host && [...host.pins.values()].some((x) => x.jobs.includes(job));
      const kept = host && [...host.pins.values()].find((x) => x.jobs.includes(job) && x.avoid);
      leave(
        tooHigh
          ? `It puts out ${point.volts}, and the ${host ? `${host.std.host}'s` : "microcontroller's"} pins take ${takes} V. Put a level shifter between them.`
          : host && !has
            ? `A ${host.std.host} has no ${analogue ? "analogue" : pwm ? "PWM" : spi ? "SPI" : "serial"} pins of its own. Add a chip that does that job.`
            : host && kept && ![...host.pins.values()].some((x) => can(x, job))
              ? `The ${host.std.host}'s pins for this are best left alone. ${kept.avoid}`
              : host
                ? `No ${analogue ? "analogue " : pwm ? "PWM " : uart ? "serial " : spi ? "SPI " : ""}pin is free on the ${host.std.host}.`
                : named
                  ? `No ${analogue ? "analogue " : pwm ? "PWM " : uart ? "serial " : spi ? "SPI " : ""}pin is free on the ${named}.`
                  : analogue
                    ? "No analogue pin is free. On a Pico those are GP26, GP27 and GP28."
                    : "No microcontroller pin is free for it. Place a microcontroller first.",
      );
      continue;
    }
    const was = next;
    next = joinPoint(next, sheetId, open.at, pin.at);
    if (next === was) leave(NO_WAY);
    else {
      joined.push(`${point.name} to ${pin.text}`);
      const n = spi ? gpio(pin.name) : null;
      if (n !== null && spiBus === null) spiBus = PICO_SPI.findIndex((bus) => bus.sck.has(n) || bus.out.has(n) || bus.in.has(n));
    }
  }
  return { design: next, joined, left };
}

export { isJoined, netAt, pointsJoined };
