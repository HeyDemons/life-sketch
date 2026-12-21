<div align="center">

# Life Sketch

Turn everyday phone photos into an editable hand-drawn picture book and an animated film with original music.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12.0-339933?logo=node.js&logoColor=white)](package.json)
[![Remotion](https://img.shields.io/badge/Remotion-4.0-0B84F3)](https://www.remotion.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](tsconfig.json)

[简体中文](README.md) · [Live Demo](https://life-sketch.demonsovo.me) · [Architecture (Chinese)](docs/ARCHITECTURE.md)

</div>

---

**Life Sketch** is a local-first AI photo storytelling and hand-drawn video studio:

1. **Photo-grounded narrative**: Extracts visible people, scenes, and uncertainties from each photo first; users can correct facts before story generation, avoiding hallucinated events or guessed relationships.
2. **Human-in-the-loop checkpoints**: Streams the story draft for your approval, plans a traceable storyboard, and renders character references plus the first illustration page before concurrently drawing the rest. Every photo remains traceable to its final page and video clip.
3. **Hand-drawn film & exports**: Synthesizes layer-by-layer drawing or full-page flip animations via Remotion, with optional synthesized background music, 3:4 & 9:16 paper frames, and MP4 / GIF / PNG cover exports.

> **Note**: The [live demo](https://life-sketch.demonsovo.me) is a static showcase built from `demo/` (no backend model calls or uploads), highlighting photo-to-illustration comparisons, clip traceability, an interactive "Try it" playground, and "Generation replay". To create your own films, run the studio locally as described below.

## Contents

- [Screenshots](#screenshots)
- [Features](#features)
- [Quick Start](#quick-start)
- [Configuration](#configuration)
- [Workflow & Architecture](#workflow--architecture)
- [Scripts & Tests](#scripts--tests)
- [Notes & Scope](#notes--scope)
- [Credits & License](#credits--license)

## Screenshots

<p align="center">
  <img src="docs/images/people-film.gif" width="360" alt="Page-flip film preview of the dumplings story">
</p>
<p align="center"><sub>"Dumplings we made together": 9 photos → 7-page sunlit storybook → 29.8 s page-flip film (silent GIF preview; final MP4 includes synthesized music)</sub></p>

### Local Studio

| Home & Comparison | Storyboard, Music & Aspect Ratio |
| :---: | :---: |
| <img src="docs/images/studio-home.webp" alt="Studio home with drag-to-compare photo and illustration"> | <img src="docs/images/studio-storyboard.webp" alt="Storyboard pacing, transition, music preview and aspect selector"> |
| Drag to compare original photos and drawings, manage recent projects | Adjust duration, transition, background music, and 3:4 / 9:16 aspect (re-renders without redrawing) |

| Parallel Pages & Fixes | Screening & Multi-format Export |
| :---: | :---: |
| <img src="docs/images/studio-pages.webp" alt="Illustration pages after confirming the first page"> | <img src="docs/images/studio-screening.webp" alt="Screening room with MP4, GIF and cover exports"> |
| Concurrent page generation after approving page 1, with per-page redraw notes or custom uploads | Preview finished films and export MP4, GIF, or PNG cover images |

### Static Demo Site (`demo/`)

| Story & Style Switching | Photo-to-Clip Traceability |
| :---: | :---: |
| <img src="docs/images/demo-hero.webp" alt="Static demo hero with story selector"> | <img src="docs/images/demo-trace.webp" alt="Tracing each photo to its story line, page, and film segment"> |

| Interactive "Try It" Playground | Mobile Layout (390 px) |
| :---: | :---: |
| <img src="docs/images/demo-playground.webp" alt="Interactive layer-by-layer and page-flip playground"> | <img src="docs/images/demo-mobile.webp" width="240" alt="Mobile view of the static demo"> |

## Features

- **Factual photo observations**: Records visible details and uncertainties per photo so you can correct locations, people, or activities before generating the story.
- **Streaming story & validated retries**: Streams story text via SSE (`TEXT_STREAM`) with automatic fallback; photo observations, story, and storyboard outputs undergo JSON and schema validation with up to 3 targeted retries.
- **Two mandatory approval gates**: Storyboard planning waits for story confirmation; remaining page illustrations wait for character references and page 1 confirmation, then execute concurrently (`IMAGE_CONCURRENCY` 1–4).
- **One-click autopilot & stage tracking**: Automatically advances through eligible steps while pausing at human approval gates; displays stage checklists, elapsed time, and retry counters without losing finished pages on single-page failures.
- **297 styles & incremental updates**: Ships with 297 built-in hand-drawn style recipes and 30 theme palettes ([`references/handdrawn-style-library.json`](references/handdrawn-style-library.json)), plus custom reference style analysis. Redraw or replace individual pages; changing duration, transitions, music, or aspect ratio reuses existing artwork.
- **Remotion animation & original music**: Supports layer-by-layer drawing (`text → line art → detail → color`) and page-flip transitions, plus 3 original additive-synthesized music tracks generated by [`scripts/make-music.py`](scripts/make-music.py) with automatic fade-in/out.
- **9:16 vertical frame & HEIC upload**: Places 3:4 pages onto a textured paper frame (`1080×1920`) without cropping; downscales JPG/PNG/WebP in the browser (2048 px max edge) with real upload progress, and supports HEIC/HEIF uploads.

## Quick Start

### Prerequisites

- **Node.js** `>= 22.12.0`
- **ffmpeg / ffprobe** (for audio mixing, GIF/cover exports, and decode verification)
- **Chrome / Chromium** (used by Remotion rendering; Google Chrome is auto-detected on macOS, otherwise set `CHROME_EXECUTABLE`)

### Installation

```sh
git clone https://github.com/HeyDemons/life-sketch.git
cd life-sketch
npm ci
cp .env.example .env
# Edit .env with your Text/Vision and Image API credentials
npm run app
```

Open the local URL printed in your terminal (a free port is selected starting at `http://127.0.0.1:4310`; binds to `127.0.0.1` only).

- **No-key UI preview**: You can start the studio, create projects, and upload photos even without API keys configured.
- **Isolated local storage**: All project data is stored in `.life-sketch/` (git-ignored, configurable via `LIFE_SKETCH_DATA_DIR`).
- **Sample media**: Sample photos and pre-rendered showcase films live in `.life-sketch/` and are not bundled in the repository; visit the [live demo](https://life-sketch.demonsovo.me) to inspect finished examples.
- **Frontend HMR development**: Start the backend via `npm run app`, then run `PORT=<backend_port> npx vite` in a second terminal.

## Configuration

All model credentials stay server-side in `.env` and are never exposed to the browser (`GET /api/config` only reports readiness):

- **Text & photo observation**: Any OpenAI Chat Completions compatible API supporting JSON output (DeepSeek by default). Photo observation requires `image_url` multimodal input and can be routed separately via `TEXT_VISION_*`.
- **Illustrations**: Any OpenAI Images API compatible endpoint supporting `POST /images/generations` and multipart `POST /images/edits` (returning `b64_json`). You can also point it at a local OpenAI-compatible proxy:

```sh
IMAGE_BASE_URL=http://127.0.0.1:8080/v1
IMAGE_MODEL=<image model name>
IMAGE_API_KEY=<proxy key>
```

| Variable | Default | Description |
| --- | --- | --- |
| `TEXT_API_KEY` / `DEEPSEEK_API_KEY` | none | Text service key (`TEXT_API_KEY` takes precedence) |
| `TEXT_BASE_URL` | `https://api.deepseek.com` | Text API base URL |
| `TEXT_MODEL` | `deepseek-flash` | Text model identifier |
| `TEXT_VISION_API_KEY` / `TEXT_VISION_BASE_URL` / `TEXT_VISION_MODEL` | falls back to `TEXT_*` | Optional dedicated vision endpoint for photo observation |
| `TEXT_STREAM` | enabled | SSE streaming for story generation (`0` / `false` / `off` to disable) |
| `PROVIDER_TIMEOUT_MS` | `180000` | Per-request timeout in ms (shared by text and image calls) |
| `IMAGE_API_KEY` / `OPENAI_API_KEY` | none | Image API key (`IMAGE_API_KEY` takes precedence) |
| `IMAGE_BASE_URL` | `https://api.openai.com/v1` | Image API base URL |
| `IMAGE_MODEL` | `gpt-image-2` | Image model identifier |
| `IMAGE_SIZE` | `1024x1536` | Page illustration resolution |
| `IMAGE_CHARACTER_SIZE` | `1024x1024` | Character reference resolution |
| `IMAGE_CONCURRENCY` | `2` | Parallel page draws after page 1 approval (1–4) |
| `PORT` | auto from `4310` | Pin HTTP server port |
| `LIFE_SKETCH_DATA_DIR` | `.life-sketch/` | Root directory for local project data |
| `CHROME_EXECUTABLE` | auto-detected | Chrome executable path for Remotion rendering |
| `FFMPEG_PATH` | `ffmpeg` | Path to `ffmpeg` used for GIF/cover exports |
| `DEMO_SITE_URL` | `https://life-sketch.demonsovo.me` | Canonical site URL embedded by `npm run build:demo` |

See [`.env.example`](.env.example) for full details.

## Workflow & Architecture

### Pipeline

`Upload photos (1–20)` → `Review & fix observations` → `Stream & edit story` → **`Confirm story`** → `Storyboard & visual settings` → `Character refs & page 1` → **`Confirm page 1`** → `Draw remaining pages in parallel` → `Pick animation, music & aspect` → `Render & export MP4 / GIF / cover`

### System Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser · app/ (React + Vite)"]
    UI["Photos / Story / Storyboard / Pages / Screening"]
    Drafts["Local drafts drafts.ts"]
  end
  subgraph Studio["Local server · studio/ (Node.js, 127.0.0.1 only)"]
    Server["server.ts<br/>HTTP API & static files"]
    Service["service.ts<br/>jobs, stages, autopilot, parallel pages, exports"]
    Providers["providers.ts<br/>validated retries, streaming story"]
    Store["store.ts<br/>per-project file storage"]
    Render["render.ts<br/>layer derivation, bundle cache, decode verification"]
    Showcase["showcase.ts<br/>read-only showcase cases"]
    Music["music.ts<br/>original music catalog"]
  end
  subgraph Models["External Services"]
    Text["Chat Completions<br/>text & vision"]
    Image["OpenAI-compatible Images API<br/>generations & edits"]
  end
  subgraph Video["src/ (Remotion)"]
    Comp["layer drawing & page flip"]
    Frame["PaperFrame 9:16 paper"]
    Audio["BackgroundMusic fades"]
  end
  Data[(".life-sketch/projects")]
  FF["ffmpeg / ffprobe"]
  Demo["demo/ + scripts/build-demo.ts<br/>static demo site dist-demo/"]

  UI --> Server
  Drafts -.-> UI
  Server --> Service
  Service --> Providers
  Providers --> Text
  Providers --> Image
  Service --> Store
  Store --> Data
  Service --> Render
  Render --> Comp
  Comp --> Frame
  Comp --> Audio
  Music --> Audio
  Render --> FF
  Service --> FF
  Showcase --> Demo
```

### Repository Layout

```text
life-sketch/
├── app/          # React + TypeScript local studio frontend
├── studio/       # Node.js HTTP server, provider adapters, project store & Remotion runner
├── src/          # Remotion video compositions and shared timeline utilities
├── demo/         # Standalone static demo application
├── scripts/      # Demo bundler, photo preparation, style library & music synthesis scripts
├── references/   # 297 hand-drawn style recipes, 30 palettes & standard preview images
├── public/       # Self-hosted calligraphy font (OFL) & original AAC background tracks
├── docs/         # Architecture & photo preparation documentation (Chinese)
└── tests/        # Unit, HTTP/service integration, UI (Vitest), and render tests
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for module responsibilities and HTTP endpoints, and [docs/PHOTO_PREPARATION.md](docs/PHOTO_PREPARATION.md) for batch photo preparation and EXIF stripping.

## Scripts & Tests

```sh
npm run app          # Build the web UI and start the local studio server
npm run check        # Type check, Vite build, style library check, unit/UI/demo tests
npm run check:full   # All checks + real Remotion render & ffprobe decode verification
npm run test:studio  # Studio service, provider streaming/retry & photo preparation tests
npm run test:ui      # React UI interaction tests (Vitest + jsdom)
npm run test:demo    # Static demo data model tests
npm run test:render  # Real Remotion video render & ffprobe verification
npm run build:demo   # Build the static demo site into dist-demo/ (requires local showcase cases)
```

> Unit and UI tests run in isolated temporary directories with controllable mock providers; they never call external APIs or touch real projects.

## Notes & Scope

- **Local single-user design**: The studio server binds strictly to `127.0.0.1` without multi-user authentication or cloud persistence.
- **No blind retries on billed image calls**: Timed-out or aborted image generation requests are marked "result uncertain" so you can decide manually whether to redraw, avoiding unexpected duplicate billing.
- **Review handwritten Chinese manually**: Generated Chinese lettering is drawn directly inside the illustration master image rather than overlaid with a system font; use the per-page redraw note or custom image replacement if any character needs fixing.
- **HEIC outside macOS**: macOS falls back to the built-in `sips` utility; on Linux/Windows, HEIC decoding depends on `libvips` HEIF support in `sharp` (or convert photos upfront with `npm run photos:prepare`).

## Credits & License

- Released under the [MIT License](LICENSE).
- Parts of the animation components, asset processing helpers, and style/palette metadata adapt MIT-licensed work from `gnipbao`, [threerocks/hand-drawn-styles](https://github.com/threerocks/hand-drawn-styles), and [yang0/handraw-style](https://github.com/yang0/handraw-style).
- Handwriting font: [Ma Shan Zheng](https://fonts.google.com/specimen/Ma+Shan+Zheng) (SIL Open Font License 1.1).
- People sample photos in the showcase: Gustavo Fring / [Pexels](https://www.pexels.com/@gustavo-fring/) (Pexels License).
- Background music: Original tracks synthesized from scratch using numpy in [`scripts/make-music.py`](scripts/make-music.py), with no third-party samples.
- Video rendering powered by [Remotion](https://www.remotion.dev/), subject to its license terms.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for complete third-party notices and license texts.
