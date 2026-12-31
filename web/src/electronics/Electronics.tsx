import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { addFanOutRules } from "@bettercad/electronics/pcb/partRules";
import {
  addMountingHoles,
  applyChanges,
  blocks,
  boardChanges,
  boardSize,
  changePart,
  describeChange,
  emptyDesign,
  isPower,
  keepUsesInStep,
  netAt,
  netlist,
  realParts,
  tidyValue,
  type ElectronicsDesign,
} from "@bettercad/electronics";
import { Button, ESC, FeaturePanel, PanelNote, PropsPanel, RibbonButton, RibbonGroup, Toolbar, cx, useEscape, type IconName } from "@bettercad/ui";
import type { Sketch } from "@bettercad/sketch";
import type { Command } from "../state/commands";
import type { KernelCall } from "./bodyFile";
import type { ModelFaces } from "./faceOutline";
import { GUIDE_TOOLS, eactions, edesign, showPieces, showView, startGuide, type EEdit } from "./actions";
import { SchematicCanvas, commitLabel, type LabelAsk } from "./SchematicCanvas";
import { ELECTRONICS_GUIDE_URL as GUIDE_URL } from "../help/about";
import { eui, toggleGrid, type EView, type PcbTool, type SchTool } from "./ui";
import { GridButton } from "./GridButton";
import { useEui } from "./useEui";

export { onDesign } from "./design";

// The Components panel brings the library, your own parts and their sync: fetched when it first opens.
const ComponentsCard = lazy(() => import("./Components"));
// The rules check, the parts table and export each load when they are first opened.
// The board's drawing, picking and layers load with the PCB view, so the schematic opens without them.
const BoardView = lazy(() => import("./BoardView"));
const ChecksCard = lazy(() => import("./Checks"));
const PartsTable = lazy(() => import("./PartsTable"));
const ExportSchematic = lazy(() => import("./ExportSchematic"));
const OpenProject = lazy(() => import("./OpenProject"));
const StartStandard = lazy(() => import("./StartStandard"));
const GuidePath = lazy(() => import("./Guide"));
const OrderBoard = lazy(() => import("./OrderBoard"));
// The board's own cards: its check, its setup and the numbers of whatever is picked on it.
const BoardChecks = lazy(() => import("./BoardChecks"));
const ReadyMeter = lazy(() => import("./ReadyMeter"));
const BoardSetup = lazy(() => import("./BoardSetup"));
const BoardProps = lazy(() => import("./BoardProps"));
const GroupProps = lazy(() => import("./GroupProps"));
const NetProps = lazy(() => import("./NetProps"));
const PinNets = lazy(() => import("./PinNets"));
const AutoRoute = lazy(() => import("./AutoRoute"));
const SchSheets = lazy(() => import("./SchSheets"));
const FindCard = lazy(() => import("./Find"));
const Calculators = lazy(() => import("./Calculators"));
const Simulate = lazy(() => import("./Simulate"));
const Script = lazy(() => import("./Script"));
const TestBoard = lazy(() => import("./TestBoard"));
const Silkscreen = lazy(() => import("./Silkscreen"));
const PiecesView = lazy(() => import("./Pieces"));
const PartPreview = lazy(() => import("./PartPreview").then((m) => ({ default: m.PartPreview })));

type Card = NonNullable<ReturnType<typeof eui.get>["card"]>;
const toggle = (card: Card) => () => eui.set({ card: eui.get().card === card ? null : card });

interface Tool {
  id: string;
  label: string;
  short?: string;
  icon: IconName;
  key?: string;
  tip: string;
  group: string;
  on?: boolean;
  disabled?: boolean;
  run: () => void;
}

const arm = (t: SchTool) => () => eui.set({ schTool: eui.get().schTool === t ? "select" : t, placing: null, placingBlock: null, card: null });
const armPcb = (t: PcbTool) => () => eui.set({ pcbTool: eui.get().pcbTool === t ? "select" : t, placing: null, card: null });

/**
 * Components: opens the list of parts, or lets go of the part being placed (the way out on a touch screen). On the
 * PCB a part placed goes on the schematic too, so the two stay one design.
 */
const pickPart = () => {
  const ui = eui.get();
  if (ui.view === "pcb" && ui.pcbTool === "place") eui.set({ pcbTool: "select", placing: null });
  else if (ui.view !== "pcb" && ui.schTool === "place") eui.set({ schTool: "select", placing: null, placingBlock: null });
  else eui.set({ card: ui.card === "components" ? null : "components" });
};

/** The Pieces stage (#1081) draws no wires, so it shows the few tools that work on the whole circuit. */
const PIECES_TOOLS = ["guide", "checks", "table", "push"];

/** The tools of the open view, in ribbon order. The ribbon and the compact bar both draw from this. */
function useTools(view: EView, readOnly: boolean): Tool[] {
  const ui = useEui();
  const all = useAllTools(view, readOnly);
  if (readOnly) return all;
  const guide: Tool = {
    id: "guide",
    group: "Guide",
    label: "Build a board",
    short: "Build",
    icon: "pcb",
    tip: ui.guide ? "Leave the step-by-step path; your board stays as it is" : "Go step by step from a few questions to a board you can order",
    on: !!ui.guide,
    run: () => (eui.get().guide ? eui.set({ guide: null }) : startGuide()),
  };
  // On the guided path (#944) a step shows the few tools it needs, until Show all tools.
  const few = ui.pieces ? PIECES_TOOLS : ui.guide && !ui.guide.tools ? GUIDE_TOOLS[ui.guide.step] : undefined;
  return [guide, ...all].filter((t) => !few || few.includes(t.id));
}

function useAllTools(view: EView, readOnly: boolean): Tool[] {
  const ui = useEui();
  const none = ui.selected.length === 0 && !ui.placing && !ui.placingBlock;
  const find: Tool = {
    id: "find",
    group: "View",
    label: "Find",
    icon: "search",
    key: "Ctrl+F",
    tip: "Find a part by its name or value, or a net by its name",
    on: ui.card === "find",
    run: toggle("find"),
  };
  const calc: Tool = {
    id: "calc",
    group: view === "schematic" ? "Check" : "Board",
    label: "Calculators",
    short: "Calculate",
    icon: "calculator",
    tip: "Track width for a current, via current, an LED's resistor and colour bands",
    on: ui.card === "calc",
    run: toggle("calc"),
  };
  const script: Tool = {
    id: "script",
    group: view === "schematic" ? "Check" : "Board",
    label: "Script",
    icon: "code",
    tip: "Run JavaScript that reads and changes the design, such as placing LEDs in a ring; you see the change first",
    on: ui.card === "script",
    run: toggle("script"),
  };
  if (view === "schematic")
    return [
      {
        id: "components",
        group: "Place",
        label: "Components",
        icon: "chip",
        key: "P",
        tip: ui.schTool === "place" ? "Stop placing" : "Pick a part and place it",
        on: ui.card === "components" || ui.schTool === "place",
        disabled: readOnly,
        run: pickPart,
      },
      {
        id: "wire",
        group: "Wire",
        label: "Wire",
        icon: "wire",
        key: "W",
        tip: "Join pins with a wire",
        on: ui.schTool === "wire",
        disabled: readOnly,
        run: arm("wire"),
      },
      {
        id: "bus",
        group: "Wire",
        label: "Bus",
        icon: "bus",
        key: "U",
        tip: "Draw one thick line for a set of nets, such as D[0..7]. Click a bus to take a wire off it",
        on: ui.schTool === "bus",
        disabled: readOnly,
        run: arm("bus"),
      },
      {
        id: "label",
        group: "Wire",
        label: "Net label",
        short: "Label",
        icon: "netLabel",
        key: "L",
        tip: "Join wires without drawing a line between them: labels with the same name are one net, on any sheet. Right-click one for its direction",
        on: ui.schTool === "label",
        disabled: readOnly,
        run: arm("label"),
      },
      {
        id: "noConnect",
        group: "Wire",
        label: "Not connected",
        short: "No connect",
        icon: "noConnect",
        key: "Q",
        tip: "Mark a pin you are leaving open on purpose",
        on: ui.schTool === "noConnect",
        disabled: readOnly,
        run: arm("noConnect"),
      },
      {
        id: "junction",
        group: "Wire",
        label: "Junction",
        icon: "junction",
        key: "J",
        tip: "Join two wires where they cross",
        on: ui.schTool === "junction",
        disabled: readOnly,
        run: arm("junction"),
      },
      ...(
        [
          ["text", "Text", "text", "Write a note on the sheet"],
          ["line", "Line", "line", "Draw a line on the sheet: click its two ends"],
          ["rect", "Box", "rect", "Draw a box round a part of the circuit: click two corners"],
          ["circle", "Circle", "circle", "Draw a circle on the sheet: click its middle, then its edge"],
        ] as const
      ).map(([id, label, icon, tip]): Tool => ({
        id: `note-${id}`,
        group: "Draw",
        label,
        icon,
        tip,
        on: ui.schTool === id,
        disabled: readOnly,
        run: arm(id),
      })),
      {
        id: "rotate",
        group: "Edit",
        label: "Rotate",
        icon: "rotate",
        key: "R",
        tip: "Turn the selection a quarter turn",
        disabled: readOnly || none,
        run: () => eactions.current?.rotate(),
      },
      {
        id: "mirror",
        group: "Edit",
        label: "Mirror",
        icon: "flipSide",
        key: "X",
        tip: "Flip the selection left to right",
        disabled: readOnly || none,
        run: () => eactions.current?.mirror(),
      },
      {
        id: "flip",
        group: "Edit",
        label: "Flip",
        icon: "flipSide",
        key: "Y",
        tip: "Flip the selection top to bottom",
        disabled: readOnly || none,
        run: () => eactions.current?.flip?.(),
      },
      {
        id: "delete",
        group: "Edit",
        label: "Delete",
        icon: "trash",
        key: "Del",
        tip: "Delete the selection",
        disabled: readOnly || ui.selected.length === 0,
        run: () => eactions.current?.remove(),
      },
      {
        id: "duplicate",
        group: "Edit",
        label: "Duplicate",
        icon: "copy",
        key: "Ctrl+D",
        tip: "Make a copy of the selection beside it, with fresh names",
        disabled: readOnly || ui.selected.length === 0,
        run: () => eactions.current?.duplicate?.(),
      },
      {
        id: "group",
        group: "Edit",
        label: "Group",
        icon: "group",
        key: "Ctrl+G",
        tip: "Gather the selection in a named outline that moves as one. Pick a group and press again to take it apart",
        disabled: readOnly || ui.selected.length === 0,
        run: () => eactions.current?.groupToggle?.(),
      },
      {
        id: "sheet-pin",
        group: "Edit",
        label: "Sheet pin",
        icon: "pin",
        tip: "Make the picked labels pins of this sheet, so it can be placed on another sheet as a box with these pins",
        disabled: readOnly || ui.selected.length === 0,
        run: () => eactions.current?.port?.(),
      },
      {
        id: "tidy",
        group: "Edit",
        label: "Tidy up",
        short: "Tidy",
        icon: "template",
        tip: "Lay the sheet out as a person would: supplies along the top, the microcontroller in the middle, inputs on its left and outputs on its right, on buses. Undo puts it back",
        disabled: readOnly,
        run: () => eactions.current?.tidy?.(),
      },
      {
        id: "renumber",
        group: "Edit",
        label: "Renumber",
        icon: "text",
        tip: "Name the parts again in order, top to bottom and left to right",
        disabled: readOnly,
        run: () => eactions.current?.renumber?.(),
      },
      {
        id: "checks",
        group: "Check",
        label: "Rules check",
        short: "Check",
        icon: "rulesCheck",
        key: "E",
        tip: "Look for unconnected pins, clashing outputs and missing power",
        on: ui.card === "checks",
        run: toggle("checks"),
      },
      {
        id: "table",
        group: "Check",
        label: "Parts table",
        short: "Parts",
        icon: "list",
        key: "T",
        tip: "See and change every part in one table",
        on: ui.card === "table",
        run: toggle("table"),
      },
      calc,
      script,
      {
        id: "sim",
        group: "Check",
        label: "Simulate",
        icon: "waveform",
        tip: "Run the circuit on a simulator and see the voltage on a net over time",
        on: ui.card === "sim",
        run: toggle("sim"),
      },
      {
        id: "push",
        group: "Sync",
        label: "Push to PCB",
        icon: "pushPcb",
        tip: "Make the board, or bring it up to date",
        on: ui.card === "changes",
        disabled: readOnly,
        run: toggle("changes"),
      },
      {
        id: "export",
        group: "Sync",
        label: "Export",
        icon: "download",
        tip: "Save the schematic as a PDF, an SVG or a netlist, the board's datasheet, or the whole design as a KiCad project",
        on: ui.card === "export",
        run: toggle("export"),
      },
      {
        id: "open",
        group: "Sync",
        label: "Open project",
        short: "Open",
        icon: "folder",
        tip: "Open a KiCad or Eagle project: its schematic and its board",
        on: ui.card === "open",
        disabled: readOnly,
        run: toggle("open"),
      },
      find,
      { id: "fit", group: "View", label: "Fit", icon: "frame", key: "F", tip: "Fit the schematic in the view", run: () => eactions.current?.fit() },
    ];
  const draw = (id: PcbTool, label: string, icon: IconName, key: string | undefined, tip: string): Tool => ({
    id,
    group: "Route",
    label,
    icon,
    key,
    tip,
    on: ui.pcbTool === id,
    disabled: readOnly,
    run: armPcb(id),
  });
  return [
    {
      id: "components",
      group: "Place",
      label: "Components",
      icon: "chip",
      key: "Shift+P",
      tip: ui.pcbTool === "place" ? "Stop placing" : "Pick a part and put it on the board. It goes on the schematic too",
      on: ui.card === "components" || ui.pcbTool === "place",
      disabled: readOnly,
      run: pickPart,
    },
    draw("route", "Route", "route", "W", "Lay a track from a pad, bending at 45°"),
    draw("via", "Via", "via", "V", "Join the top and bottom copper with a plated hole"),
    {
      id: "layer",
      group: "Route",
      label: "Swap side",
      short: "Side",
      icon: "layers",
      key: "L",
      tip: "Work on the other copper layer. While routing, this drops a via",
      disabled: readOnly,
      run: () => eactions.current?.layer?.(),
    },
    { ...draw("hole", "Hole", "hole", "H", "Add a mounting hole for a screw"), group: "Add" },
    { ...draw("fiducial", "Fiducial", "fiducial", undefined, "Add a copper dot the assembly line's camera lines the board up by"), group: "Add" },
    { ...draw("testpoint", "Test point", "testPoint", undefined, "Add a pad on a net for a meter's probe"), group: "Add" },
    { ...draw("text", "Text", "text", "T", "Write on the silkscreen"), group: "Add" },
    {
      id: "picture",
      group: "Add",
      label: "Picture",
      icon: "image",
      tip: "Print a logo or a drawing on the silkscreen",
      disabled: readOnly,
      run: () => eactions.current?.picture?.(),
    },
    { ...draw("pour", "Pour", "pour", "P", "Fill an area with copper on one net, usually ground"), group: "Add" },
    { ...draw("keepout", "Keep-out", "keepOut", "O", "Mark an area tracks and pours stay out of, or cut a hole in the board"), group: "Add" },
    { ...draw("dimension", "Dimension", "dimension", undefined, "Measure between two points on the notes, for whoever makes the board"), group: "Notes" },
    { ...draw("noteLine", "Note line", "line", undefined, "Draw lines on the notes, never in copper or on the silkscreen"), group: "Notes" },
    {
      id: "duplicate",
      group: "Place",
      label: "Duplicate",
      icon: "copy",
      key: "Ctrl+D",
      tip: "Copy the selection beside it. Copy parts with their routing, pick matching parts and paste to lay them out the same",
      disabled: readOnly || none,
      run: () => eactions.current?.duplicate?.(),
    },
    {
      id: "rotate",
      group: "Place",
      label: "Rotate",
      icon: "rotate",
      key: "R",
      tip: "Turn the selected parts a quarter turn",
      disabled: readOnly || none,
      run: () => eactions.current?.rotate(),
    },
    {
      id: "flip",
      group: "Place",
      label: "Flip side",
      icon: "flipSide",
      key: "X",
      tip: "Move the selected parts to the other side of the board",
      disabled: readOnly || none,
      run: () => eactions.current?.mirror(),
    },
    {
      id: "lock",
      group: "Place",
      label: "Lock",
      icon: "lock",
      key: "K",
      tip: "Lock the selected parts in place, or free them",
      disabled: readOnly || none,
      run: () => eactions.current?.lock?.(),
    },
    {
      id: "delete",
      group: "Place",
      label: "Delete",
      icon: "trash",
      key: "Del",
      tip: "Delete what is selected. A part asks first, as it leaves the schematic too",
      disabled: readOnly || none,
      run: () => eactions.current?.remove(),
    },
    {
      id: "board",
      group: "Board",
      label: "Board setup",
      short: "Setup",
      icon: "settings",
      key: "B",
      tip: "Set the board's size, its rules and net classes",
      on: ui.card === "board",
      run: toggle("board"),
    },
    {
      id: "autoroute",
      group: "Board",
      label: "Autoroute",
      icon: "route",
      tip: "Lay tracks for the connections still to make",
      on: ui.card === "autoroute",
      disabled: readOnly,
      run: toggle("autoroute"),
    },
    {
      id: "clearRoutes",
      group: "Board",
      label: "Clear routes",
      short: "Clear",
      icon: "clearRoutes",
      tip: "Take every track and via off the board, so you can route it again. Undo puts them back",
      disabled: readOnly || !ui.routed,
      run: () => eactions.current?.clearRoutes?.(),
    },
    {
      id: "renumber",
      group: "Board",
      label: "Renumber",
      icon: "text",
      tip: "Name the parts again by where they sit on the board. The schematic follows",
      disabled: readOnly,
      run: () => eactions.current?.renumber?.(),
    },
    {
      id: "checks",
      group: "Board",
      label: "Board check",
      short: "Check",
      icon: "rulesCheck",
      key: "E",
      tip: "Look for shorts, tight gaps and connections left to route",
      on: ui.card === "checks",
      run: toggle("checks"),
    },
    {
      id: "order",
      group: "Board",
      label: "Order the board",
      short: "Order",
      icon: "download",
      tip: "Gerber and drill files, a parts list and a pick and place list for a board house",
      on: ui.card === "order",
      run: toggle("order"),
    },
    {
      id: "silk",
      group: "Board",
      label: "Silkscreen",
      short: "Silkscreen",
      icon: "text",
      tip: "Label the pins, name the pieces and the board, tidy the text, and check it will print at PCBWay and JLCPCB",
      on: ui.card === "silk",
      run: toggle("silk"),
    },
    {
      id: "test",
      group: "Board",
      label: "Test the board",
      short: "Test",
      icon: "testPoint",
      tip: "When the boards arrive: the voltages to check, and a MicroPython script that tries each light, button, sensor, servo and motor",
      on: ui.card === "test",
      run: toggle("test"),
    },
    calc,
    script,
    {
      id: "push",
      group: "Sync",
      label: "Update from schematic",
      short: "From schematic",
      icon: "pushPcb",
      tip: "Bring the board up to date with the schematic",
      on: ui.card === "changes",
      disabled: readOnly,
      run: () => eui.set({ card: ui.card === "changes" ? null : "changes" }),
    },
    {
      id: "measure",
      group: "View",
      label: "Measure",
      icon: "ruler",
      key: "M",
      tip: "Click two points to read the distance between them",
      on: ui.pcbTool === "measure",
      run: armPcb("measure"),
    },
    find,
    { id: "fit", group: "View", label: "Fit", icon: "frame", key: "F", tip: "Fit the board in the view", run: () => eactions.current?.fit() },
  ];
}

/** The keys and palette entries that only make sense while a view is open. They load, and go, with the view. */
function commands(design: () => ElectronicsDesign): Command[] {
  const schematic = () => eui.get().view === "schematic" && !eui.get().pieces;
  const pcb = () => eui.get().view === "pcb";
  const board: [PcbTool, string, string | undefined, IconName, string][] = [
    ["route", "Route a track", "w", "route", "trace wire copper"],
    ["via", "Via", "v", "via", "hole layer"],
    ["hole", "Mounting hole", "h", "hole", "screw drill"],
    ["fiducial", "Fiducial", undefined, "fiducial", "assembly camera mark pick and place"],
    ["testpoint", "Test point", undefined, "testPoint", "probe meter pad test"],
    ["text", "Silkscreen text", "t", "text", "label legend"],
    ["pour", "Copper pour", "p", "pour", "fill ground plane zone polygon"],
    ["keepout", "Keep-out or cut-out", "o", "keepOut", "restrict area slot hole"],
    ["measure", "Measure", "m", "ruler", "distance ruler dimension gap between"],
    ["dimension", "Dimension", undefined, "dimension", "notes fabrication drawing measure size"],
    ["noteLine", "Note line", undefined, "line", "notes fabrication drawing"],
  ];
  const views = [
    ["schematic", "Show the schematic", "1", "schematic"],
    ["pcb", "Show the PCB", "2", "pcb"],
    [null, "Show the 3D model", "3", "cube"],
  ] as const;
  const tools: [SchTool, string, string, IconName][] = [
    ["wire", "Wire", "w", "wire"],
    ["bus", "Bus", "u", "bus"],
    ["label", "Net label", "l", "netLabel"],
    ["noConnect", "Not connected", "q", "noConnect"],
    ["junction", "Junction", "j", "junction"],
  ];
  const e = { scope: "electronics" } as const;
  return [
    {
      ...e,
      id: "electronics.show.pieces",
      label: "Show the pieces",
      group: "View",
      icon: "chip",
      keys: ["0"],
      keywords: "jigsaw blocks give get",
      run: () => showPieces(design()),
    },
    ...views.map(([view, label, key, icon]): Command => ({
      ...e,
      id: `electronics.show.${view ?? "model"}`,
      label,
      group: "View",
      icon,
      keys: [key],
      run: () => showView(view, design()),
    })),
    // Sheets (#636): the strip adds, names and moves them; these go from one to the next.
    ...([1, -1] as const).map((step): Command => ({
      ...e,
      id: `electronics.sheet.${step > 0 ? "next" : "previous"}`,
      label: step > 0 ? "Next sheet" : "Previous sheet",
      group: "View",
      icon: "schematic",
      keys: [step > 0 ? "pagedown" : "pageup"],
      when: () => schematic() && design().sheets.length > 1,
      run: () => {
        const all = design().sheets;
        const at = Math.max(
          0,
          all.findIndex((s) => s.id === eui.get().sheet),
        );
        eui.set({ sheet: all[(at + step + all.length) % all.length]!.id, selected: [], net: null, spot: null });
      },
    })),
    ...tools.map(([t, label, key, icon]): Command => ({
      ...e,
      id: `electronics.${t}`,
      label,
      group: "Tools",
      icon,
      keys: [key],
      when: schematic,
      run: arm(t),
    })),
    ...board.map(([t, label, key, icon, keywords]): Command => ({
      ...e,
      id: `electronics.pcb.${t}`,
      label,
      group: "Tools",
      icon,
      ...(key ? { keys: [key] } : {}),
      when: pcb,
      run: armPcb(t),
      keywords,
    })),
    {
      ...e,
      id: "electronics.grid",
      label: "Show or hide the grid",
      group: "View",
      icon: "grid",
      keys: ["g"],
      when: () => schematic() || pcb(),
      run: toggleGrid,
      keywords: "grid dots snap",
    },
    {
      ...e,
      id: "electronics.pcb.layer",
      label: "Next copper layer",
      group: "Tools",
      icon: "layers",
      keys: ["l"],
      when: pcb,
      run: () => eactions.current?.layer?.(),
      keywords: "layer top bottom inner side swap via",
    },
    { ...e, id: "electronics.pcb.bend", label: "Bend the track the other way", group: "Tools", keys: ["/"], when: pcb, run: () => eactions.current?.bend?.() },
    {
      ...e,
      id: "electronics.pcb.lock",
      label: "Lock or unlock parts",
      group: "Edit",
      icon: "lock",
      keys: ["k"],
      when: pcb,
      run: () => eactions.current?.lock?.(),
    },
    {
      ...e,
      id: "electronics.pcb.board",
      label: "Board setup",
      group: "Tools",
      icon: "settings",
      keys: ["b"],
      when: pcb,
      run: toggle("board"),
      keywords: "size outline rules jlcpcb pcbway net class thickness",
    },
    {
      ...e,
      id: "electronics.pcb.autoroute",
      label: "Autoroute",
      group: "Tools",
      icon: "route",
      when: pcb,
      run: toggle("autoroute"),
      keywords: "autoroute autorouter automatic route tracks finish",
    },
    {
      ...e,
      id: "electronics.pcb.clearRoutes",
      label: "Clear routes",
      group: "Tools",
      icon: "clearRoutes",
      when: pcb,
      run: () => eactions.current?.clearRoutes?.(),
      keywords: "clear routes rip up unroute delete all tracks vias start again",
    },
    {
      ...e,
      id: "electronics.pcb.checks",
      label: "Board check",
      group: "Tools",
      icon: "rulesCheck",
      keys: ["e"],
      when: pcb,
      run: toggle("checks"),
      keywords: "drc design rules clearance short unrouted",
    },
    {
      ...e,
      id: "electronics.pcb.order",
      label: "Order the board",
      group: "Tools",
      icon: "download",
      when: pcb,
      run: toggle("order"),
      keywords: "gerber drill excellon bom bill of materials pick and place centroid cpl jlcpcb pcbway export manufacture fab",
    },
    {
      ...e,
      id: "electronics.pcb.silk",
      label: "Silkscreen",
      group: "Tools",
      icon: "text",
      when: pcb,
      run: toggle("silk"),
      keywords: "silk screen legend label pins names text print pcbway jlcpcb tidy jigsaw",
    },
    {
      ...e,
      id: "electronics.pcb.test",
      label: "Test the board",
      group: "Tools",
      icon: "testPoint",
      when: pcb,
      run: toggle("test"),
      keywords: "micropython python script bring up bring-up multimeter voltage test points thonny pico esp32",
    },
    {
      ...e,
      id: "electronics.components",
      label: "Components",
      group: "Tools",
      icon: "chip",
      keys: ["p"],
      when: schematic,
      run: pickPart,
      keywords: "place part resistor capacitor led header library",
    },
    {
      ...e,
      id: "electronics.pcb.components",
      label: "Components",
      group: "Tools",
      icon: "chip",
      keys: ["shift+p"],
      when: pcb,
      run: pickPart,
      keywords: "place part footprint resistor capacitor led header library add board",
    },
    {
      ...e,
      id: "electronics.push",
      label: "Push to PCB",
      group: "Tools",
      icon: "pushPcb",
      run: () => eui.set({ card: "changes" }),
      keywords: "update board sync schematic changes",
    },
    { ...e, id: "electronics.rotate", label: "Rotate", group: "Edit", icon: "rotate", keys: ["r"], run: () => eactions.current?.rotate() },
    { ...e, id: "electronics.mirror", label: "Mirror or flip side", group: "Edit", icon: "flipSide", keys: ["x"], run: () => eactions.current?.mirror() },
    {
      ...e,
      id: "electronics.flip",
      label: "Flip top to bottom",
      group: "Edit",
      icon: "flipSide",
      keys: ["y"],
      when: schematic,
      run: () => eactions.current?.flip?.(),
    },
    { ...e, id: "electronics.delete", label: "Delete", group: "Edit", icon: "trash", keys: ["delete", "backspace"], run: () => eactions.current?.remove() },
    {
      ...e,
      id: "electronics.copy",
      label: "Copy",
      group: "Edit",
      icon: "copy",
      keys: ["mod+c"],
      when: () => schematic() || pcb(),
      run: () => eactions.current?.copy?.(),
    },
    { ...e, id: "electronics.paste", label: "Paste", group: "Edit", keys: ["mod+v"], when: () => schematic() || pcb(), run: () => eactions.current?.paste?.() },
    {
      ...e,
      id: "electronics.duplicate",
      label: "Duplicate",
      group: "Edit",
      icon: "copy",
      keys: ["mod+d"],
      when: () => schematic() || pcb(),
      run: () => eactions.current?.duplicate?.(),
    },
    {
      ...e,
      id: "electronics.group",
      label: "Group",
      group: "Edit",
      icon: "group",
      keys: ["mod+g"],
      // On the board it picks the whole group of what is picked (#774).
      when: () => schematic() || pcb(),
      run: () => eactions.current?.group?.(),
      keywords: "block outline gather organise",
    },
    {
      ...e,
      id: "electronics.fold",
      label: "Fold or unfold the block",
      group: "Edit",
      when: schematic,
      run: () => eactions.current?.fold?.(),
      keywords: "fold unfold collapse box block hide inside",
    },
    {
      ...e,
      id: "electronics.ungroup",
      label: "Ungroup",
      group: "Edit",
      keys: ["shift+mod+g"],
      when: schematic,
      run: () => eactions.current?.ungroup?.(),
      keywords: "take apart group block",
    },
    {
      ...e,
      id: "electronics.tidy",
      label: "Tidy up the schematic",
      group: "Edit",
      icon: "template",
      when: schematic,
      run: () => eactions.current?.tidy?.(),
      keywords: "arrange lay out layout neat buses clean up",
    },
    {
      ...e,
      id: "electronics.renumber",
      label: "Renumber the parts",
      group: "Edit",
      icon: "text",
      run: () => eactions.current?.renumber?.(),
      keywords: "annotate references names order",
    },
    {
      ...e,
      id: "electronics.checks",
      label: "Rules check",
      group: "Tools",
      icon: "rulesCheck",
      keys: ["e"],
      when: schematic,
      run: toggle("checks"),
      keywords: "erc electrical errors warnings unconnected",
    },
    {
      ...e,
      id: "electronics.table",
      label: "Parts table",
      group: "Tools",
      icon: "list",
      keys: ["t"],
      when: schematic,
      run: toggle("table"),
      keywords: "bom list values bulk",
    },
    {
      ...e,
      id: "electronics.sim",
      label: "Simulate",
      group: "Tools",
      icon: "waveform",
      when: schematic,
      run: toggle("sim"),
      keywords: "spice ngspice probe voltage scope transient",
    },
    {
      ...e,
      id: "electronics.script",
      label: "Script",
      group: "Tools",
      icon: "code",
      run: toggle("script"),
      keywords: "javascript plug-in plugin automate macro bc",
    },
    {
      ...e,
      id: "electronics.export",
      label: "Export the schematic",
      group: "Tools",
      icon: "download",
      when: schematic,
      run: toggle("export"),
      keywords: "pdf svg netlist kicad print datasheet pinout",
    },
    {
      ...e,
      id: "electronics.open",
      label: "Open a KiCad or Eagle project",
      group: "Tools",
      icon: "folder",
      run: () => eui.set({ view: eui.get().view ?? "schematic", card: "open" }),
      keywords: "import kicad_sch kicad_pcb sch brd fusion electronics schematic board bring in",
    },
    {
      ...e,
      id: "electronics.build",
      label: "Build a board step by step",
      group: "Tools",
      icon: "pcb",
      run: () => startGuide(design()),
      keywords: "guided path wizard beginner robot questions start new board easy lego",
    },
    {
      ...e,
      id: "electronics.guide",
      label: "Electronics guide",
      group: "Help",
      icon: "link",
      run: () => window.open(GUIDE_URL, "_blank", "noopener"),
      keywords: "help learn schematic pcb board order gerber how to lesson",
    },
    {
      ...e,
      id: "electronics.find",
      label: "Find a part or a net",
      group: "Edit",
      icon: "search",
      keys: ["mod+f"],
      run: () => eui.set({ card: "find" }),
      keywords: "search look for reference value net locate go to",
    },
    { ...e, id: "electronics.selectAll", label: "Select all", group: "Edit", keys: ["mod+a"], run: () => eactions.current?.selectAll() },
    { ...e, id: "electronics.fit", label: "Fit in the view", group: "View", icon: "frame", keys: ["f"], run: () => eactions.current?.fit() },
  ];
}

/** The Electronics tab's tools while a view is open (desktop ribbon). */
export function ElectronicsRibbon({ readOnly }: { readOnly?: boolean }) {
  const ui = useEui();
  const tools = useTools(ui.view ?? "schematic", !!readOnly);
  const groups = [...new Set(tools.map((t) => t.group))];
  return (
    <>
      {groups.map((g) => (
        <RibbonGroup key={g} label={g} entries={[]}>
          {tools
            .filter((t) => t.group === g)
            .map((t) => (
              <RibbonButton key={t.id} icon={t.icon} label={t.label} short={t.short} shortcut={t.key} pressed={!!t.on} disabled={t.disabled} onPress={t.run} />
            ))}
        </RibbonGroup>
      ))}
    </>
  );
}

/** Schematic, PCB, 3D: one switcher, in the same place on every screen. A dot marks a view that is behind. */
function Switcher({ behind, onView, onPieces }: { behind: number; onView: (v: EView | null) => void; onPieces: () => void }) {
  const ui = useEui();
  const item = (id: EView | null, label: string, key: string, dot?: boolean) => (
    <button
      type="button"
      role="tab"
      aria-selected={ui.view === id && !ui.pieces}
      className={cx("bc-ec-switch-item", ui.view === id && !ui.pieces && "bc-on")}
      data-tip={`${label} (${key})`}
      aria-keyshortcuts={key}
      onClick={() => onView(id)}
    >
      {label}
      {dot && <span className="bc-ec-dot" role="img" aria-label={`${behind} ${behind === 1 ? "change" : "changes"} behind the schematic`} />}
    </button>
  );
  return (
    <div className="bc-ec-switch" role="tablist" aria-label="Electronics views">
      <button
        type="button"
        role="tab"
        aria-selected={ui.pieces}
        className={cx("bc-ec-switch-item", ui.pieces && "bc-on")}
        data-tip="Pieces (0)"
        aria-keyshortcuts="0"
        onClick={onPieces}
      >
        Pieces
      </button>
      {item("schematic", "Schematic", "1")}
      {item("pcb", "PCB", "2", behind > 0 && ui.view !== "pcb")}
      {item(null, "3D", "3")}
    </div>
  );
}

/** The change card (#620): what Push to PCB will do, before it does it. */
function ChangeCard({ design, edit, onDone }: { design: ElectronicsDesign; edit: EEdit; onDone: (applied: boolean) => void }) {
  const nl = useMemo(() => netlist(design), [design]);
  const changes = useMemo(() => boardChanges(design, nl), [design, nl]);
  const stuck = changes.some(blocks);
  const first = !design.board;
  // The rules check runs before every push (#634). It is advice: the push goes ahead if you say so.
  const [found, setFound] = useState("");
  useEffect(() => {
    let on = true;
    void import("@bettercad/electronics/erc").then((m) => on && setFound(m.tallyText(m.tally(m.check(design, nl)))));
    return () => {
      on = false;
    };
  }, [design, nl]);
  useEscape(true, () => onDone(false), ESC.panel);
  return (
    <FeaturePanel
      title={first ? "Push to PCB" : "Update the board"}
      icon="pushPcb"
      className="bc-ec-card bc-ec-changes"
      cancel={{ label: changes.length ? "Cancel" : "Close", title: "Leave the board as it is (Esc)", onClick: () => onDone(false) }}
      ok={
        changes.length && !stuck
          ? {
              label: first ? "Make the board" : "Update the board",
              title: "Make these changes on the board",
              onClick: () => {
                edit(
                  (d) => {
                    const next = applyChanges(d, boardChanges(d));
                    // A new board gets screw holes in its corners (#983).
                    // Fine-pitch chips get a fan-out rule round them, so tracks can leave their pins (#991).
                    return addFanOutRules(first ? addMountingHoles(next) : next);
                  },
                  first ? "Push to PCB" : "Update the board",
                );
                onDone(true);
              },
            }
          : undefined
      }
    >
      {found && (
        <p className="bc-ec-check-sum bc-ec-check-found" role="status">
          The rules check found {found}. <Button size="dense" variant="secondary" label="Show them" onClick={() => eui.set({ card: "checks" })} />
        </p>
      )}
      {changes.length === 0 ? (
        <PanelNote>The board matches the schematic. There is nothing to change.</PanelNote>
      ) : (
        <>
          <PanelNote>
            {stuck ? "Fix these first, then push again." : first ? "This is what will happen." : "The board is behind the schematic. This is what will change."}
          </PanelNote>
          <ul className="bc-ec-change-list" aria-label="Changes">
            {changes.map((c, i) => (
              <li key={i} className={cx(blocks(c) && "bc-ec-blocked", c.kind === "dead-net" && "bc-ec-warned")}>
                {describeChange(c)}
              </li>
            ))}
          </ul>
        </>
      )}
    </FeaturePanel>
  );
}

export interface ElectronicsViewProps {
  design: ElectronicsDesign | undefined;
  edit: EEdit;
  readOnly?: boolean;
  /** The desktop ribbon is showing, so the tools are up there and the compact bar stays away. */
  ribbon?: boolean;
  /** Where the views' own shortcuts and palette entries go while one is open. */
  registry?: { register(list: Command[]): () => void };
  /** The model's name, for exported files and their title block. */
  name?: string;
  /** The model's sketches: a board can take its outline from one. */
  sketches?: { id: string; name: string; sketch: Sketch }[];
  /** The model's bodies and what is picked on them: a board can take its outline from a flat face (#638). */
  model?: ModelFaces;
  /** The model has its Board step (#650), so the board stands in 3D; and how to add the step when it has not. */
  inModel?: boolean;
  onAddBoard?: () => void;
  /** Opens the sample board (#666) as a new model. */
  /** Opens a sample: the Pico servo board, or another by id. */
  onSample?: (id?: string) => void;
  /** The geometry engine, for reading a file picked as a part's 3D body (#628). */
  call?: KernelCall;
  /** Opens Ask AI with a description of the robot in its box (#1094). None where Ask AI is not offered. */
  onDescribe?: (text: string) => void;
  /** Jigsaw shows the stages on the top row (#1085), so the switcher here stays away. */
  stagesOnTop?: boolean;
}

/**
 * The electronics workspace (#617, #619): the schematic or the board covers the 3D view, under the floating cards.
 * Laid out as Kev picked on 2026-11-24: switcher top centre, layers bottom right, checks strip along the bottom.
 */
export default function ElectronicsView({
  design: saved,
  edit: rawEdit,
  readOnly,
  ribbon,
  registry,
  name,
  sketches,
  model,
  inModel,
  onAddBoard,
  onSample,
  call,
  onDescribe,
  stagesOnTop,
}: ElectronicsViewProps) {
  const ui = useEui();
  // A block placed more than once is one drawing (#757): every change to a master is drawn again on its copies.
  const edit = useCallback<EEdit>((change, label, key) => rawEdit((d) => keepUsesInStep(d, change(d)), label, key), [rawEdit]);
  const blank = useRef(emptyDesign());
  const design = saved ?? blank.current;
  const view = ui.view ?? "schematic";
  const sheet = design.sheets.find((s) => s.id === ui.sheet) ?? design.sheets[0]!;
  // A copy of a block follows its master (#757): its own sheet is not edited.
  const tools = useTools(view, !!readOnly || (view === "schematic" && !!sheet.use?.master));
  const nl = useMemo(() => netlist(design), [design]);
  const changes = useMemo(() => boardChanges(design, nl), [design, nl]);
  const behind = design.board ? changes.length : 0;
  const left = ui.unrouted ?? 0;
  const [ask, setAsk] = useState<LabelAsk | null>(null);
  const [text, setText] = useState("");
  useEffect(() => setText(ask?.name ?? ""), [ask]);
  useEscape(!!ask, () => setAsk(null), ESC.overlay);
  const go = (to: EView | null) => showView(to, design);
  const pieces = ui.pieces && view === "schematic";
  const latest = useRef(design);
  latest.current = design;
  edesign.current = design;
  useEffect(() => registry?.register(commands(() => latest.current)), [registry]);
  const loose = nl.floating.length + nl.nets.reduce((n, x) => n + x.openEnds.length, 0);
  const size = design.board ? boardSize(design.board) : null;

  return (
    <div className={cx("bc-electronics", `bc-ec-${view}`, stagesOnTop && "bc-ec-stages-top")} data-view={pieces ? "pieces" : view}>
      {pieces ? (
        <Suspense fallback={null}>
          <PiecesView
            design={design}
            edit={edit}
            readOnly={readOnly}
            onView={go}
            onDescribe={onDescribe}
            {...(onSample && !design.parts.length ? { onSample: () => onSample("robot-blocks") } : {})}
          />
        </Suspense>
      ) : view === "schematic" ? (
        <SchematicCanvas key={sheet.id} design={design} sheet={sheet} edit={edit} readOnly={readOnly || !!sheet.use?.master} onAskLabel={setAsk} />
      ) : (
        <Suspense fallback={null}>
          <BoardView design={design} edit={edit} readOnly={readOnly} />
        </Suspense>
      )}

      {!stagesOnTop && <Switcher behind={behind} onView={go} onPieces={() => showPieces(design)} />}

      {view === "schematic" && !pieces && (!readOnly || design.sheets.length > 1) && (
        <Suspense fallback={null}>
          <SchSheets design={design} open={sheet.id} edit={edit} readOnly={readOnly} />
        </Suspense>
      )}

      {!ribbon && (
        <Toolbar label={pieces ? "Pieces tools" : view === "schematic" ? "Schematic tools" : "PCB tools"} className="bc-ec-tools">
          {tools.map((t) => (
            <Button
              key={t.id}
              icon={t.icon}
              title={`${t.label}: ${t.tip}`}
              aria-label={t.label}
              shortcut={t.key}
              on={t.on}
              disabled={t.disabled}
              onClick={t.run}
            />
          ))}
        </Toolbar>
      )}

      {view === "pcb" && !design.board && (
        <div className="bc-ec-empty" role="status">
          <p>There is no board yet.</p>
          <p className="bc-note">Draw the schematic first, then push it to a PCB.</p>
          <Button variant="primary" icon="schematic" label="Go to the schematic" onClick={() => go("schematic")} />
        </div>
      )}
      {view === "schematic" && !pieces && design.parts.length === 0 && ui.schTool === "select" && !ui.card && !ui.guide && !readOnly && (
        <div className="bc-ec-empty" role="status">
          <p>Start with a part.</p>
          <p className="bc-note">Place parts, join their pins with wires, then push the schematic to a PCB.</p>
          <Button
            variant="primary"
            icon="pcb"
            label="Build a board step by step"
            title="Answer a few questions and get a circuit, a board and the files to order it"
            onClick={() => startGuide(design)}
          />
          <Button icon="chip" label="Components" shortcut="P" onClick={() => eui.set({ card: "components" })} />
          {onSample && <Button icon="folder" label="Open the sample board" onClick={() => onSample()} />}
          {onSample && <Button icon="folder" label="Open a board made from blocks" onClick={() => onSample("robot-blocks")} />}
          <Button
            icon="chip"
            label="Start a shield or HAT"
            title="A board that plugs into an Arduino Uno or a Raspberry Pi"
            onClick={() => eui.set({ card: "standard" })}
          />
          <Button icon="folder" label="Open a KiCad or Eagle project" onClick={() => eui.set({ card: "open" })} />
          <a className="bc-note" href={GUIDE_URL} target="_blank" rel="noreferrer">
            Read the electronics guide
          </a>
        </div>
      )}

      {ui.guide && !readOnly && (
        <Suspense fallback={null}>
          <GuidePath design={design} edit={edit} go={go} />
        </Suspense>
      )}
      {ui.card === "changes" && !readOnly && (
        <ChangeCard
          design={design}
          edit={edit}
          onDone={(applied) => {
            // A board made for the first time has parts and no tracks: the card with Lay it out is the next step (#934).
            eui.set({ card: null });
            if (applied && view === "schematic") go("pcb");
            if (applied && !design.board && !readOnly) eui.set({ card: "autoroute" });
          }}
        />
      )}
      {ui.card === "open" && !readOnly && (
        <Suspense fallback={null}>
          <OpenProject
            replaces={design.parts.length > 0 || !!design.board}
            onClose={() => eui.set({ card: null })}
            onOpen={(opened) => {
              edit(() => opened, "Open a project");
              eui.set({ card: null, sheet: null, selected: [], net: null, spot: null, unrouted: null });
              // Once the new sheet is drawn, bring it all into view.
              setTimeout(() => eactions.current?.fit(), 50);
            }}
          />
        </Suspense>
      )}
      {ui.card === "find" && (
        <Suspense fallback={null}>
          <FindCard design={design} view={view} onClose={() => eui.set({ card: null })} />
        </Suspense>
      )}
      {ui.card === "calc" && (
        <Suspense fallback={null}>
          <Calculators design={design} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />
        </Suspense>
      )}
      {ui.card === "script" && (
        <Suspense fallback={null}>
          <Script design={design} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />
        </Suspense>
      )}
      {/* Components opens on the PCB too; a part placed there goes on the schematic as well. */}
      {ui.card === "components" && !readOnly && (
        <Suspense fallback={null}>
          <ComponentsCard onClose={() => eui.set({ card: null })} design={design} edit={edit} {...(call ? { call } : {})} />
        </Suspense>
      )}
      {view === "schematic" && (
        <Suspense fallback={null}>
          {ui.card === "checks" && <ChecksCard design={design} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />}
          {ui.card === "table" && <PartsTable design={design} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />}
          {ui.card === "sim" && <Simulate design={design} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />}
          {ui.card === "standard" && !readOnly && (
            <StartStandard
              design={design}
              edit={edit}
              onClose={() => eui.set({ card: null })}
              onBoard={() => {
                eui.set({ card: null });
                go("pcb");
              }}
              {...(onSample && !design.parts.length ? { onSample } : {})}
            />
          )}
          {ui.card === "export" && <ExportSchematic design={design} sheet={sheet} name={name || "Schematic"} onClose={() => eui.set({ card: null })} />}
        </Suspense>
      )}
      {view === "pcb" && design.board && (
        <Suspense fallback={null}>
          {ui.card === "checks" && <BoardChecks design={design} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />}
          {ui.card === "autoroute" && <AutoRoute design={design} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />}
          {ui.card === "table" && <PartsTable design={design} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: "order" })} />}
          {ui.card === "order" && (
            <OrderBoard
              design={design}
              name={name || "Board"}
              onClose={() => eui.set({ card: null })}
              onParts={() => eui.set({ card: "table" })}
              onTest={() => eui.set({ card: "test" })}
            />
          )}
          {ui.card === "silk" && <Silkscreen design={design} name={name || "Board"} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />}
          {ui.card === "test" && <TestBoard design={design} name={name || "Board"} edit={edit} readOnly={readOnly} onClose={() => eui.set({ card: null })} />}
          {ui.card === "board" && (
            <BoardSetup
              design={design}
              edit={edit}
              readOnly={readOnly}
              sketches={sketches}
              model={model}
              inModel={inModel}
              onAddBoard={onAddBoard}
              onClose={() => eui.set({ card: null })}
            />
          )}
        </Suspense>
      )}

      {ask && (
        <form
          className="bc-ec-ask"
          style={{ left: ask.screen[0], top: ask.screen[1] }}
          onSubmit={(e) => {
            e.preventDefault();
            commitLabel(edit, sheet.id, ask, text);
            setAsk(null);
          }}
        >
          <input
            className="bc-text"
            aria-label={ask.group ? "Group name" : ask.note ? "Note text" : ask.bus ? "Bus name" : "Net name"}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => setAsk(null)}
            placeholder={ask.group ? "Group name" : ask.note ? "Note" : ask.bus ? "Bus name, such as D[0..7]" : "Net name"}
          />
        </form>
      )}

      <div className="bc-ec-status" role="status" aria-label="Electronics status">
        {view === "schematic" ? (
          <>
            <button
              type="button"
              className={cx("bc-ec-pill", loose ? "bc-warn" : "bc-ok")}
              data-tip="Open the rules check (E)"
              onClick={() => eui.set({ card: "checks" })}
            >
              {loose
                ? `${loose} ${loose === 1 ? "pin or wire end is" : "pins or wire ends are"} not connected`
                : design.parts.length
                  ? "Everything is connected"
                  : "Nothing placed yet"}
            </button>
            {design.board && (
              <Suspense fallback={null}>
                <ReadyMeter design={design} />
              </Suspense>
            )}
            {behind > 0 && !readOnly && (
              <button type="button" className="bc-ec-pill bc-warn" onClick={() => eui.set({ card: "changes" })}>
                PCB is {behind} {behind === 1 ? "change" : "changes"} behind
              </button>
            )}
            <span className="bc-ec-status-far">
              {ui.said
                ? ui.said
                : sheet.use?.master
                  ? `This sheet follows ${design.sheets.find((s) => s.id === sheet.use!.master)?.name ?? "its first use"}. Change that sheet and this one changes with it.`
                  : ui.schTool === "place" && (ui.placing || ui.placingBlock)
                    ? `Placing ${ui.placing?.name ?? ui.placingBlock!.built.spec.name}. Click to place, Esc to stop.`
                    : ui.schTool === "wire"
                      ? "Click a pin to start a wire, click again to turn or finish."
                      : ui.schTool === "bus"
                        ? "Click to draw a bus, double-click to finish. Click a bus to take a wire off it."
                        : ui.schTool === "text"
                          ? "Click where the note goes."
                          : ui.schTool === "line" || ui.schTool === "rect" || ui.schTool === "circle"
                            ? `Click to start the ${ui.schTool === "rect" ? "box" : ui.schTool}, click again to finish it.`
                            : ui.net
                              ? `Net ${ui.net}`
                              : ""}
            </span>
            <GridButton view="schematic" />
          </>
        ) : (
          <>
            <button
              type="button"
              className={cx("bc-ec-pill", left ? "bc-warn" : "bc-ok")}
              data-tip="Open the board check (E)"
              disabled={!design.board}
              onClick={() => eui.set({ card: "checks" })}
            >
              {left ? `${left} ${left === 1 ? "connection" : "connections"} left to route` : design.board ? "Every connection is routed" : "No board yet"}
            </button>
            {design.board && (
              <Suspense fallback={null}>
                <ReadyMeter design={design} />
              </Suspense>
            )}
            {behind > 0 && !readOnly && (
              <button type="button" className="bc-ec-pill bc-warn" onClick={() => eui.set({ card: "changes" })}>
                {behind} {behind === 1 ? "change" : "changes"} from the schematic
              </button>
            )}
            <span className="bc-ec-status-far">{size ? `Board ${size.w} × ${size.h} mm` : ""}</span>
            <GridButton view="pcb" />
          </>
        )}
      </div>
    </div>
  );
}

/** The right-hand card: the picked part's value, package and part numbers, or a summary of the design. */
export function ElectronicsProps({ design: saved, edit, readOnly }: { design: ElectronicsDesign | undefined; edit: EEdit; readOnly?: boolean }) {
  const ui = useEui();
  const ids = useId();
  const design = saved ?? emptyDesign();
  const nl = useMemo(() => netlist(design), [design]);
  // A symbol's id on the schematic, a part's own id on the board.
  const partId =
    design.sheets.flatMap((s) => s.symbols).find((y) => ui.selected.includes(y.id))?.part ?? design.parts.find((p) => ui.selected.includes(p.id))?.id;
  // A whole group picked on the schematic, and nothing else (#766).
  const openSheet = design.sheets.find((x) => x.id === ui.sheet) ?? design.sheets[0];
  const picked = new Set(ui.selected);
  const group =
    ui.view !== "pcb" && ui.selected.length && !ui.inGroup
      ? openSheet?.groups?.find((g) => g.members.length === picked.size && g.members.every((m) => picked.has(m)))
      : undefined;
  if (group && openSheet)
    return (
      <Suspense fallback={null}>
        <GroupProps design={design} sheet={openSheet.id} group={group} edit={edit} readOnly={readOnly} />
      </Suspense>
    );
  const part = ui.selected.length === 1 ? design.parts.find((p) => p.id === partId) : undefined;
  const def = part && design.defs[part.def];
  if (part && def) {
    const at = design.board?.placements.find((p) => p.part === part.id);
    const power = isPower(design, part);
    const set = (change: Parameters<typeof changePart>[2], label: string) =>
      edit((d) => changePart(d, part.id, change), label, `ec-part-${part.id}-${Object.keys(change).join()}`);
    return (
      <PropsPanel
        sections={[
          {
            id: "ec-part",
            title: power ? def.name : `${part.ref} · ${def.name}`,
            content: (
              <>
                <label className="bc-field-label" htmlFor={`${ids}v`}>
                  {power ? "Net" : "Value"}
                </label>
                <input
                  id={`${ids}v`}
                  className="bc-text"
                  value={part.value}
                  disabled={readOnly}
                  onChange={(e) => set({ value: e.target.value }, "Change the value")}
                  onBlur={(e) => {
                    // Shorthand is read when you leave the field: 4k7 becomes 4.7 kΩ.
                    const tidy = power ? e.target.value : tidyValue(e.target.value, def.prefix);
                    if (tidy !== part.value) set({ value: tidy }, "Change the value");
                  }}
                />
                {!power && (
                  <>
                    <label className="bc-field-label" htmlFor={`${ids}r`}>
                      Reference
                    </label>
                    <input
                      id={`${ids}r`}
                      className="bc-text"
                      defaultValue={part.ref}
                      key={part.ref}
                      disabled={readOnly}
                      onBlur={(e) => e.target.value !== part.ref && set({ ref: e.target.value }, "Change the reference")}
                    />
                    <label className="bc-field-label" htmlFor={`${ids}p`}>
                      Package
                    </label>
                    <select
                      id={`${ids}p`}
                      className="bc-select"
                      value={part.pkg}
                      disabled={readOnly || def.packages.length < 2}
                      onChange={(e) => set({ pkg: Number(e.target.value) }, "Change the package")}
                    >
                      {def.packages.map((p, i) => (
                        <option key={i} value={i}>
                          {p.footprint.name}
                        </option>
                      ))}
                      {def.packages.length === 0 && <option value={0}>No footprint</option>}
                    </select>
                    {def.packages.length > 0 && (
                      <Suspense fallback={null}>
                        <PartPreview def={def} pkg={part.pkg} />
                      </Suspense>
                    )}
                    <label className="bc-field-label" htmlFor={`${ids}l`}>
                      LCSC part number
                    </label>
                    <input
                      id={`${ids}l`}
                      className="bc-text"
                      value={part.supplier?.lcsc ?? def.supplier?.lcsc ?? ""}
                      placeholder="C25804"
                      disabled={readOnly}
                      onChange={(e) => set({ supplier: { ...part.supplier, lcsc: e.target.value.trim() || undefined } }, "Change the part number")}
                    />
                    <label className="bc-field-label" htmlFor={`${ids}m`}>
                      Maker's part number
                    </label>
                    <input
                      id={`${ids}m`}
                      className="bc-text"
                      value={part.supplier?.mpn ?? def.supplier?.mpn ?? ""}
                      disabled={readOnly}
                      onChange={(e) => set({ supplier: { ...part.supplier, mpn: e.target.value.trim() || undefined } }, "Change the part number")}
                    />
                    <label className="bc-ec-fitted">
                      <input
                        type="checkbox"
                        checked={part.fitted !== false}
                        disabled={readOnly}
                        onChange={(e) => set({ fitted: e.target.checked ? undefined : false }, e.target.checked ? "Fit the part" : "Leave the part off")}
                      />
                      Fitted
                    </label>
                    {part.fitted === false && (
                      <p className="bc-note">Stays on the schematic and the board, but is left off the parts list and assembly files.</p>
                    )}
                    {at && ui.view !== "pcb" && (
                      <dl className="bc-facts">
                        <dt>On the board</dt>
                        <dd>
                          X {at.x} mm, Y {at.y} mm, {at.rot}°, {at.side} side
                        </dd>
                      </dl>
                    )}
                    {ui.view === "pcb" && (
                      <Suspense fallback={null}>
                        <BoardProps design={design} edit={edit} readOnly={readOnly} part={part.id} selected={ui.selected} />
                      </Suspense>
                    )}
                  </>
                )}
                {power && part.value && (
                  <Suspense fallback={null}>
                    <NetProps design={design} edit={edit} net={part.value} readOnly={readOnly} />
                  </Suspense>
                )}
                {def.source && (
                  <p className="bc-note">
                    From {def.source.library} · {def.source.licence}
                  </p>
                )}
              </>
            ),
          },
          ...(power
            ? []
            : [
                {
                  id: "ec-pins",
                  title: "Pins",
                  content: (
                    <Suspense fallback={null}>
                      <PinNets part={part} def={def} nl={nl} edit={edit} readOnly={readOnly} />
                    </Suspense>
                  ),
                },
              ]),
        ]}
      />
    );
  }
  const size = design.board ? boardSize(design.board) : null;
  // A wire or a label on the schematic: the net it is on.
  const one = ui.view !== "pcb" && ui.selected.length === 1 ? ui.selected[0] : undefined;
  let net: string | undefined;
  for (const sh of one ? design.sheets : []) {
    const w = sh.wires.find((x) => x.id === one);
    const l = sh.labels.find((x) => x.id === one);
    net = w ? (netAt(nl, sh.id, w.a) ?? netAt(nl, sh.id, w.b)) : l && (netAt(nl, sh.id, [l.x, l.y]) ?? l.name);
    if (net) break;
  }
  return (
    <PropsPanel
      sections={[
        {
          id: "ec-design",
          title: ui.selected.length > 1 ? `${ui.selected.length} selected` : "Electronics",
          content: (
            <>
              {ui.view === "pcb" && ui.selected.length > 0 ? (
                <Suspense fallback={null}>
                  <BoardProps design={design} edit={edit} readOnly={readOnly} selected={ui.selected} />
                </Suspense>
              ) : net ? (
                <Suspense fallback={null}>
                  <NetProps design={design} edit={edit} net={net} readOnly={readOnly} />
                </Suspense>
              ) : (
                <p className="bc-note">{ui.selected.length > 1 ? "Drag to move them together." : "Select a part to see its value, package and pins."}</p>
              )}
              <dl className="bc-facts">
                <dt>Parts</dt>
                <dd>{realParts(design).length}</dd>
                <dt>Nets</dt>
                <dd>{nl.nets.length}</dd>
                <dt>Board</dt>
                <dd>{size ? `${size.w} × ${size.h} mm, 2 layers` : "None yet"}</dd>
              </dl>
            </>
          ),
        },
      ]}
    />
  );
}
