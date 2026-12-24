/**
 * Reads a .zip as other programs write them: compressed entries included, and sizes taken from the central directory,
 * because a zip made on a Mac leaves them out of each entry's own header. The kernel's `unzip` reads only the plain,
 * stored ones BetterCad writes.
 */
const END = 0x06054b50;
const ENTRY = 0x02014b50;
/** More than this unpacked is not a robot; it stops a small file from filling the memory. */
export const MAX_UNZIPPED = 400 * 1024 * 1024;

export async function readZip(data: Uint8Array): Promise<Map<string, Uint8Array>> {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = data.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error("That .zip file is damaged.");
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  let at = v.getUint32(end + 16, true);
  let total = 0;
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (at + 46 > data.length || v.getUint32(at, true) !== ENTRY) throw new Error("That .zip file is damaged.");
    const method = v.getUint16(at + 10, true);
    const packed = v.getUint32(at + 20, true);
    const size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    const name = dec.decode(data.subarray(at + 46, at + 46 + nameLen)).replace(/\\/g, "/");
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (name.endsWith("/") || name.startsWith("__MACOSX/")) continue;
    if (local + 30 > data.length) throw new Error("That .zip file is damaged.");
    total += size;
    if (total > MAX_UNZIPPED) throw new Error("That .zip file is too big to open.");
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = data.subarray(start, start + packed);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflate(raw, size));
  }
  return out;
}

/** Unpacks one entry, stopping if it holds more than it said it would. */
async function inflate(raw: Uint8Array, size: number): Promise<Uint8Array> {
  const unpacked = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const out = new Uint8Array(size);
  let at = 0;
  for (;;) {
    const { done, value } = await unpacked.read();
    if (done) break;
    if (at + value.length > size) throw new Error("That .zip file is damaged.");
    out.set(value, at);
    at += value.length;
  }
  return out;
}
