import { baseName, blobHash, toBase64 } from "@bettercad/kernel";
import { write3mf } from "@bettercad/kernel/mesh-files";
import { convert, meshesOf, readF3d, readerStage } from "@bettercad/f3d";
import { planSteps } from "@bettercad/f3d/timeline";
import { tryRebuild, type Built, type Rebuilt } from "@bettercad/f3d/rebuild";
import { addDesign, makeComponent, newDoc, newId, type ModelDoc, type Vec3 } from "../state/document";
import type { ImportContext } from "./importFiles";

/**
 * Opens a Fusion design (#1051) into the model, in one undo step: its bodies exactly as Fusion built them (the decoder
 * writes them as STEP, which the kernel reads), and its sketches and user parameters as BetterCad's own. Loaded only
 * when an .f3d is opened, so neither the decoder nor this code is in the first paint.
 *
 * Release 2 rebuilds Fusion's steps as BetterCad's (extrudes, fillets, chamfers, combines) when the file is opened
 * into an empty model and every step has a match, and keeps them only if they make the same bodies Fusion did.
 * Otherwise the bodies are one Import step, as in release 1, and the sketches sit after it to edit and extrude again.
 * The summary says which, and what else was left out.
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
  // Solids come across as STEP; a design of mesh bodies (an STL brought into Fusion) as a 3MF of its triangles.
  const meshes = read.step.length ? [] : meshesOf(read.decoded);
  const solid = read.step.length
    ? { bytes: read.step, format: "step" as const }
    : meshes.length
      ? { bytes: new Uint8Array(write3mf(base, meshes)), format: "3mf" as const }
      : null;
  if (solid) {
    const data = toBase64(solid.bytes);
    const blob = blobHash(solid.bytes);
    // The bodies are read as STEP or 3MF; the name is the Fusion file's, so the step and its bodies say where they came from.
    const call = ctx.call("inspect", { name: `${base}.${solid.format}`, format: solid.format, blob, data }, (f) => show("Reading the solids", f));
    if (!call) {
      ctx.say("The geometry engine is off, so files can't be imported.", true);
      return null;
    }
    try {
      const info = await call;
      const named = solid.format === "step" ? read.decoded.bodies.filter((b) => b.name).map((b) => b.name!) : meshes.map((m) => m.name);
      bodies = info.bodies.map((b, i) => ({ id: newId(), name: (info.bodies.length === named.length ? named[i] : undefined) ?? (b.name || base) }));
    } catch (e) {
      ctx.say(`${file.name}: the bodies couldn't be read (${(e as Error).message}). Its sketches and parameters still came in.`, true);
    }
    if (bodies.length)
      imp = {
        file: file.name,
        format: solid.format,
        blob,
        data,
        bodies,
        position: { x: 0, y: 0, z: 0 },
        inPlace: true,
        ...(design.yUp && solid.format === "step" ? { yUp: true } : {}),
      };
  }
  if (!imp && !design.sketches.length && !design.params.length) {
    ctx.say(`${file.name} has no bodies, sketches or parameters that BetterCad can read yet.`, true);
    return null;
  }

  const importId = newId("f");
  const sketchIds = design.sketches.map(() => newId("f"));
  const link = newId("f");
  let ids = bodies.map((b) => b.id);

  // Release 2: the steps themselves, when they come out as Fusion's bodies.
  let rebuilt: Rebuilt = { reason: "" };
  if (imp && ctx.doc && !ctx.component && !ctx.doc().features.length) {
    const planned = planSteps(read.decoded, design);
    if ("plan" in planned) {
      show("Rebuilding Fusion's steps");
      const exact = addDesign(
        newDoc(base),
        { import: imp, params: design.params, sketches: design.sketches },
        { import: newId("f"), sketches: design.sketches.map(() => newId("f")) },
      );
      const build = async (doc: ModelDoc): Promise<Built> => {
        const call = ctx.call("build", { doc });
        if (!call) throw new Error("the geometry engine is off");
        return await call;
      };
      try {
        rebuilt = await tryRebuild(design, planned.plan, exact, build);
      } catch (e) {
        rebuilt = { reason: (e as Error).message };
      }
    } else rebuilt = planned;
  }
  const steps = "doc" in rebuilt ? rebuilt : null;
  if (steps) ids = [...steps.bodies.values()];
  ctx.record(
    (d: ModelDoc, m) => {
      if (steps && !d.features.length) return { ...d, name: base, params: steps.doc.params, features: steps.doc.features };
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
    await ctx.ready?.(steps ? steps.doc.features.at(-1)!.id : importId, ids);
  }
  void at;
  const note = summary(file.name, bodies.length, design, steps ? { steps: steps.steps } : { why: "reason" in rebuilt ? rebuilt.reason : "" });
  const asMeshes = solid?.format === "3mf" && bodies.length ? " They are mesh bodies in Fusion, so they came in as meshes." : "";
  const lost = read.bodiesLost ? ` Its bodies couldn't be read (the reader stopped: ${read.bodiesLost}), so export STEP from Fusion for them.` : "";
  return { ids, note: note + asMeshes + lost };
}

/** One sentence of what came in, then what didn't, in plain words. */
export function summary(file: string, bodies: number, d: ReturnType<typeof convert>, rebuilt: { steps: number } | { why: string } = { why: "" }): string {
  const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
  const parts = [
    bodies && count(bodies, "body", "bodies"),
    d.sketches.length && count(d.sketches.length, "sketch", "sketches"),
    d.params.length && count(d.params.length, "parameter"),
  ].filter(Boolean);
  const came = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : `${parts[0] ?? "nothing"}`;
  const steps = d.steps.filter((s) => s.kind !== "sketch").length;
  const lines = [`Opened ${came} from ${file}.`];
  if ("steps" in rebuilt) lines.push(`Its ${count(rebuilt.steps, "Fusion step")} came in as steps you can change.`);
  else if (steps)
    lines.push(
      `Its ${count(steps, "Fusion step")} came in as the finished bodies, not as steps you can change${rebuilt.why ? `, because ${lowerFirst(rebuilt.why)}` : " yet"}.`,
    );
  if (d.dropped.length) lines.push(`Left out: ${d.dropped.join("; ")}.`);
  return lines.join(" ");
}

const lowerFirst = (s: string) => s.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
