// @vitest-environment node
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { zip } from "@bettercad/kernel/zip";
import { readZip } from "./zipRead";

const enc = new TextEncoder();

describe("reading a .zip", () => {
  it("reads stored and compressed entries", async () => {
    const stored = await readZip(zip([{ name: "a.txt", data: enc.encode("hello") }]));
    expect(new TextDecoder().decode(stored.get("a.txt"))).toBe("hello");
    const text = "hello ".repeat(100);
    const packed = new Uint8Array(deflateRawSync(text));
    // The writer only stores, so mark a stored entry of compressed bytes as deflated, as other programs write it.
    const z = zip([{ name: "a/r.urdf", data: packed }]);
    const v = new DataView(z.buffer);
    const dir = v.getUint32(z.length - 6, true);
    v.setUint16(dir + 10, 8, true);
    v.setUint32(dir + 24, text.length, true);
    // As a Mac writes it: no sizes in the entry's own header.
    v.setUint32(18, 0, true);
    const files = await readZip(z);
    expect(new TextDecoder().decode(files.get("a/r.urdf"))).toBe(text);
    v.setUint32(dir + 24, 3, true);
    await expect(readZip(z)).rejects.toThrow("damaged");
    await expect(readZip(enc.encode("not a zip"))).rejects.toThrow("damaged");
  });
});
