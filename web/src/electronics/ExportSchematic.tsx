import { useId, useMemo, useState } from "react";
import type { ElectronicsDesign, Sheet } from "@bettercad/electronics";
import type { Scene } from "../drawing/export/scene";
import { Button, Dialog } from "@bettercad/ui";
import { useAccount } from "../cloud/account";
import { exportBytes, exportPdfPages } from "../drawing/ExportCard";
import { createFileStore } from "../files/fileStore";
import { assemblyScene, schematicPages, schematicScene, sidesWithParts, type SchematicPage, type SchematicPaper } from "./sheetScene";

type Format = "pdf" | "svg" | "net" | "kicad" | "datasheet";
const FORMATS: { id: Format; label: string; title: string; mime: string; ext?: string }[] = [
  { id: "pdf", label: "PDF", title: "Every sheet, in pages you can read, with words you can search, for printing and sharing", mime: "application/pdf" },
  { id: "svg", label: "SVG", title: "This sheet in millimetres, with text you can still edit, for Inkscape and the web", mime: "image/svg+xml" },
  { id: "net", label: "Netlist", title: "Parts and nets in KiCad's format, for KiCad's board editor and other tools", mime: "text/plain" },
  {
    id: "kicad",
    label: "KiCad",
    title: "The whole design as a KiCad project in a zip: every sheet, the board and a library of its parts. Opens in KiCad 7 and later",
    mime: "application/zip",
    ext: "zip",
  },
  {
    id: "datasheet",
    label: "Datasheet",
    title: "The board on a page or two, for whoever wires or uses it: a picture, what it does, its power, pinout, size, holes and parts",
    mime: "application/pdf",
    ext: "pdf",
  },
];
const PAPER: { id: SchematicPaper; label: string }[] = [
  { id: "fit", label: "Best fit" },
  { id: "A4", label: "A4 landscape" },
  { id: "A3", label: "A3 landscape" },
];
/** What the export file is printed on, and in what: the dialog's choices. */
export interface PrintChoice {
  paper: SchematicPaper;
  colour: boolean;
  title: SchematicPage["title"];
}

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const safe = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Schematic";

/** Every page the PDF has: each sheet's pages in turn, numbered through the file. */
export function printPages(design: ElectronicsDesign, choice: PrintChoice): Scene[] {
  const plans = design.sheets.map((s) => ({ sheet: s, pages: schematicPages(design, s, choice.paper) }));
  const count = plans.reduce((n, p) => n + p.pages.length, 0);
  let index = 0;
  return plans.flatMap(({ sheet, pages }) => {
    const first = index + 1;
    const regions = pages.flatMap((p) => (p.region ? [p.region] : []));
    return pages.map((p, at) => {
      index += 1;
      return schematicScene(design, sheet, { ...p, title: choice.title, colour: choice.colour, index, count, ...(p.region ? { regions, at, first } : {}) });
    });
  });
}

/** The bytes of a schematic in a format. The writers load when they are first used. */
export async function schematicBytes(
  design: ElectronicsDesign,
  sheet: Sheet,
  format: Exclude<Format, "datasheet">,
  choice: PrintChoice,
  /** For a PDF: the board's datasheet (#1004) after the schematic's pages. */
  withDatasheet = false,
): Promise<ArrayBuffer> {
  if (format === "net") {
    const { kicadNetlist } = await import("@bettercad/electronics/kicad/netlist");
    return bytes(kicadNetlist(design, { title: choice.title.title, date: choice.title.date }));
  }
  if (format === "kicad") {
    const [{ kicadProject }, { zip }] = await Promise.all([import("@bettercad/electronics/kicad/export"), import("@bettercad/kernel/zip")]);
    const enc = new TextEncoder();
    const packed = zip(kicadProject(design, choice.title.title ?? "board").files.map((f) => ({ name: f.name, data: enc.encode(f.text) })));
    return packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer;
  }
  const info = { title: choice.title.title, author: choice.title.author };
  if (format === "pdf") {
    const extra = withDatasheet ? await (await import("./datasheet")).datasheetPages(design, choice.title.title ?? "Board") : [];
    return exportPdfPages([...printPages(design, choice), ...extra], info);
  }
  // An SVG is this sheet whole, to edit: on the paper chosen, or the smaller that holds it best.
  const size = choice.paper === "fit" ? (schematicPages(design, sheet, "fit")[0]?.size ?? "A4") : choice.paper;
  const index = design.sheets.indexOf(sheet) + 1;
  return exportBytes(schematicScene(design, sheet, { size, title: choice.title, colour: choice.colour, index, count: design.sheets.length }), "svg", info);
}

/** The assembly drawing (#662) as a PDF: a page for each side of the board with parts on it. */
export function assemblyPdf(design: ElectronicsDesign, name: string): Promise<ArrayBuffer> {
  const sides = sidesWithParts(design);
  const title = { title: name, date: new Date().toISOString().slice(0, 10) };
  return exportPdfPages(
    sides.map((side, i) => assemblyScene(design, side, { size: "A4", title, index: i + 1, count: sides.length })),
    { title: name },
  );
}

/**
 * Export a schematic (#635): a PDF or SVG on a drawing sheet with its title block, a netlist for other tools, or the
 * whole design as a KiCad project (#664).
 */
export default function ExportSchematic({ design, sheet, name, onClose }: { design: ElectronicsDesign; sheet: Sheet; name: string; onClose: () => void }) {
  const id = useId();
  const { account } = useAccount();
  const [format, setFormat] = useState<Format>("pdf");
  const [paper, setPaper] = useState<SchematicPaper>("fit");
  const [colour, setColour] = useState(true);
  const [title, setTitle] = useState(name);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState("");
  const [withSheet, setWithSheet] = useState(false);
  const f = FORMATS.find((x) => x.id === format)!;
  const noBoard = format === "datasheet" && !design.board;
  // How many pages the PDF will have, and on what paper.
  const pagesSaid = useMemo(() => {
    if (format !== "pdf") return "";
    const plans = design.sheets.flatMap((s) => schematicPages(design, s, paper));
    const sizes = [...new Set(plans.map((p) => p.size))].join(" and ");
    return plans.length === 1 ? `It fits on one ${sizes} page.` : `It prints on ${plans.length} ${sizes} pages.`;
  }, [design, paper, format]);

  const run = async () => {
    setBusy(true);
    setBad("");
    try {
      const choice = { paper, colour, title: { title: title.trim() || name, author: account?.name, date: new Date().toISOString().slice(0, 10) } };
      const data =
        format === "datasheet"
          ? import("./datasheet").then((m) => m.datasheetPdf(design, choice.title.title, account?.name))
          : schematicBytes(design, sheet, format, choice, format === "pdf" && withSheet && !!design.board);
      const saved = await createFileStore().saveFiles([
        {
          name: `${safe(title || name)}${format === "kicad" ? " KiCad" : format === "datasheet" ? " datasheet" : ""}.${f.ext ?? format}`,
          mime: f.mime,
          data,
        },
      ]);
      if (saved) onClose();
    } catch (e) {
      setBad((e as Error)?.message || "That didn't export.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      modal
      title="Export schematic"
      icon="download"
      width={420}
      onCancel={onClose}
      footer={
        <>
          <Button kind="cancel" label="Cancel" onClick={onClose} />
          <Button kind="done" label={busy ? "Exporting…" : "Export"} disabled={busy || noBoard} onClick={() => void run()} />
        </>
      }
    >
      <div className="bc-sheet-card">
        <span className="bc-field-label" id={`${id}f`}>
          Format
        </span>
        <span role="group" aria-labelledby={`${id}f`} className="bc-segmented">
          {FORMATS.map((x) => (
            <Button key={x.id} label={x.label} title={x.title} on={format === x.id} onClick={() => setFormat(x.id)} />
          ))}
        </span>
        {(format === "pdf" || format === "svg") && (
          <>
            <label className="bc-field-label" htmlFor={`${id}p`}>
              Paper
            </label>
            <select id={`${id}p`} className="bc-select" value={paper} onChange={(e) => setPaper(e.target.value as SchematicPaper)}>
              {PAPER.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <span className="bc-field-label" id={`${id}c`}>
              Ink
            </span>
            <span role="group" aria-labelledby={`${id}c`} className="bc-segmented">
              <Button label="Colour" title="Wires, parts and labels in the colours you see on screen" on={colour} onClick={() => setColour(true)} />
              <Button label="Black and white" title="All in black, for a printer without colour" on={!colour} onClick={() => setColour(false)} />
            </span>
            <label className="bc-field-label" htmlFor={`${id}t`}>
              Title
            </label>
            <input id={`${id}t`} className="bc-text" value={title} onChange={(e) => setTitle(e.target.value)} />
          </>
        )}
        {format === "datasheet" && (
          <>
            <label className="bc-field-label" htmlFor={`${id}t`}>
              Title
            </label>
            <input id={`${id}t`} className="bc-text" value={title} onChange={(e) => setTitle(e.target.value)} />
          </>
        )}
        {format === "pdf" && design.board && (
          <label className="bc-check">
            <input type="checkbox" checked={withSheet} onChange={(e) => setWithSheet(e.target.checked)} />
            Add the board's datasheet
          </label>
        )}
        <p className="bc-note" role={bad ? "alert" : "status"}>
          {bad || (noBoard ? "Push to PCB first to make a datasheet." : f.title + "." + (format === "pdf" ? ` ${pagesSaid}` : ""))}
        </p>
      </div>
    </Dialog>
  );
}
