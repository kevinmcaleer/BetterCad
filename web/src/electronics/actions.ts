import type { ElectronicsDesign } from "@bettercad/electronics";
import { eui, type EView } from "./ui";

/** A change to the design, as the history store takes it: one undo step, merged with its neighbours by `key`. */
export type EEdit = (change: (d: ElectronicsDesign) => ElectronicsDesign, label: string, key?: string) => void;

/**
 * What the open view can do right now. The view fills these in while it is mounted, so the ribbon, the compact bar,
 * the keyboard and the browser can all ask for the same thing without knowing which view is up.
 */
export interface EActions {
  fit(): void;
  rotate(): void;
  mirror(): void;
  /** Schematic only: flip top to bottom. */
  flip?(): void;
  remove(): void;
  /** Lists what the board needs to match the schematic, in the change card. */
  push(): void;
  selectAll(): void;
  /** The clipboard, and a copy set down beside the original: on a sheet, and on the board (#741). */
  copy?(): void;
  paste?(): void;
  duplicate?(): void;
  renumber?(): void;
  /** Schematic only: lay the sheet out the way a person would draw it (#1000). */
  tidy?(): void;
  /** Gather the selection into a named group, or take the picked groups apart (#766). On the board, pick the whole group (#774). */
  group?(): void;
  ungroup?(): void;
  /** The ribbon's Group button: take apart a selection that is only whole groups, else group it. */
  groupToggle?(): void;
  /** Makes the picked labels sheet pins, or plain labels again when they all are (#757). */
  port?(): void;
  /** Folds the picked blocks to boxes, or opens them again when they all are (#775). */
  fold?(): void;
  /** Board only: swap the copper layer (dropping a via when a track is on the go), and lock the picked parts. */
  layer?(): void;
  lock?(): void;
  /** Board only: choose a picture file for the silkscreen. */
  picture?(): void;
  /** Board only: take every track and via off, as one step, so Autoroute can run again. */
  clearRoutes?(): void;
  /** Board only: bend the track being laid the other way. */
  bend?(): void;
}
export const eactions: { current: EActions | null } = { current: null };

/** The design that is open, for a tool that has to look at it before it runs. */
export const edesign: { current: ElectronicsDesign | undefined } = { current: undefined };

/** The names of the guided path's steps (#944), in order. */
export const GUIDE_STEPS = ["What you are making", "Your circuit", "Board shape", "Lay it out", "Check", "Order"];

/** The few tools each step of the guided path needs; the rest wait behind Show all tools. */
export const GUIDE_TOOLS: string[][] = [
  ["guide", "components", "fit"],
  ["guide", "components", "checks", "tidy", "fit"],
  ["guide", "board", "fit", "measure"],
  ["guide", "autoroute", "clearRoutes", "fit"],
  ["guide", "checks", "autoroute", "fit", "measure"],
  ["guide", "order", "checks", "fit"],
];

/**
 * Starts the guided Build a board path, or picks it up where the design has got to: the questions on an empty
 * schematic, the circuit once there are parts, laying out once there is a board.
 */
export function startGuide(d: ElectronicsDesign | undefined = edesign.current): void {
  const step = !d?.parts.length ? 0 : !d.board ? 1 : 3;
  showView(step > 1 ? "pcb" : "schematic", d);
  eui.set({ guide: { step, answers: null, built: false, tools: false }, card: null });
}

/** Opens a view, or goes back to the model. The selection is carried across: a part stays picked in every view. */
export function showView(to: EView | null, d?: ElectronicsDesign): void {
  const ui = eui.get();
  if (ui.view === to && !ui.pieces) return;
  let selected = ui.selected;
  if (d && to && ui.view) {
    const sheet = d.sheets.find((s) => s.id === ui.sheet) ?? d.sheets[0];
    if (to === "pcb") {
      // Symbols become their parts.
      const partOf = new Map(d.sheets.flatMap((s) => s.symbols.map((y) => [y.id, y.part] as const)));
      selected = [...new Set(selected.flatMap((id) => (partOf.has(id) ? [partOf.get(id)!] : [])))];
    } else {
      const parts = new Set(selected);
      const here = sheet?.symbols.filter((y) => parts.has(y.part)).map((y) => y.id) ?? [];
      // A part on another sheet: go to the first sheet that has it.
      const other = here.length ? undefined : d.sheets.find((s) => s.symbols.some((y) => parts.has(y.part)));
      selected = other ? other.symbols.filter((y) => parts.has(y.part)).map((y) => y.id) : here;
      if (other) eui.set({ sheet: other.id });
    }
  }
  eui.set({
    view: to,
    pieces: false,
    ...(to ? { last: to } : {}),
    selected: to ? selected : [],
    placing: null,
    placingBlock: null,
    schTool: "select",
    pcbTool: "select",
    card: null,
    spot: null,
    focus: selected.length ? ui.focus + 1 : ui.focus,
  });
}

/** Opens the Pieces stage (#1081): the schematic, read as pieces that give and get. */
export function showPieces(d?: ElectronicsDesign): void {
  showView("schematic", d);
  eui.set({ pieces: true, selected: [], inGroup: null });
}
