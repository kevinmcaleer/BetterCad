/**
 * Fusion .f3d files (#1051): the decoder runs in a worker (`readF3d`), and `convert` turns what it read into
 * BetterCad's parameters and sketches. The bodies come back as STEP for the kernel's own reader.
 */
export { readF3d } from "./client";
export { convert, placeSketch, nurbsSamples, type Converted, type F3dParameter, type F3dSketch } from "./convert";
export type { Decoded } from "./cadir";
export type { DecodeResult } from "./decoder";

/** Whether a file is a Fusion design BetterCad can open. */
export const isF3d = (name: string) => /\.f3[dz]$/i.test(name);
