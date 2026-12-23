import { baseName, blobHash, toBase64 } from "@bettercad/kernel";
import { convert, readF3d, readerStage } from "@bettercad/f3d";
import { addDesign, makeComponent, newId, type ModelDoc, type Vec3 } from "../state/document";
import type { ImportContext } from "./importFiles";

/**
 * Opens a Fusion design (#1051) into the model, in one undo step: its bodies exactly as Fusion built them (the decoder
 * writes them as STEP, which the kernel reads), and its sketches and user parameters as BetterCad's own. Loaded only
 * when an .f3d is opened, so neither the decoder nor this code is in the first paint.
 *
 * Release 1 doesn't rebuild Fusion's steps: the bodies are one Import step, and the sketches sit after it to edit and
 * extrude again. The summary says so, and what else was left out.
 */
export interface F3dOutcome {
  /** The bodies' ids, to select. */
  ids: string[];
  /** What to tell the person once every file is in. */
  note: string;
}

export async function importF3d(
  file: File,
  show: (stage: string, fraction?: number) => void,
  at: Vec3 | undefined,
  ctx: ImportContext,
): Promise<F3dOutcome | null> {
  const base = baseName(file.name);
  show("Reading the file", 0);
  const bytes = new Uint8Array(await file.arrayBuffer());
  show("Starting the Fusion reader", 0);
  let read;
  try {
    read = await readF3d(bytes, (f, got, total) => show(readerStage(got, total), f < 0 ? undefined : f));
  } catch (e) {
    ctx.say(`${file.name}: ${(e as Error).message} You can export STEP from Fusion instead (File, Export).`, true);
    return null;
  }
  show("Reading the Fusion design");
  const design = convert(read.decoded);

  let bodies: { id: string; name: string }[] = [];
  let imp: Parameters<typeof addDesign>[1]["import"];
  if (read.step.length) {
    const data = toBase64(read.step);
    const blob = blobHash(read.step);
    // The bodies are read as STEP; the name is the Fusion file's, so the step and its bodies say where they came from.
    const call = ctx.call("inspect", { name: `${base}.step`, format: "step", blob, data }, (f) => show("Reading the solids", f));
    if (!call) {
      ctx.say("The geometry engine is off, so files can't be imported.", true);
      return null;
    }
    try {
      const info = await call;
      const named = read.decoded.bodies.filter((b) => b.name).map((b) => b.name!);
      bodies = info.bodies.map((b, i) => ({ id: newId(), name: (info.bodies.length === named.length ? named[i] : undefined) ?? (b.name || base) }));
    } catch (e) {
      ctx.say(`${file.name}: the bodies couldn't be read (${(e as Error).message}). Its sketches and parameters still came in.`, true);
    }
    if (bodies.length)
      imp = { file: file.name, format: "step", blob, data, bodies, position: { x: 0, y: 0, z: 0 }, inPlace: true, ...(design.yUp ? { yUp: true } : {}) };
  }
  if (!imp && !design.sketches.length && !design.params.length) {
    ctx.say(`${file.name} has no bodies, sketches or parameters that BetterCad can read yet.`, true);
    return null;
  }

  const importId = newId("f");
  const sketchIds = design.sketches.map(() => newId("f"));
  const link = newId("f");
  const ids = bodies.map((b) => b.id);
  ctx.record(
    (d: ModelDoc, m) => {
      let out = addDesign(d, { import: imp, params: design.params, sketches: design.sketches }, { import: importId, sketches: sketchIds }, m);
      if (ctx.component && ids.length) out = makeComponent(out, ids, link, m === undefined ? undefined : m + 1, ctx.component.parent, base);
      // A Fusion file opened into an empty model names it.
      if (!d.features.length && d.name !== base) out = { ...out, name: base };
      return out;
    },
    ctx.component ? `Insert ${file.name}` : `Open ${file.name}`,
  );
  if (ids.length) {
    show("Drawing it");
    await ctx.ready?.(importId, ids);
  }
  void at;
  return { ids, note: summary(file.name, bodies.length, design) };
}

/** One sentence of what came in, then what didn't, in plain words. */
export function summary(file: string, bodies: number, d: ReturnType<typeof convert>): string {
  const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
  const parts = [
    bodies && count(bodies, "body", "bodies"),
    d.sketches.length && count(d.sketches.length, "sketch", "sketches"),
    d.params.length && count(d.params.length, "parameter"),
  ].filter(Boolean);
  const came = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : `${parts[0] ?? "nothing"}`;
  const steps = d.steps.filter((s) => s.kind !== "sketch").length;
  const lines = [`Opened ${came} from ${file}.`];
  if (steps) lines.push(`Its ${count(steps, "Fusion step")} came in as the finished bodies, not as steps you can change yet.`);
  if (d.dropped.length) lines.push(`Left out: ${d.dropped.join("; ")}.`);
  return lines.join(" ");
}
