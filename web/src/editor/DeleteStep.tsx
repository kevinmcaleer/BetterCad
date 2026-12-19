import { Button, Dialog } from "@bettercad/ui";
import { dependents, usedByText, type ModelDoc } from "../state/document";
import { formatCombo } from "../state/commands";
import { modelRemoval, stepsRemoval } from "@bettercad/kernel/insert-model";
import { laterText, stepsAfter } from "./DeleteStepDialog";

export interface DeleteStepDialogProps {
  doc: ModelDoc;
  id: string;
  onCancel: () => void;
  /** Deletes the step, and with `all` every step that needs it. */
  onDelete: (all: boolean) => void;
}

const list = (names: string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Asks before a step that isn't the last one goes, since everything after it rebuilds without it. */
export function DeleteStepDialog({ doc, id, onCancel, onDelete }: DeleteStepDialogProps) {
  const f = doc.features.find((x) => x.id === id);
  // An inserted model's joints always go with it (#480), so only the steps that use its bodies are a choice.
  const model = f?.type === "model";
  const deps = model ? modelRemoval(doc, id).uses : dependents(doc, id);
  const later = stepsAfter(doc, id);
  const undo = formatCombo("mod+z");
  return (
    <Dialog
      open
      title={`${model ? "Remove" : "Delete"} ${f?.name ?? "this step"}`}
      icon="trash"
      onCancel={onCancel}
      footer={
        <>
          <Button kind="cancel" label="Cancel" onClick={onCancel} />
          {deps.length ? (
            <>
              <Button label="Delete just this one" onClick={() => onDelete(false)} />
              <Button variant="danger" label={`Delete all ${deps.length + 1}`} onClick={() => onDelete(true)} />
            </>
          ) : (
            <Button variant="danger" label="Delete" onClick={() => onDelete(false)} />
          )}
        </>
      }
    >
      {deps.length ? (
        <>
          <p>{model ? `${f!.name} is used by ${list(deps.map((d) => d.name))}` : usedByText(doc, id)}.</p>
          <p className="bc-note">Delete them too, or keep them and fix them afterwards. {undo} undoes either.</p>
        </>
      ) : (
        <>
          <p>
            {laterText(later, ["comes", "come"])} after {f?.name ?? "it"}. {later === 1 ? "It rebuilds" : "They rebuild"} without it, and any that use its faces
            or edges may break.
          </p>
          <p className="bc-note">{undo} brings it back.</p>
        </>
      )}
    </Dialog>
  );
}

export interface DeleteStepsDialogProps {
  doc: ModelDoc;
  ids: string[];
  /** Deleting everything after this step: the title names it. */
  after?: string;
  onCancel: () => void;
  /** Deletes the steps, and with `all` every later step that needs them. */
  onDelete: (all: boolean) => void;
}

/** "Base, Cavity, Lid and 4 more": the first few names, then a count. */
const some = (names: string[], max = 4) => (names.length <= max ? list(names) : `${names.slice(0, max - 1).join(", ")} and ${names.length - max + 1} more`);

/** Asks before several steps go at once: the ones picked on the timeline, or everything after a step. */
export function DeleteStepsDialog({ doc, ids, after, onCancel, onDelete }: DeleteStepsDialogProps) {
  const chosen = doc.features.filter((f) => ids.includes(f.id));
  const { ties, uses } = stepsRemoval(doc, ids);
  const n = chosen.length + ties.length;
  const last = doc.features.findIndex((f) => f.id === chosen.at(-1)?.id);
  const later = last < 0 ? 0 : doc.features.slice(last + 1).filter((f) => !ties.includes(f)).length;
  const undo = formatCombo("mod+z");
  const from = after ? doc.features.find((f) => f.id === after)?.name : undefined;
  return (
    <Dialog
      open
      title={from ? `Delete everything after ${from}` : `Delete ${n} steps`}
      icon="trash"
      onCancel={onCancel}
      footer={
        <>
          <Button kind="cancel" label="Cancel" onClick={onCancel} />
          {uses.length ? (
            <>
              <Button label={`Delete just these ${n}`} onClick={() => onDelete(false)} />
              <Button variant="danger" label={`Delete all ${n + uses.length}`} onClick={() => onDelete(true)} />
            </>
          ) : (
            <Button variant="danger" label={`Delete ${n} ${n === 1 ? "step" : "steps"}`} onClick={() => onDelete(false)} />
          )}
        </>
      }
    >
      <p>
        {from ? `${n === 1 ? "This step goes" : `These ${n} steps go`}: ` : "You picked "}
        {some(chosen.map((f) => f.name))}
        {ties.length ? `, with ${some(ties.map((f) => f.name))}, which ${ties.length === 1 ? "needs" : "need"} an inserted model` : ""}.
      </p>
      {uses.length ? (
        <>
          <p>
            {some(uses.map((f) => f.name))} {uses.length === 1 ? "uses" : "use"} them.
          </p>
          <p className="bc-note">Delete them too, or keep them and fix them afterwards. {undo} undoes either.</p>
        </>
      ) : later ? (
        <>
          <p>
            {laterText(later, ["comes", "come"])} after them. {later === 1 ? "It rebuilds" : "They rebuild"} without them, and any that use their faces or edges
            may break.
          </p>
          <p className="bc-note">{undo} brings them back.</p>
        </>
      ) : (
        <p className="bc-note">{undo} brings them back.</p>
      )}
    </Dialog>
  );
}
