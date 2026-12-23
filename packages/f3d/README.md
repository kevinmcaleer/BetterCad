# @bettercad/f3d

Opens Autodesk Fusion `.f3d` and `.f3z` files (#1051). The reader is [cadmpeg](https://github.com/cadmpeg/cadmpeg)
(Apache 2.0), an open clean-room decoder, wrapped in `rust/` and built to WebAssembly. It runs in its own worker and is
fetched only the first time someone opens a Fusion file.

- `rust/` is the wrapper: `f3d_decode` reads the file and gives back the design as JSON (sketches, constraints,
  parameters, the timeline) and the bodies as a STEP file, which the kernel reads like any other STEP.
- `wasm/bettercad_f3d.wasm.gz` is the built reader, gzipped (the app inflates it as it loads). Rebuild it after
  changing `rust/` or moving cadmpeg on: `npm run build:wasm -w @bettercad/f3d` (needs rustup; about 20 minutes, 2
  jobs, since more runs a small machine out of memory).
- `src/convert.ts` turns the design into BetterCad's own parameters and sketches. `src/decoder.ts` runs the WASM;
  `src/worker.ts` and `src/client.ts` run it off the main thread.

cadmpeg is pinned to one commit in `rust/Cargo.toml`; its licence is in `LICENSE-cadmpeg`. The tests open four of its CC0 sample files from
`fixtures/f3d`.
