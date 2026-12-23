/// <reference lib="webworker" />
import { Decoder, gunzip } from "./decoder";

/**
 * The .f3d decoder's worker (#1051). It downloads the decoder the first time a Fusion file is opened (about 10 MB,
 * gzipped; kept by the browser's cache after that), and decodes off the page, which takes a few seconds for a big
 * design. Messages: `{ id, file }` in; `{ id, progress, got, total }` (bytes) while downloading, then `{ id, result }` or `{ id, error }`.
 */
const WASM_URL = new URL("../wasm/bettercad_f3d.wasm.gz", import.meta.url).href;

let decoder: Promise<Decoder> | null = null;

async function download(onProgress: (f: number, got: number, total: number) => void): Promise<Decoder> {
  const res = await fetch(WASM_URL);
  if (!res.ok || !res.body) throw new Error(`The Fusion reader couldn't be downloaded (${res.status}). Check your connection and try again.`);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    // A server that sends the file with Content-Encoding gives its gzipped length while the browser hands over more,
    // inflated: then how much is left is unknown, and the card shows only how much has come.
    const size = got > total ? 0 : total;
    onProgress(size ? got / size : -1, got, size);
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return Decoder.load(await gunzip(bytes));
}

self.onmessage = async (e: MessageEvent<{ id: number; file: Uint8Array }>) => {
  const { id, file } = e.data;
  try {
    decoder ??= download((progress, got, total) => self.postMessage({ id, progress, got, total }));
    const d = await decoder.catch((err: unknown) => {
      decoder = null;
      throw err;
    });
    const result = await d.decode(file);
    self.postMessage({ id, result }, [result.step.buffer]);
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message || "The file couldn't be read." });
  }
};
