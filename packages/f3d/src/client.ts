import type { DecodeResult } from "./decoder";

/**
 * Reads a Fusion file (#1051) in the decoder's worker. The worker starts on the first .f3d and stays, so a second file
 * doesn't download or compile the decoder again. `onProgress` hears the download, 0 to 1, the first time only.
 */
let worker: Worker | null = null;
let next = 0;

/** How far the reader's download has got: 0 to 1 (-1 when unknown), and bytes (total 0 when unknown). */
export type ReaderProgress = (fraction: number, got: number, total: number) => void;

export function readF3d(file: Uint8Array, onProgress?: ReaderProgress): Promise<DecodeResult> {
  worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "bettercad-f3d" });
  const w = worker;
  const id = ++next;
  return new Promise((resolve, reject) => {
    const on = (e: MessageEvent<{ id: number; progress?: number; got?: number; total?: number; result?: DecodeResult; error?: string }>) => {
      if (e.data.id !== id) return;
      if (e.data.progress !== undefined) return onProgress?.(e.data.progress, e.data.got ?? 0, e.data.total ?? 0);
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
