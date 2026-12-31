import { useEffect, useMemo, useState } from "react";
import { netlist, type ElectronicsDesign, type LibraryPack } from "@bettercad/electronics";
import { ampsText } from "@bettercad/electronics/amps";
import { CATEGORIES, categoryOf, type BlockSpec, type Category } from "@bettercad/electronics/blocks";
import { joinAll, joinPoint } from "@bettercad/electronics/connect";
import { STARTER_BLOCKS } from "@bettercad/electronics/library/blocks";
import { piecesOf, pinsOf, railsOf, removePiece, toDo, type Piece, type PieceLine, type ToDo } from "@bettercad/electronics/pieces";
import { Button, cx } from "@bettercad/ui";
import { MODULES, runElectronicsTool } from "../ai/electronicsTools";
import { newDoc } from "../state/document";
import { startGuide, type EEdit } from "./actions";
import { KIND_TEXT } from "./pointKinds";
import { loadStarter } from "./starter";
import { eui, type EView } from "./ui";
import "./pieces.css";

type Shelf = "all" | Category;
const SHELVES: { id: Shelf; label: string }[] = [{ id: "all", label: "All" }, ...CATEGORIES];
const NO_WAY = "I found no clear way for a wire. Open the schematic and move the two closer, then try again.";

/** What a line is joined to, or why it is not, in a few words. */
const noteOf = (l: PieceLine): string => {
  if (l.state === "open") return "Not joined";
  // A load is where your motor or servo plugs in: it leaves the board, so it is never spare.
  if (l.state === "free") return l.kind === "load" ? "Off the board" : "Spare";
  return l.state === "over" ? `${l.to || "Joined"}, asked for too much` : l.to;
};

function Lines({ title, lines }: { title: string; lines: PieceLine[] }) {
  // Ground joins by name on every piece, so it says nothing here.
  const shown = lines.filter((l) => l.kind !== "ground");
  if (!shown.length) return null;
  return (
    <>
      <h4 className="bc-pc-side">{title}</h4>
      <ul className="bc-pc-lines">
        {shown.map((l) => (
          <li key={l.id} className={cx("bc-pc-line", title === "Gives" && "bc-pc-give", (l.state === "open" || l.state === "over") && "bc-pc-owed")}>
            <span className="bc-pc-line-name">
              {l.name}
              <span className="bc-pc-line-what">{l.what || KIND_TEXT[l.kind]}</span>
            </span>
            <span className="bc-pc-line-to">{noteOf(l)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The Pieces stage (#1081): the circuit as pieces that give and get. Each block and the microcontroller is a card;
 * the shelf adds pieces, Left to do says what is still owed with a fix where there is one, and the pins and supplies
 * are added up. The schematic underneath is the design: every button here is an edit of it.
 */
export default function Pieces({
  design,
  edit,
  readOnly,
  onView,
  onDescribe,
  onSample,
}: {
  design: ElectronicsDesign;
  edit: EEdit;
  readOnly?: boolean | undefined;
  onView: (v: EView | null) => void;
  /** Opens Ask AI with these words in its box (#1094). */
  onDescribe?: ((text: string) => void) | undefined;
  /** Opens the robot board made from pieces, to look round a finished one (#1092). */
  onSample?: (() => void) | undefined;
}) {
  const nl = useMemo(() => netlist(design), [design]);
  const pieces = useMemo(() => piecesOf(design, nl), [design, nl]);
  const left = useMemo(() => toDo(design, pieces, STARTER_BLOCKS, nl), [design, pieces, nl]);
  const rails = useMemo(() => railsOf(design, nl), [design, nl]);
  const pins = useMemo(() => pinsOf(pieces, design), [pieces, design]);
  const [coded, setCoded] = useState("");
  /** Code out (#1089): the generator is its own chunk, loaded when a file is asked for. */
  const code = async (file: "pins" | "main") => {
    const { codeOut } = await import("@bettercad/electronics/codeOut");
    const out = codeOut(design, {}, nl);
    if (out.why) return setCoded(out.why);
    saveText(file === "pins" ? "pins.py" : "main.py", out[file]);
    const n = out.count;
    setCoded(
      file === "pins"
        ? `Saved pins.py with ${n} ${n === 1 ? "pin" : "pins"} by name.${out.left.length ? ` ${out.left.length} not on a pin yet: ${out.left.slice(0, 3).join(", ")}.` : ""}`
        : "Saved main.py. Put it on the microcontroller with pins.py, in Thonny, and run it.",
    );
  };
  const [shelf, setShelf] = useState<Shelf>("all");
  const [pack, setPack] = useState<LibraryPack | null>(null);
  const [said, setSaid] = useState("");
  const [wish, setWish] = useState("");
  useEffect(() => {
    let live = true;
    loadStarter().then(
      (p) => live && setPack(p),
      () => live && setSaid("The parts library did not load, so pieces cannot be added. Check your connection and open Pieces again."),
    );
    return () => {
      live = false;
    };
  }, []);

  const hasModule = pieces.some((p) => p.kind === "module");
  const inPieces = new Set(pieces.map((p) => p.id));
  // Parts drawn by hand on the schematic belong to no piece: say so, so nothing seems to have gone.
  const blockParts = new Set(
    design.sheets.flatMap((s) => (s.groups ?? []).filter((g) => g.block).flatMap((g) => s.symbols.filter((y) => g.members.includes(y.id)).map((y) => y.part))),
  );
  const loose = design.parts.filter((p) => !design.defs[p.def]?.symbol.power && !blockParts.has(p.id) && !inPieces.has(p.id)).length;

  /** Runs one of Ask AI's own tools on the design, so a piece is placed exactly as the AI and the guided path place it. */
  const tool = (d: ElectronicsDesign, name: string, input: Record<string, unknown>): ElectronicsDesign => {
    const out = runElectronicsTool({ ...newDoc(), electronics: d }, name, input, pack);
    if (out.error || !out.doc.electronics) throw new Error(out.result);
    return out.doc.electronics;
  };
  const addModule = (id: string) => {
    try {
      const next = tool(design, "place_module", { module: id });
      edit(() => next, `Add ${MODULES[id]}`);
      setSaid(`Added ${MODULES[id]}.`);
    } catch (e) {
      setSaid((e as Error).message);
    }
  };
  const addBlock = (spec: Pick<BlockSpec, "id" | "name">) => {
    try {
      const placed = tool(design, "place_block", { block: spec.id });
      const sheet = placed.sheets[0]!;
      const group = sheet.groups?.[sheet.groups.length - 1];
      const joined = group ? joinAll(placed, sheet.id, group.id) : null;
      edit(() => joined?.design ?? placed, `Add ${spec.name}`);
      setSaid(joined?.joined.length ? `Added ${spec.name} and joined ${joined.joined.length} of its points.` : `Added ${spec.name}.`);
    } catch (e) {
      setSaid((e as Error).message);
    }
  };
  const fix = (t: ToDo) => {
    const r = joinAll(design, t.sheet, t.piece);
    if (!r.joined.length) return setSaid(r.left[0]?.why ?? NO_WAY);
    edit(() => r.design, "Join it for me");
    setSaid(`Joined ${r.joined.join(", ")}.`);
  };
  const joinTo = (t: ToDo, name: string, at: [number, number]) => {
    const next = t.at ? joinPoint(design, t.sheet, t.at, at) : design;
    if (next === design) return setSaid(NO_WAY);
    edit(() => next, `Join to ${name}`);
    setSaid(`Joined to ${name}.`);
  };

  const specs = STARTER_BLOCKS.filter((b) => shelf === "all" || categoryOf(b) === shelf);
  const modules = shelf === "all" || shelf === "control" ? Object.entries(MODULES) : [];
  const owed = left.filter((t) => t.fix !== "none").length;

  return (
    <section className="bc-pc" aria-label="Pieces">
      {!readOnly && (
        <div className="bc-pc-card bc-pc-shelf">
          {onDescribe && (
            <div className="bc-pc-wish">
              <label className="bc-pc-title" htmlFor="bc-pc-wish">
                Describe your robot
              </label>
              <textarea
                id="bc-pc-wish"
                className="bc-text bc-pc-wish-text"
                rows={3}
                value={wish}
                placeholder="Two 6 V DC motors, a LiPo battery and an ultrasonic range finder"
                onChange={(e) => setWish(e.target.value)}
              />
              <Button
                variant="primary"
                size="dense"
                icon="sparkle"
                label="Build it with AI"
                title="Ask AI picks the pieces, joins them, lays out the board and shows it in 3D. It tells you its plan first."
                onClick={() => onDescribe(wish.trim())}
              />
            </div>
          )}
          <h3 className="bc-pc-title">Add a piece</h3>
          <div className="bc-pc-chips" role="group" aria-label="Kind of piece">
            {SHELVES.map((s) => (
              <Button key={s.id} size="dense" label={s.label} on={shelf === s.id} onClick={() => setShelf(s.id)} />
            ))}
          </div>
          <ul className="bc-pc-list">
            {modules.map(([id, name]) => (
              <li key={id}>
                <button type="button" className="bc-pc-row" disabled={hasModule || !pack} onClick={() => addModule(id)}>
                  <span className="bc-pc-row-text">
                    <span className="bc-pc-row-name">{name}</span>
                    <span className="bc-pc-row-sum">
                      {hasModule ? "This board has its microcontroller." : "The brain: runs your program and shares out its pins."}
                    </span>
                  </span>
                  <span className="bc-pc-tag">Add</span>
                </button>
              </li>
            ))}
            {specs.map((b) => (
              <li key={b.id}>
                <button type="button" className="bc-pc-row" disabled={!pack} onClick={() => addBlock(b)}>
                  <span className="bc-pc-row-text">
                    <span className="bc-pc-row-name">{b.name}</span>
                    <span className="bc-pc-row-sum">{b.summary}</span>
                  </span>
                  <span className="bc-pc-tag">Add</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="bc-pc-table">
        {pieces.length === 0 && (
          <div className="bc-pc-card bc-pc-empty" role="status">
            <p className="bc-pc-title">Start with a microcontroller.</p>
            <p className="bc-note">Add a Raspberry Pi Pico, then the pieces your robot needs. Each piece says what it gets and what it gives.</p>
            {!readOnly && <Button variant="primary" label="Add a Raspberry Pi Pico 2" disabled={!pack} onClick={() => addModule("pico-2")} />}
            {!readOnly && <Button label="Build a board step by step" onClick={() => startGuide(design)} />}
            {onSample && <Button icon="folder" label="Open a robot made from pieces" onClick={onSample} />}
          </div>
        )}
        {pieces.map((p) => (
          <PieceCard
            key={p.id}
            piece={p}
            pins={pins}
            {...(!readOnly && p.kind === "block" ? { onRemove: () => edit((d) => removePiece(d, p.sheet, p.id), `Remove ${p.name}`) } : {})}
          />
        ))}
        {loose > 0 && (
          <p className="bc-note bc-pc-loose">
            {loose} {loose === 1 ? "part" : "parts"} on the schematic {loose === 1 ? "is" : "are"} not in a piece.{" "}
            <button type="button" className="bc-pc-link" onClick={() => onView("schematic")}>
              Show the schematic
            </button>
          </p>
        )}
      </div>

      <div className="bc-pc-side-col">
        <div className="bc-pc-card">
          <h3 className="bc-pc-title">Left to do</h3>
          {left.length === 0 && <p className="bc-note">{pieces.length ? "Nothing. Every piece has what it needs." : "Add a piece to begin."}</p>}
          <ul className="bc-pc-todo">
            {left.map((t, i) => (
              <li key={`${t.piece}${i}`} className="bc-pc-owe">
                <span>{t.text}</span>
                {!readOnly && t.fix === "auto" && <Button size="dense" variant="secondary" label="Join it for me" onClick={() => fix(t)} />}
                {!readOnly &&
                  t.fix === "choose" &&
                  t.choices.map((c) => (
                    <Button key={c.name} size="dense" variant="secondary" label={`Join to ${c.name}`} onClick={() => joinTo(t, c.name, c.at)} />
                  ))}
                {!readOnly &&
                  t.fix === "supply" &&
                  t.supplies.map((s) => (
                    <Button key={s.id} size="dense" variant="secondary" label={`Add ${s.name}`} disabled={!pack} onClick={() => addBlock(s)} />
                  ))}
              </li>
            ))}
          </ul>
          {pieces.length > 0 && owed === 0 && !readOnly && (
            <Button variant="primary" label={design.board ? "Update the board" : "Make the board"} onClick={() => eui.set({ card: "changes" })} />
          )}
          <p className="bc-note" role="status" aria-live="polite">
            {said}
          </p>
        </div>
        <div className="bc-pc-card">
          <h3 className="bc-pc-title">Power</h3>
          {rails.length === 0 && <p className="bc-note">Nothing draws from a supply yet.</p>}
          <ul className="bc-pc-facts">
            {rails.map((r) => (
              <li key={r.net} className={cx(r.over && "bc-pc-over")}>
                <span className="bc-pc-fact-name">{r.from.join(", ") || r.net}</span>
                <span>
                  {ampsText(r.asked)} asked{r.gives !== null ? ` of ${ampsText(r.gives)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="bc-pc-card">
          <h3 className="bc-pc-title">
            Pins
            {pins.total > 0 && (
              <span className="bc-pc-count">
                {pins.used.length} of {pins.total} used
              </span>
            )}
          </h3>
          {pins.used.length === 0 && <p className="bc-note">Add a piece and its pins are picked for you.</p>}
          <ul className="bc-pc-facts">
            {pins.used.map((u) => (
              <li key={`${u.module}${u.pin}`}>
                <span className="bc-pc-pin">{u.pin}</span>
                <span>{u.use}</span>
              </li>
            ))}
          </ul>
          {pins.used.length > 0 && (
            <>
              <div className="bc-pc-code">
                <Button
                  size="dense"
                  variant="secondary"
                  label="Save pins.py"
                  title="A Python file with every piece's pins by name"
                  onClick={() => void code("pins")}
                />
                <Button
                  size="dense"
                  variant="secondary"
                  label="Save a starter program"
                  title="A short MicroPython program that tries each piece once"
                  onClick={() => void code("main")}
                />
              </div>
              {coded && (
                <p className="bc-note" role="status">
                  {coded}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function saveText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/x-python" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** " · Sensor" for a piece from the library; nothing for one of your own with no category. */
function kindOf(piece: Piece): string {
  const spec = STARTER_BLOCKS.find((b) => b.id === piece.def);
  return spec ? ` · ${CATEGORIES.find((c) => c.id === categoryOf(spec))!.label}` : "";
}

function PieceCard({ piece, pins, onRemove }: { piece: Piece; pins: ReturnType<typeof pinsOf>; onRemove?: () => void }) {
  const mine = pins.used.filter((u) => u.module === piece.tag).length;
  return (
    <article className="bc-pc-card bc-pc-piece" aria-label={piece.name}>
      <header className="bc-pc-head">
        <div>
          <div className="bc-pc-kind">{piece.kind === "module" ? `${piece.tag} · Control` : `${piece.tag}${kindOf(piece)}`}</div>
          <h3 className="bc-pc-name">{piece.name}</h3>
        </div>
        {onRemove && <Button size="dense" label="Remove" aria-label={`Remove ${piece.name}`} onClick={onRemove} />}
      </header>
      {piece.kind === "module" ? (
        <p className="bc-note">{mine ? `${mine} of its pins are in use. The Pins list says which.` : "None of its pins are in use yet."}</p>
      ) : (
        <>
          <Lines title="Gets" lines={piece.gets.filter((l) => !l.bus)} />
          <Lines title="Gives" lines={piece.gives.filter((l) => !l.bus)} />
          {(["I2C", "serial", "SPI"] as const).map((bus) => (
            <Lines key={bus} title={`Speaks ${bus}`} lines={[...piece.gets, ...piece.gives].filter((l) => l.bus === bus)} />
          ))}
        </>
      )}
    </article>
  );
}
