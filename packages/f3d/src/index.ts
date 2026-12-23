/**
 * Fusion .f3d files (#1051): the decoder runs in a worker (`readF3d`), and `convert` turns what it read into
 * BetterCad's parameters and sketches. The bodies come back as STEP for the kernel's own reader.
 */
export { readF3d, type ReaderProgress } from "./client";
export { convert, placeSketch, nurbsSamples, type Converted, type F3dParameter, type F3dSketch } from "./convert";
import type { Decoded } from "./cadir";
export type { Decoded };
export type { DecodeResult } from "./decoder";

/** Whether a file is a Fusion design BetterCad can open. */
export const isF3d = (name: string) => /\.f3[dz]$/i.test(name);

/** What the download card says while the reader comes down: "Downloading the Fusion reader, first time only: 4.2 of 11.2 MB". */
export function readerStage(got: number, total: number): string {
  const mb = (n: number) => (n / 1e6).toFixed(1);
  return total
    ? `Downloading the Fusion reader, first time only: ${mb(got)} of ${mb(total)} MB`
    : `Downloading the Fusion reader, first time only: ${mb(got)} MB`;
}

/**
 * Fusion's mesh bodies as triangles (9 numbers each, mm, Z up), named "Mesh 1" and on, for a 3MF the kernel reads as
 * meshes. Only meshes of the design itself: one inside a component would need its place, which isn't read yet.
 */
export function meshesOf(d: Decoded): { name: string; triangles: Float32Array }[] {
  const yUp = d.upAxis === "y";
  const out: { name: string; triangles: Float32Array }[] = [];
  for (const m of d.meshes ?? []) {
    if (m.of?.kind === "definition" && !/#root$/.test(m.of.definition ?? "")) continue;
    const t = new Float32Array(m.triangles.length * 3);
    m.triangles.forEach((v, i) => {
      const x = m.positions[v * 3]!;
      const y = m.positions[v * 3 + 1]!;
      const z = m.positions[v * 3 + 2]!;
      t.set(yUp ? [x, -z, y] : [x, y, z], i * 3);
    });
    if (t.length) out.push({ name: `Mesh ${out.length + 1}`, triangles: t });
  }
  return out;
}
