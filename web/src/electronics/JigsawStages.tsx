import type { ElectronicsDesign } from "@bettercad/electronics";
import { Button, cx } from "@bettercad/ui";
import { showPieces, showView } from "./actions";
import { eui, type EView } from "./ui";
import { useEui } from "./useEui";

const STAGES: { id: "pieces" | EView | null; label: string; key: string; tip: string }[] = [
  { id: "pieces", label: "Pieces", key: "0", tip: "Pick the pieces your robot needs" },
  { id: "schematic", label: "Schematic", key: "1", tip: "The circuit your pieces make" },
  { id: "pcb", label: "PCB", key: "2", tip: "Lay the board out" },
  { id: null, label: "3D", key: "3", tip: "See the finished board" },
];

/**
 * Jigsaw's four stages and Order the board (#1085), on the top row on every stage, the 3D view included. On a phone
 * the top row has no room, so `floating` draws the stages over the 3D view, where the electronics views put theirs.
 */
export function JigsawStages({
  design,
  floating = false,
  inModel = true,
  onAddBoard,
}: {
  design: ElectronicsDesign | undefined;
  floating?: boolean;
  /** The model has its Board step, so the board stands in 3D; and how to add the step when it has not. */
  inModel?: boolean;
  onAddBoard?: (() => void) | undefined;
}) {
  const ui = useEui();
  const on = (id: "pieces" | EView | null) => (id === "pieces" ? ui.pieces : ui.view === id && !ui.pieces);
  const go = (id: "pieces" | EView | null) => {
    if (id === "pieces") return showPieces(design);
    // The 3D stage shows the board, so a board that is not in the model yet goes in on the way there.
    if (id === null && design?.board && !inModel) onAddBoard?.();
    showView(id, design);
  };
  const order = () => {
    showView("pcb", design);
    eui.set({ card: "order" });
  };
  return (
    <>
      <span className={floating ? "bc-ec-switch bc-jg-float" : "bc-jg-stages"} role="tablist" aria-label="Stages">
        {STAGES.map((s) => (
          <button
            key={s.label}
            type="button"
            role="tab"
            aria-selected={on(s.id)}
            className={floating ? cx("bc-ec-switch-item", on(s.id) && "bc-on") : "bc-tab"}
            data-tip={floating ? undefined : `${s.tip} (${s.key})`}
            onClick={() => go(s.id)}
          >
            {s.label}
          </button>
        ))}
      </span>
      {!floating && (
        <Button
          size="dense"
          icon="download"
          label="Order the board"
          title={
            design?.board
              ? "Gerber and drill files, a parts list and a pick and place list for a board house"
              : "Make the board first: add your pieces, then press Push to PCB"
          }
          disabled={!design?.board}
          on={ui.view === "pcb" && ui.card === "order"}
          onClick={order}
        />
      )}
    </>
  );
}
