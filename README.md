# BetterCad

[![CI](https://github.com/kevinmcaleer/BetterCad/actions/workflows/ci.yml/badge.svg)](https://github.com/kevinmcaleer/BetterCad/actions/workflows/ci.yml)

## What it is

BetterCad is a free CAD tool for 3D printing that runs in your browser. Draw a sketch, constrain and dimension it the way Fusion 360 does, then extrude it. Or push, pull and combine shapes the way Tinkercad does. Save to your computer, or sign in with your kevsrobots.com account and save to My models. It is made for kevsrobots makers first, and for anyone who has only used Tinkercad. It is in alpha.

What you can do with it:

- **Model.** Constrained sketches with named dimensions and parameters; extrude, revolve, loft, sweep, fillet, chamfer, shell, holes sized for printing, shapes, patterns, mirrors and booleans, all on a timeline you can scrub, reorder and edit.
- **Assemble.** Components, joints, motion links, gears and tracks, robot parts to design round, clash checks, and URDF export.
- **Ask AI.** Describe a part and it is built as ordinary timeline steps, using your own Claude, ChatGPT or Gemini key ([docs/ask-ai.md](docs/ask-ai.md)).
- **Print.** Your printer's bed, overhang and thin-wall checks, printed fits, and STL, 3MF and STEP export.
- **Draw.** 2D drawings with views, dimensions, sections, parts lists and title blocks, as PDF, SVG, DXF or PNG ([docs/drawings.md](docs/drawings.md)).
- **Render.** Path-traced pictures, a background film strip, and Draw on and camera move videos ([docs/render.md](docs/render.md)).
- **Electronics.** A schematic, a PCB with autorouting, the board in 3D beside your printed parts, and the files to order it ([docs/electronics-guide.md](docs/electronics-guide.md)).
- **Share.** My models with folders and projects, versions, view-only links, community models on the welcome card, and Send to kevsrobots.

Everything is listed in [docs/README.md](docs/README.md). In the app, the welcome card, the tour, the tips and Help → What's new show you round.

## Run it

You need Node 22 and [uv](https://docs.astral.sh/uv/).

```sh
make install   # npm install + uv sync
make dev       # API on :8000, editor on http://localhost:5173
```

`make test`, `make lint`, `make typecheck`, `make build` and `npm run e2e` do what they say.

With Docker, on a Raspberry Pi or anywhere else:

```sh
cp .env.example .env   # then set SECRET_KEY (openssl rand -hex 32); the file explains each setting
docker compose up -d   # app plus the Cloudflare Tunnel; see docs/deploy.md
```

## Repo layout

| Folder | What lives there |
| --- | --- |
| `web/` | The React app: the editor, drawings, render, Ask AI, the electronics views, My models and the component gallery (`#/gallery`) |
| `packages/ui` | The design system in code: tokens, component CSS, icons, React components |
| `packages/kernel` | The OpenCascade kernel in a Web Worker (epic #4) |
| `packages/sketch` | The planegcs sketch solver (epic #5) |
| `packages/electronics` | The electronics workspace's data, checks, router and exports (epic #606) |
| `docs/` | Guides, lessons and design notes ([index](docs/README.md)) |
| `server/` | FastAPI + SQLite: accounts and saved models (epic #9), and the built app |

## Architecture

Everything that touches geometry runs in your browser: the editor, the OpenCascade kernel (WASM, in a worker), the sketch solver, the renderer and the electronics router. Ask AI talks to your AI straight from the browser too. Nothing needs an account, and it keeps working offline. The server only stores accounts, the models you choose to save there and, if you choose, your Ask AI key (encrypted), so it never sees your geometry unless you save to the cloud.

## Licences

BetterCad's own code is MIT (see [LICENSE](LICENSE)). It ships OpenCascade (LGPL 2.1 with the OCCT exception), planegcs (LGPL 2.1) and three.js (MIT). LGPL libraries are fine in a free web app as long as they stay separate, replaceable files and their source stays available; we load their WASM builds unmodified. Details in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

## Design system

Colours, type, spacing, components and the brand book live in the [BetterCad design system](https://claude.ai/artifact/MfEzeMVbydgaztQzHAHKTN). `packages/ui` is generated from it; see its README to re-sync.

## Contributing

The build plan is the [epics](https://github.com/kevinmcaleer/BetterCad/issues?q=label%3Aepic). Read [CLAUDE.md](CLAUDE.md) for the conventions, run `make lint test` before you push, and keep UI text in the brand book's voice.
