import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { netlist, type ElectronicsDesign, type LibraryPack } from "@bettercad/electronics";
import { placedBox } from "@bettercad/electronics/groups";
import { check } from "@bettercad/electronics/erc";
import { build, newDoc, type ModelDoc } from "@bettercad/kernel/document";
import { boardStep } from "@bettercad/kernel/board";
import { layOut } from "@bettercad/electronics/pcb/layout";
import { checkBoard } from "@bettercad/electronics/drc";
import { ELECTRONICS_PROMPT, ELECTRONICS_TOOLS, describeCircuit, layOutTool, runElectronicsTool, secondOpinionTool, type LaidOut } from "./electronicsTools";
import { needState } from "@bettercad/electronics/purpose";

const pack = JSON.parse(readFileSync(join(__dirname, "../../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;

const run = (doc: ModelDoc, name: string, input: unknown = {}) => {
  const out = runElectronicsTool(doc, name, input, pack);
  expect(out.error, out.result).toBeFalsy();
  return out;
};

describe("Ask AI's electronics tools (#946)", () => {
  it("describes every tool with an object schema", () => {
    for (const t of ELECTRONICS_TOOLS) {
      expect(t.input_schema.type).toBe("object");
      expect(t.description.length).toBeGreaterThan(10);
    }
    expect(ELECTRONICS_TOOLS.map((t) => t.name)).toEqual([
      "plan",
      "list_blocks",
      "get_circuit",
      "list_standards",
      "start_board",
      "place_module",
      "place_block",
      "join_block",
      "join",
      "find_parts",
      "place_part",
      "wire",
      "mark_unused_pins",
      "push_to_board",
      "lay_out_board",
      "check_mistakes",
      "check_board",
      "check_circuit",
      "explain_parts",
      "tick_off",
      "second_opinion",
    ]);
  });

  it("lists the blocks with their points, and an empty schematic", () => {
    const out = run(newDoc(), "list_blocks");
    expect(out.result).toMatch(/^reg-3v3-linear: /m);
    expect(out.result).toMatch(/drv8833: .*VM \(power-in, 2\.7 to 10\.8 V, needed: Motor supply\)/);
    expect(describeCircuit(newDoc())).toBe("The schematic is empty.");
  });

  it("builds a two-motor robot from a Pico and blocks, with no errors in the rules check", () => {
    let doc = newDoc();
    const step = (name: string, input: unknown = {}) => {
      const out = run(doc, name, input);
      doc = out.doc;
      return out;
    };
    expect(step("place_module", { module: "pico" }).result).toMatch(/^Placed A1 \(Raspberry Pi Pico\)/);
    expect(step("place_block", { block: "usb-c-power" }).result).toMatch(/^Placed .* as USB1\. Points: USB1\.5V/);
    step("place_block", { block: "reg-3v3-linear" });
    expect(step("place_block", { block: "drv8833" }).result).toContain("MD1.VM (power-in, 2.7 to 10.8 V, needed: Motor supply)");
    // Join it for me does what has one clear place to go, and says what it left.
    const reg = step("join_block", { block: "REG1" });
    expect(reg.result).toMatch(/Left for you: .*VIN/);
    step("join", { from: "REG1.VIN", to: "USB1.5V" });
    const motors = step("join_block", { block: "MD1" });
    expect(motors.result).toMatch(/AIN1 to A1 GPIO\d+/);
    step("join", { from: "MD1.VM", to: "usb1.5v" });
    // The Pico has no supply yet, and marking its pins open now would hide that.
    expect(runElectronicsTool(doc, "mark_unused_pins", { part: "A1" }, pack).result).toMatch(
      /^A1 has no power yet\. Join a supply to one of its supply pins first \(VSYS, VBUS, 3V3\)/,
    );
    step("join", { from: "USB1.5V", to: "A1.VSYS" });
    const circuit = step("get_circuit").result;
    expect(circuit).toMatch(/^Part A1 \(Raspberry Pi Pico\)\. Free pins: /m);
    expect(circuit).toMatch(/Block MD1 \(Two DC motors \(DRV8833\)\): .*VM joined to MD1\.VM; GND joined to GND\./);
    expect(circuit).toMatch(/Block USB1 .*5V joined to MD1\.VM/);
    expect(step("mark_unused_pins", { part: "A1" }).result).toMatch(/^Marked \d+ unused pins of A1 Not connected\.$/);
    // The Pico's grounds joined the blocks' ground by name.
    expect(circuit).not.toMatch(/Free pins: .*\bGND\b/);
    const found = check(doc.electronics!).filter((r) => r.level === "error");
    // What is left is what the person has to choose, such as the motor wires.
    expect(found.map((r) => `${r.rule}: ${r.text}`).filter((r) => !r.startsWith("block-point-open"))).toEqual([]);
    expect(step("check_circuit").note).toBe("Ran the rules check: no problems found. Laid the schematic out tidily.");
    // The check lays the sheet out as a person would (#1000): the blocks the Pico drives hang off a bus.
    expect(doc.electronics!.sheets[0]!.buses?.length).toBeGreaterThan(0);
    expect(check(doc.electronics!).filter((r) => r.level === "error").length).toBe(found.length);
    // Every call changed only the circuit: no timeline step was made.
    expect(doc.features).toEqual([]);
  });

  it("finds a single part, places it and wires it to ground, a supply and a microcontroller pin (#985)", () => {
    let doc = newDoc();
    const step = (name: string, input: unknown = {}) => {
      const out = run(doc, name, input);
      doc = out.doc;
      return out;
    };
    step("place_block", { block: "rp2350a-core" });
    step("place_block", { block: "reg-3v3-linear" });
    step("join", { from: "REG1.3V3", to: "MCU1.3V3" });
    // The microcontroller inside its block shows its free pins, so the AI can pick one.
    expect(step("get_circuit").result).toMatch(/^Part U1 \(RP2350A\), the microcontroller in block MCU1\. Free pins: GPIO0, GPIO1, /m);
    const found = step("find_parts", { query: "led" }).result;
    expect(found).toMatch(/^led: .*Pins: K, A\.$/m);
    const placed = step("place_part", { part: "led", value: "Red" }).result;
    expect(placed).toMatch(/^Placed D\d+ \(.*, Red\)\. Pins: D\d+\.K, D\d+\.A\.$/);
    const led = /^Placed (D\d+)/.exec(placed)![1]!;
    const r = /^Placed (R\d+)/.exec(step("place_part", { part: "resistor", value: "330" }).result)![1]!;
    expect(step("wire", { from: `${led}.K`, to: "GND" }).result).toBe(`Joined ${led}.K to GND.`);
    step("wire", { from: `${led}.A`, to: `${r}.1` });
    expect(step("wire", { from: `${r}.2`, to: "U1.GPIO5" }).result).toBe(`Joined ${r}.2 to U1.GPIO5.`);
    const circuit = describeCircuit(doc);
    expect(circuit).toMatch(new RegExp(`Part ${led} .*Free pins: none\\.`));
    expect(circuit).not.toMatch(/Free pins: [^\n]*\bGPIO5\b/);
    // A supply by name goes to the block that gives it.
    step("place_block", { block: "button" });
    expect(step("wire", { from: "BTN1.3V3", to: "3.3V" }).result).toBe("Joined BTN1.3V3 to REG1.3V3.");
  });

  it("never wires one supply to another, and asks which when two give the same", () => {
    let doc = newDoc();
    for (const [name, input] of [
      ["place_block", { block: "reg-3v3-linear" }],
      ["place_block", { block: "usb-c-power" }],
      ["place_block", { block: "boost-5v" }],
    ] as const)
      doc = runElectronicsTool(doc, name, input, pack).doc;
    const short = runElectronicsTool(doc, "wire", { from: "REG1.3V3", to: "USB1.5V" }, pack);
    expect(short).toMatchObject({ error: true, doc });
    expect(short.result).toMatch(/a short\. Nothing was drawn\.$/);
    const which = runElectronicsTool(doc, "wire", { from: "REG1.VIN", to: "5V" }, pack);
    expect(which.result).toBe("More than one supply gives 5V: USB1.5V, BOOST1.5V. Name the one you mean.");
    expect(runElectronicsTool(doc, "wire", { from: "REG1.VIN", to: "12V" }, pack).result).toMatch(/^Nothing gives 12V yet/);
    expect(runElectronicsTool(doc, "place_part", { part: "nope" }, pack).result).toBe("There is no part nope. Call find_parts for the ids.");
  });

  it("answers a bad call with words the AI can act on, and changes nothing", () => {
    const doc = run(newDoc(), "place_block", { block: "qwiic" }).doc;
    for (const [name, input, said] of [
      ["place_block", { block: "nope" }, /There is no block nope\. Call list_blocks/],
      ["join", { from: "QW1.NOPE", to: "QW1.SDA" }, /QW1 has no point NOPE\. Its points are /],
      ["join", { from: "ZZ9.SDA", to: "QW1.SDA" }, /There is no block with the tag ZZ9/],
      ["join", { from: "QW1.SDA", to: "A1.GPIO0" }, /There is no block or part called A1/],
      ["join_block", { block: "MD7" }, /There is no block with the tag MD7/],
      ["place_module", { module: "esp32" }, /There is no module esp32/],
    ] as const) {
      const out = runElectronicsTool(doc, name, input, pack);
      expect(out.error).toBe(true);
      expect(out.result).toMatch(said);
      expect(out.doc).toBe(doc);
    }
    expect(runElectronicsTool(newDoc(), "place_block", { block: "qwiic" }, null).result).toMatch(/parts library did not load/);
  });
});

/** Lay it out as the router's worker does, in the test's own thread. */
const lay = async (d: Parameters<typeof layOut>[0]): Promise<LaidOut> => {
  const r = layOut(d);
  const { tracks, vias, pours } = r.design.board!;
  return {
    copper: { tracks, vias, pours },
    routed: r.routed,
    total: r.total,
    lost: [...new Set(r.failed.map((f) => f.net))],
    poured: r.poured,
    stitched: r.stitched,
    ...(r.ground ? { ground: r.ground } : {}),
  };
};

describe("Ask AI builds a board to a standard, all the way to a laid-out board (#961, #962)", () => {
  it("lists the standards with what each host's pins can do", () => {
    const out = run(newDoc(), "list_standards");
    expect(out.result).toMatch(/^arduino-uno-shield: Arduino Uno shield\. .*PWM: D3, D5, D6, D9, D10, D11\./m);
    expect(out.result).toMatch(/^raspberry-pi-hat: .*Options: slots .*Analogue in: none, so say a chip is needed for it\..*Place the hat-id-memory block/m);
    expect(out.result).toMatch(/Serial out: only D1, best left alone\. .*Leave alone: .*D0 \(Used by USB when you upload a sketch\.\)/);
  });

  it("takes a two-motor Uno shield from nothing to a routed board that fits the standard", { timeout: 60_000 }, async () => {
    let doc = newDoc();
    const step = (name: string, input: unknown = {}) => {
      const out = run(doc, name, input);
      doc = out.doc;
      return out;
    };
    expect(step("start_board", { standard: "arduino-uno-shield" }).result).toMatch(
      /^The board is an Arduino Uno shield now\. A1 is the Arduino Uno's connector/,
    );
    // The Uno is the microcontroller: a module as well is refused.
    expect(runElectronicsTool(doc, "place_module", { module: "pico" }, pack).result).toMatch(
      /^This board plugs into an Arduino Uno, which is its microcontroller/,
    );
    step("place_block", { block: "drv8833" });
    const joined = step("join_block", { block: "MD1" }).result;
    expect(joined).toMatch(/AIN1 to A1 D(3|5|6|9|10|11)\b/);
    step("join", { from: "MD1.VM", to: "A1.VIN" });
    expect(describeCircuit(doc)).toMatch(/^The board is an Arduino Uno shield\. A1 is the Arduino Uno's connector/);
    step("mark_unused_pins", { part: "A1" });
    expect(
      check(doc.electronics!)
        .filter((r) => r.level === "error")
        .map((r) => r.text),
    ).toEqual([]);
    expect(step("push_to_board").result).toMatch(/^Pushed \d+ parts to a 68\.6 × 53\.3 mm board\.$/);
    // The board stands in the 3D model, with its parts on it, as the workspace's own Push to PCB leaves it.
    expect(boardStep(doc)).toBeTruthy();
    const parts = build(doc).parts.filter((p) => p.link === boardStep(doc)!.id);
    expect(parts.length).toBeGreaterThan(5);
    const laid = await layOutTool(doc, lay);
    expect(laid.error, laid.result).toBeFalsy();
    doc = laid.doc;
    expect(boardStep(doc)).toBeTruthy();
    expect(laid.result).toMatch(/^Poured GND on both sides\. Routed (\d+) of \1 connections\./);
    const found = checkBoard(doc.electronics!).filter((r) => r.waived === undefined);
    expect(found.filter((r) => r.rule === "standard" || r.rule === "unrouted").map((r) => r.text)).toEqual([]);
    expect(found.filter((r) => r.level === "error").map((r) => r.text)).toEqual([]);
    expect(step("check_board").result).not.toMatch(/^error/m);
    // The common mistakes (#1095): one line each, a rule's finding or what is left for the AI to judge.
    const list = step("check_mistakes");
    expect(list.result.split("\n").length).toBeGreaterThanOrEqual(16);
    expect(list.result).toMatch(/^Missing I2C pull-ups: (fine\.|FOUND\.)/m);
    expect(list.result).toMatch(/^Motor current sharing a thin ground with the logic: the rules found nothing, and the rest is for you to judge\./m);
    expect(list.note).toMatch(/^Went through 16 common mistakes: \d+ found, \d+ to judge/);
    expect(ELECTRONICS_PROMPT).toMatch(/Then check_mistakes/);
  });

  it("will not push a schematic with errors, or lay out a board that is not there", async () => {
    let doc = run(newDoc(), "start_board", { standard: "raspberry-pi-hat", options: ["slots"] }).doc;
    expect(doc.electronics!.board!.cutouts).toHaveLength(1);
    expect((await layOutTool(newDoc(), lay)).result).toBe("There is no board yet. Call push_to_board first.");
    doc = run(doc, "place_block", { block: "drv8833" }).doc;
    const out = runElectronicsTool(doc, "push_to_board", {}, pack);
    expect(out.error).toBe(true);
    expect(out.result).toMatch(/^The rules check has \d+ errors?\. Fix (it|them) first: /);
  });

  it("is told to plan first, then build all the way", () => {
    expect(ELECTRONICS_PROMPT).toMatch(/your first answer is the plan only/);
    expect(ELECTRONICS_PROMPT).toMatch(/push_to_board, lay_out_board and check_board/);
    expect(ELECTRONICS_TOOLS.map((t) => t.name)).toEqual(
      expect.arrayContaining(["list_standards", "start_board", "push_to_board", "lay_out_board", "check_board"]),
    );
  });
});

describe("what each part is for, and whether it does what was asked (Kev, 2026-12-22)", () => {
  const robot = () => {
    let doc = newDoc();
    const step = (name: string, input: unknown = {}) => {
      const out = run(doc, name, input);
      doc = out.doc;
      return out;
    };
    step("place_module", { module: "pico" });
    step("place_block", { block: "jst-zh-battery" });
    // An LED wired straight to a pin, with nothing to limit its current.
    const led = step("place_part", { part: "led", value: "Red", why: "Shows the robot is awake" }).result.match(/^Placed (\w+)/)![1]!;
    const pins = step("get_circuit").result;
    expect(pins).toMatch(/GPIO15/);
    step("wire", { from: `${led}.K`, to: "GND" });
    step("wire", { from: `${led}.A`, to: "A1.GPIO15" });
    // And a part nobody said anything about.
    step("place_part", { part: "resistor", value: "10k" });
    return { doc: () => doc, step, led };
  };

  it("explains every part, from the block, the module and the AI's own reason", () => {
    const r = robot();
    const out = r.step("explain_parts");
    expect(out.result).toMatch(/^A1 Raspberry Pi Pico.*: The microcontroller: runs your program/m);
    expect(out.result).toMatch(new RegExp(`^${r.led} LED Red: Shows the robot is awake\\.`, "m"));
    expect(out.result).toMatch(/^J1 .*, in BAT1 \(.*\): Pin 1 is the cell's \+/m);
    expect(out.result).toMatch(/^R1 Resistor 10k: NO REASON GIVEN\./m);
    // The plain design checks find each of the three.
    expect(out.result).toMatch(/Nobody has said what R1 is for\./);
    expect(out.result).toMatch(new RegExp(`${r.led} is an LED with no resistor in series`));
    expect(out.result).toMatch(/Nothing protects the board if the battery on J1 is plugged in backwards/);
    expect(out.card?.kind).toBe("parts");
    // Kept with the design, for its datasheet.
    expect(r.doc().electronics!.parts.find((p) => p.ref === r.led)?.note).toBe("Shows the robot is awake");
  });

  it("ticks off the request against parts and blocks, and shows what nothing delivers", () => {
    const r = robot();
    const bad = runElectronicsTool(r.doc(), "tick_off", { request: "x", needs: [{ need: "Motors", parts: ["MD9"] }] }, pack);
    expect(bad.error).toBe(true);
    expect(bad.result).toMatch(/^There is no part or block called MD9\./);
    const out = r.step("tick_off", {
      request: "A Pico robot on a LiPo with a red light and two motors",
      needs: [
        { need: "Runs from a LiPo", parts: ["BAT1"] },
        { need: "A red light", parts: [r.led], how: "On GPIO15" },
        { need: "Two DC motors", parts: [] },
      ],
    });
    expect(out.result).toMatch(/^Runs from a LiPo: delivered by BAT1\.$/m);
    expect(out.result).toMatch(/^Two DC motors: MISSING, nothing delivers it\.$/m);
    expect(out.note).toBe("Ticked off the request: 2 of 3 delivered.");
    const brief = r.doc().electronics!.brief!;
    expect(brief.asked).toBe("A Pico robot on a LiPo with a red light and two motors");
    expect(brief.needs.map((n) => needState(r.doc().electronics!, n))).toEqual(["met", "met", "missing"]);
  });

  it("asks a second reader who sees the circuit and the request but none of the reasons", async () => {
    const r = robot();
    expect((await secondOpinionTool(r.doc(), async () => undefined)).result).toMatch(/^Call tick_off first/);
    r.step("tick_off", { request: "A robot with two motors", needs: [{ need: "Two motors", parts: [] }] });
    let seen = "";
    const out = await secondOpinionTool(r.doc(), async (system, text, tools, onTool) => {
      seen = text;
      expect(system).toMatch(/judge from the circuit alone/);
      expect(tools.map((t) => t.name)).toEqual(["report"]);
      onTool("report", { does: "A Pico with a battery socket and an LED.", missing: ["No motors or motor driver."], concerns: [`${r.led} has no resistor.`] });
    });
    expect(seen).toMatch(/^The request:\nA robot with two motors/);
    expect(seen).toMatch(/A1\.GPIO15/);
    expect(seen).not.toMatch(/Shows the robot is awake|Pin 1 is the cell/);
    expect(out.error).toBeFalsy();
    expect(out.result).toMatch(/Missing:\n- No motors or motor driver\./);
    expect(out.note).toBe("Second opinion: 2 things to look at.");
    expect(out.doc.electronics!.brief!.review).toMatchObject({ missing: ["No motors or motor driver."] });
    // A reader that fails or says nothing leaves the design as it was.
    const failed = await secondOpinionTool(r.doc(), async () => {
      throw new Error("offline");
    });
    expect(failed).toMatchObject({ error: true, result: "The second reader could not be asked: offline" });
  });

  it("is told to explain, tick off and get a second opinion before the board", () => {
    expect(ELECTRONICS_PROMPT).toMatch(/explain_parts[\s\S]*tick_off[\s\S]*second_opinion[\s\S]*Then push_to_board/);
  });
});

describe("parts placed by Ask AI sit close together (#1069)", () => {
  let doc = newDoc();
  const step = (name: string, input: unknown = {}) => {
    const out = run(doc, name, input);
    doc = out.doc;
    return out;
  };
  step("place_module", { module: "pico" });
  for (const gpio of ["GPIO2", "GPIO3", "GPIO4"]) {
    const led = /^Placed (\w+)/.exec(step("place_part", { part: "led", value: "Red" }).result)![1]!;
    const r = /^Placed (\w+)/.exec(step("place_part", { part: "resistor", value: "330" }).result)![1]!;
    step("wire", { from: `${led}.K`, to: "GND" });
    step("wire", { from: `${led}.A`, to: `${r}.1` });
    step("wire", { from: `${r}.2`, to: `A1.${gpio}` });
  }
  const placed = doc.electronics!;
  const extent = (d: ElectronicsDesign) => {
    const s = d.sheets[0]!;
    const boxes = s.symbols.map((sym) => placedBox(d.defs[d.parts.find((p) => p.id === sym.part)!.def]!.symbol, sym));
    return {
      w: Math.max(...boxes.map((b) => b.x2)) - Math.min(...boxes.map((b) => b.x1)),
      h: Math.max(...boxes.map((b) => b.y2)) - Math.min(...boxes.map((b) => b.y1)),
    };
  };

  it("places each new part in the nearest free spot, not 80 mm along", () => {
    // Before, the six small parts went in one row 80 mm apart: over 500 mm wide.
    expect(extent(placed).w).toBeLessThan(200);
  });

  it("tidies a Pico wired to loose parts, naming the nets for its pins", () => {
    const out = step("check_circuit");
    expect(out.note).toMatch(/Laid the schematic out tidily\.$/);
    const d = doc.electronics!;
    const nl = netlist(d);
    expect(nl.nets.map((n) => n.name)).toEqual(expect.arrayContaining(["GPIO2", "GPIO3", "GPIO4"]));
    // The same pins share nets as before.
    const was = netlist(placed);
    for (const n of was.nets) expect(new Set(n.pins.map((p) => nl.of.get(`${p.part}:${p.pin}`))).size, n.name).toBe(1);
    const { w, h } = extent(d);
    expect(w).toBeLessThan(150);
    expect(h).toBeLessThan(120);
  });
});
