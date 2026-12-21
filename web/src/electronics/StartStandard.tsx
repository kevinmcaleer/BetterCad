import type { ElectronicsDesign } from "@bettercad/electronics";
import { standardOf } from "@bettercad/electronics/standards";
import { Button, ESC, FeaturePanel, PanelNote, useEscape } from "@bettercad/ui";
import type { EEdit } from "./actions";
import PlugsInto, { type PartLookup } from "./PlugsInto";

/**
 * Start a shield or HAT (#957): the same "What does it plug into?" choice as Board setup, offered on an empty
 * schematic so a board built to a standard starts that way. `onBoard` goes to the PCB view.
 */
export default function StartStandard({
  design,
  edit,
  onClose,
  onBoard,
  onSample,
  parts,
}: {
  design: ElectronicsDesign;
  edit: EEdit;
  onClose: () => void;
  onBoard: () => void;
  /** Opens a finished sample in place of the empty model. */
  onSample?: (id: string) => void;
  parts?: PartLookup;
}) {
  useEscape(true, onClose, ESC.panel);
  const std = standardOf(design.board);
  return (
    <FeaturePanel
      title="Start a shield or HAT"
      icon="chip"
      className="bc-ec-card bc-ec-setup"
      cancel={{ label: "Close", title: "Close (Esc)", onClick: onClose }}
    >
      <PanelNote>Pick what your board plugs into. It gets the right outline, connector and mounting holes, locked in place.</PanelNote>
      <PlugsInto design={design} edit={edit} parts={parts} />
      {!std && onSample && (
        <>
          <PanelNote>Or open a finished one to look round.</PanelNote>
          <Button icon="folder" label="Open a motor shield for an Uno" onClick={() => onSample("motor-shield")} />
          <Button icon="folder" label="Open a robot HAT for a Pi" onClick={() => onSample("robot-hat")} />
        </>
      )}
      {std && (
        <>
          <PanelNote>Next, add circuit blocks to the schematic, or look at the board.</PanelNote>
          <Button variant="primary" icon="pcb" label="See the board" onClick={onBoard} />
        </>
      )}
    </FeaturePanel>
  );
}
