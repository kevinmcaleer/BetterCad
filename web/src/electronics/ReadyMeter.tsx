import { useMemo } from "react";
import type { ElectronicsDesign } from "@bettercad/electronics";
import { causes } from "@bettercad/electronics/checkGroups";
import { check } from "@bettercad/electronics/erc";
import { cx } from "@bettercad/ui";
import { showView } from "./actions";
import { useBoardCheck } from "./boardCheck";
import { eui } from "./ui";

/** Where a design stands before it is ordered (#941): causes left in the schematic's rules and the board's check. */
export function useReady(design: ElectronicsDesign) {
  const rules = useMemo(() => causes(check(design)), [design]);
  const { results } = useBoardCheck(design);
  const board = useMemo(() => (results ? causes(results) : null), [results]);
  return { rules, board, errors: rules.errors + (board?.errors ?? 0), warnings: rules.warnings + (board?.warnings ?? 0) };
}

const things = (n: number) => `${n} ${n === 1 ? "thing" : "things"}`;

/**
 * One reading of where the board stands: Ready to order, or how many things there are to fix. It counts causes, not
 * results, so a board that is not routed is one thing. Click it for the check that has the first thing to fix, or
 * for the order card when it is ready. Shown once there is a board.
 */
export default function ReadyMeter({ design, inCard, onGo }: { design: ElectronicsDesign; inCard?: boolean; onGo?: () => void }) {
  const ready = useReady(design);
  if (!design.board) return null;
  const text = !ready.board
    ? "Checking the board"
    : ready.errors
      ? `${things(ready.errors)} to fix before you order`
      : ready.warnings
        ? `Ready to order, ${things(ready.warnings)} to look at`
        : "Ready to order";
  const go = () => {
    onGo?.();
    if (ready.board && !ready.errors && !ready.warnings) return eui.set({ card: "order" });
    // The schematic's rules first: the board follows the schematic.
    showView(ready.rules.errors || (!ready.board?.errors && ready.rules.warnings) ? "schematic" : "pcb", design);
    eui.set({ card: "checks" });
  };
  const fine = !!ready.board && !ready.errors;
  if (inCard && fine && !ready.warnings)
    return (
      <p className="bc-ec-ready bc-ok" role="status" aria-label="Ready to order">
        {text}. Both checks are clean.
      </p>
    );
  return (
    <button
      type="button"
      className={cx(inCard ? "bc-ec-ready" : "bc-ec-pill", fine ? "bc-ok" : "bc-warn")}
      data-tip={fine && !ready.warnings ? "Open the order card" : "Open the check with the first thing to fix"}
      aria-label={`Ready to order: ${text}`}
      onClick={go}
    >
      {text}
    </button>
  );
}
