import type { Decoded } from "./cadir";

/**
 * Runs the decoder (#1051): cadmpeg's Fusion reader, built to WebAssembly from `packages/f3d/rust`. Framework-free, so
 * the worker and the Node tests share it. The module is compiled once and a fresh instance made for each file, since a
 * file that trips the decoder (a Rust panic is a WebAssembly trap) leaves its instance unusable.
 */

export interface DecodeResult {
  decoded: Decoded;
  /** The bodies as a STEP file, for BetterCad's own reader; empty when the design has none. */
  step: Uint8Array;
}

interface Exports {
  memory: WebAssembly.Memory;
  f3d_alloc(len: number): number;
  f3d_decode(ptr: number, len: number): number;
  f3d_json_ptr(): number;
  f3d_json_len(): number;
  f3d_step_ptr(): number;
  f3d_step_len(): number;
}

/**
 * Something in cadmpeg's dependencies links wasm-bindgen, which leaves these imports for its own tool to fill in. They
 * are never called on our path, which uses plain exports, so they are stubbed.
 */
const IMPORTS: WebAssembly.Imports = {
  __wbindgen_placeholder__: { __wbindgen_describe: () => {} },
  __wbindgen_externref_xform__: {
    __wbindgen_externref_statics_end: () => 0,
    __wbindgen_externref_table_grow: () => 0,
    __wbindgen_externref_table_set_null: () => {},
  },
};

/**
 * The decoder's file is gzipped in the repository and on the server: inflated here, as it loads. Some servers send a
 * `.gz` file with `Content-Encoding: gzip` (Vite's preview does), so the browser has already inflated it: then the
 * bytes start with WebAssembly's own magic number and are passed on as they are.
 */
export async function gunzip(bytes: ArrayBuffer | Uint8Array): Promise<ArrayBuffer> {
  const head = new Uint8Array(bytes instanceof Uint8Array ? bytes.buffer : bytes, bytes instanceof Uint8Array ? bytes.byteOffset : 0, 4);
  if (head[0] === 0x00 && head[1] === 0x61 && head[2] === 0x73 && head[3] === 0x6d) {
    return bytes instanceof Uint8Array ? bytes.slice().buffer : bytes;
  }
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export class Decoder {
  private constructor(private module: WebAssembly.Module) {}

  /** From the decoder's bytes (already inflated). */
  static async load(wasm: ArrayBuffer): Promise<Decoder> {
    return new Decoder(await WebAssembly.compile(wasm));
  }

  async decode(file: Uint8Array): Promise<DecodeResult> {
    const instance = await WebAssembly.instantiate(this.module, IMPORTS);
    const x = instance.exports as unknown as Exports;
    const at = x.f3d_alloc(file.length);
    new Uint8Array(x.memory.buffer, at, file.length).set(file);
    try {
      x.f3d_decode(at, file.length);
    } catch (e) {
      throw new Error(`The file couldn't be read: the decoder stopped (${(e as Error).message}).`, { cause: e });
    }
    // Read after decoding: memory may have grown, which replaces its buffer.
    const json = new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.f3d_json_ptr(), x.f3d_json_len()));
    const step = new Uint8Array(x.memory.buffer, x.f3d_step_ptr(), x.f3d_step_len()).slice();
    const decoded = JSON.parse(json) as Decoded;
    if (decoded.error) throw new Error(`The file couldn't be read: ${decoded.error}`);
    return { decoded, step };
  }
}
