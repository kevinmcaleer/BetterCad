#!/usr/bin/env node
// Builds the Fusion .f3d reader (packages/f3d/rust, a thin wrapper over cadmpeg) to WebAssembly, drops its custom
// sections (names and debug info, about a third of the file) and writes wasm/bettercad_f3d.wasm.gz, the file the app
// ships. Needs rustup; rust/rust-toolchain.toml pins the compiler and adds the wasm32 target. Takes 20 minutes or so.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUST = join(ROOT, "rust");
const target = process.env.CARGO_TARGET_DIR ?? join(RUST, "target");
const jobs = process.env.F3D_JOBS ?? "2";

execFileSync("cargo", ["build", "--release", "--locked", "--target", "wasm32-unknown-unknown", "-j", jobs], {
  cwd: RUST,
  stdio: "inherit",
});
const raw = readFileSync(join(target, "wasm32-unknown-unknown", "release", "bettercad_f3d.wasm"));
const wasm = stripCustomSections(raw);
const gz = gzipSync(wasm, { level: 9 });
writeFileSync(join(ROOT, "wasm", "bettercad_f3d.wasm.gz"), gz);
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
console.log(`bettercad_f3d.wasm: ${mb(raw.length)} built, ${mb(wasm.length)} stripped, ${mb(gz.length)} gzipped`);

/** The module without its custom sections (id 0), which the browser never reads. */
export function stripCustomSections(bytes) {
  const out = [bytes.subarray(0, 8)];
  let at = 8;
  while (at < bytes.length) {
    const start = at;
    const id = bytes[at++];
    let size = 0;
    for (let shift = 0; ; shift += 7) {
      const b = bytes[at++];
      size |= (b & 0x7f) << shift;
      if (!(b & 0x80)) break;
    }
    at += size;
    if (id !== 0) out.push(bytes.subarray(start, at));
  }
  return Buffer.concat(out);
}
