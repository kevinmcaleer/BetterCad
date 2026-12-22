import { useId, useState } from "react";
import type { ElectronicsDesign, Sheet } from "@bettercad/electronics";
import { Button, Dialog } from "@bettercad/ui";
import { useAccount } from "../cloud/account";
import { exportBytes, exportPdfPages } from "../drawing/ExportCard";
import { createFileStore } from "../files/fileStore";
import { assemblyScene, schematicScene, sidesWithParts, type SchematicPage } from "./sheetScene";

type Format = "pdf" | "svg" | "net" | "kicad" | "datasheet";
const FORMATS: { id: Format; label: string; title: string; mime: string; ext?: string }[] = [
  { id: "pdf", label: "PDF", title: "Every sheet at its exact paper size, for printing and sharing", mime: "application/pdf" },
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
const PAPER: SchematicPage["size"][] = ["A4", "A3"];

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const safe = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Schematic";

/** The bytes of a schematic in a format. The writers load when they are first used. */
export async function schematicBytes(
  design: ElectronicsDesign,
  sheet: Sheet,
  format: Exclude<Format, "datasheet">,
  page: Omit<SchematicPage, "index" | "count">,
  /** For a PDF: the board's datasheet (#1004) after the schematic's sheets. */
  withDatasheet = false,
): Promise<ArrayBuffer> {
  if (format === "net") {
    const { kicadNetlist } = await import("@bettercad/electronics/kicad/netlist");
    return bytes(kicadNetlist(design, { title: page.title.title, date: page.title.date }));
  }
  if (format === "kicad") {
    const [{ kicadProject }, { zip }] = await Promise.all([import("@bettercad/electronics/kicad/export"), import("@bettercad/kernel/zip")]);
    const enc = new TextEncoder();
    const packed = zip(kicadProject(design, page.title.title ?? "board").files.map((f) => ({ name: f.name, data: enc.encode(f.text) })));
    return packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer;
  }
  const count = design.sheets.length;
  const scene = (s: Sheet) => schematicScene(design, s, { ...page, index: design.sheets.indexOf(s) + 1, count });
  const info = { title: page.title.title, author: page.title.author };
  if (format === "svg") return exportBytes(scene(sheet), "svg", info);
  const extra = withDatasheet ? await (await import("./datasheet")).datasheetPages(design, page.title.title ?? "Board") : [];
  return exportPdfPages([...design.sheets.map(scene), ...extra], info);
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
  const [size, setSize] = useState<SchematicPage["size"]>("A4");
  const [title, setTitle] = useState(name);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState("");
  const [withSheet, setWithSheet] = useState(false);
  const f = FORMATS.find((x) => x.id === format)!;
  const noBoard = format === "datasheet" && !design.board;

  const run = async () => {
    setBusy(true);
    setBad("");
    try {
      const page = { size, title: { title: title.trim() || name, author: account?.name, date: new Date().toISOString().slice(0, 10) } };
      const data =
        format === "datasheet"
          ? import("./datasheet").then((m) => m.datasheetPdf(design, page.title.title, account?.name))
          : schematicBytes(design, sheet, format, page, format === "pdf" && withSheet && !!design.board);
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
            <select id={`${id}p`} className="bc-select" value={size} onChange={(e) => setSize(e.target.value as SchematicPage["size"])}>
              {PAPER.map((p) => (
                <option key={p} value={p}>
                  {p} landscape
                </option>
              ))}
            </select>
          </>
        )}
        {(format === "pdf" || format === "svg" || format === "datasheet") && (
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
          {bad || (noBoard ? "Push to PCB first to make a datasheet." : f.title + ".")}
        </p>
      </div>
    </Dialog>
  );
}
