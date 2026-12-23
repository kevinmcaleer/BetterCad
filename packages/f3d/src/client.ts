import type { DecodeResult } from "./decoder";

/**
 * Reads a Fusion file (#1051) in the decoder's worker. The worker starts on the first .f3d and stays, so a second file
 * doesn't download or compile the decoder again. `onProgress` hears the download, 0 to 1, the first time only.
 */
let worker: Worker | null = null;
let next = 0;

export function readF3d(file: Uint8Array, onProgress?: (fraction: number) => void): Promise<DecodeResult> {
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "bettercad-f3d" });
  const w = worker;
  const id = ++next;
  return new Promise((resolve, reject) => {
    const on = (e: MessageEvent<{ id: number; progress?: number; result?: DecodeResult; error?: string }>) => {
      if (e.data.id !== id) return;
      if (e.data.progress !== undefined) return onProgress?.(e.data.progress);
      w.removeEventListener("message", on);
      if (e.data.error) reject(new Error(e.data.error));
      else resolve(e.data.result!);
    };
    w.addEventListener("message", on);
    w.addEventListener(
      "error",
      () => {
        // A worker that died takes its decoder with it: the next file starts a new one.
        if (worker === w) worker = null;
        reject(new Error("The Fusion reader stopped. Try again, or export STEP from Fusion."));
      },
      { once: true },
    );
    w.postMessage({ id, file });
  });
}
