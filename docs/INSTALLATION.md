# Installation and local launch

## Base installation

Use Node.js 24 LTS or a current 22.x release (22.13 or newer), npm 10+ and Python 3.12. Native engines and Ollama are optional. On Windows, run these commands from the repository root.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
npm run studio
```

On macOS/Linux:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci
npm run studio
```

The default launcher builds the frontend if its sources/lockfile are newer than the existing build, starts FastAPI on `127.0.0.1:8765`, prints the URL and opens the default browser. Production frontend assets and `/api` share that origin. Ctrl+C stops its managed services. It never installs native engines, models or a test browser during launch.

The base npm install provides local Monaco, React, Three.js, p5.js, Tone.js, Motion Canvas and PDF.js packages. Heavy editor/document/model modules are loaded only when needed. Browser-engine libraries are bundled for the selected engine at render time rather than preloaded into the shell.

Create a p5.js or Three.js project to exercise the base installation. Manim remains selectable even when it needs a separate install. An unavailable engine shows setup guidance and does not prevent project creation, editing or another engine's use.

## Launcher options

```powershell
npm run studio -- --no-open
npm run studio -- --dev
```

`--no-open` prints the URL without opening a browser. `--dev` starts Vite at port 5173 with API proxying to the default backend port 8765. Keep that backend port for this development proxy unless updating the Vite configuration too. `npm run dev` starts only Vite; it expects a separately running backend.

| Variable | Meaning |
| --- | --- |
| `STUDIO_PYTHON` | Backend interpreter path/command with `requirements.txt` installed; otherwise `.venv/Scripts/python.exe` or `.venv/bin/python` |
| `STUDIO_PORT` | Production/backend port; integer 1024–65535, default 8765 |
| `STUDIO_NO_OPEN=1` | Suppress automatic browser opening |
| `STUDIO_DATA_DIR` | Data directory; default `<repository>/studio-data` |
| `STUDIO_PLUGIN_DIRS` | Additional plugin directories, separated by `;` on Windows or `:` on POSIX |

For an existing interpreter on Windows:

```powershell
$env:STUDIO_PYTHON = 'C:\path\to\python.exe'
npm run studio
```

Environment changes must be present before launching. Project source, imports, render history and settings live under the data directory, which is ignored by Git. Back it up before moving/deleting it. The app is a local personal tool; do not bind or reverse-proxy its API to a public network.

## Optional engine setup

Install only the engines you intend to use. No model, compiler or renderer is required just to launch the IDE.

| Engine | Installation/configuration guide |
| --- | --- |
| Manim Community | [MANIM.md](engines/MANIM.md); separate environment, `STUDIO_MANIM_PYTHON` |
| Motion Canvas | Base npm install; [adapter source/runtime contract](../engines/motion-canvas/README.md) |
| Blender | [BLENDER.md](engines/BLENDER.md); separate application, `STUDIO_BLENDER_BIN` |
| Three.js / p5.js | Base npm install; [Three.js example](../examples/three/), [p5.js example](../examples/p5/) |
| Mermaid | [MERMAID.md](engines/MERMAID.md); optional CLI and local Chromium, `STUDIO_MERMAID_BIN` / `STUDIO_CHROMIUM_BIN` |
| Typst | [TYPST.md](engines/TYPST.md); CLI or optional Python binding, `STUDIO_TYPST_BIN` / `STUDIO_TYPST_PYTHON` |
| OpenSCAD | [OPENSCAD.md](engines/OPENSCAD.md); separate application, `STUDIO_OPENSCAD_BIN` |
| Tone.js | Base npm install; [offline audio/export contract](../engines/tone/README.md) |
| FFmpeg | [FFMPEG.md](engines/FFMPEG.md); separate binary or selected optional wheel, `STUDIO_FFMPEG_BIN` |

The engine guides record the specific optional environments tested here and their limitations. For example, Mermaid can reuse an existing local Chromium/headless shell instead of downloading another browser; Typst/FFmpeg wrappers can use the selected `.venv/media` environment. Those optional installations are not part of the base launch requirement. Check **Engines & plugins** for detected versions, dependency details and explicit probe controls after configuration.

The current Windows machine has eight first-party dependencies available. Blender/OpenSCAD are absent and are not described as render-verified. A different computer's results will differ. See [engine catalog](ENGINE_CATALOG.md).

For optional stronger execution isolation, install/configure Docker yourself and provide an already built local image through an engine manifest. The studio never pulls an image. Container mode is available only for engines with that configuration and is selected explicitly in the UI. See [DOCKER.md](DOCKER.md) for flags, mounts, image compatibility and the real containment test; base studio launch needs no Docker.

## Optional AI

Open **AI assistant** and keep **Local** mode for an independently installed Ollama service or loopback OpenAI-compatible server. Choose an installed local chat model; the studio downloads no model. The IDE works when AI is offline.

To use a separately obtained provider account, explicitly choose **External**, select OpenAI Responses, Anthropic Messages, Gemini's compatibility endpoint or a custom HTTPS OpenAI-compatible service, and configure its base URL, API key and accessible model ID. Enter external model IDs manually; there is no required catalog request. Local and External settings are preserved separately, with no automatic fallback. Review the destination/context and provider-charge notice before sending. Keys default to backend process memory; optional encrypted remembering uses Windows DPAPI only, with no plaintext or browser-storage fallback. See [OLLAMA.md](OLLAMA.md) for setup, privacy, reviewed edits and the recorded small-model acceptance limitation.

## Build and verification commands

```powershell
npm run typecheck
npm run lint
npm test
npm run build
.\.venv\Scripts\python.exe -m pytest -q
npm run licenses:check
npm audit
```

`npm run check` combines frontend lint/type checking/tests/build/bundle budgets and license-metadata validation. Python tests include real engine rendering when a selected dependency is installed; absent engines are explicitly skipped. License metadata is not a legal review. CI also defines a Python dependency audit.

For Python lint/format/audit tools, install the development requirements explicitly:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m ruff check backend engines plugins tests
.\.venv\Scripts\python.exe -m ruff format --check backend engines plugins tests
.\.venv\Scripts\python.exe -m pip_audit -r requirements.txt
```

`npm run format:check` checks frontend/tooling formatting; `npm run format` applies it. These development tools are not needed to launch the application.

Browser end-to-end tests require a separate, explicit browser installation:

```powershell
npm run test:e2e:install
npm run test:e2e
```

On Linux a machine may need Playwright's system libraries; `npx playwright install --with-deps chromium` explicitly installs the browser/dependencies where the package manager and privileges permit it. The test server uses isolated temporary project data and port 8766, rather than the user's normal projects. `npm run benchmark` uses an isolated server at port 8767, records actual measurements and requires a built frontend plus the optional test browser.

To opt into the installed-model acceptance test in PowerShell:

```powershell
$env:STUDIO_TEST_OLLAMA = '1'
.\.venv\Scripts\python.exe -m pytest tests/test_ai_live.py -s
Remove-Item Env:STUDIO_TEST_OLLAMA
```

The live test defaults to an already installed `qwen3.5:2b`; `STUDIO_TEST_MODEL` selects another installed model. It does not download one and does not guarantee the selected model can generate a usable starter. Its recorded local failure is separate from passing deterministic provider/edit tests.

## Troubleshooting

- **Python environment not found:** create `.venv`, install requirements with that exact interpreter, or set `STUDIO_PYTHON` before launch.
- **Port already in use:** stop an old studio or choose a production `STUDIO_PORT`; development Vite uses a strict port 5173 and its default proxy port.
- **Old theme after an update:** restart the production launcher so it rebuilds newer source, then reload the browser. All interface/editor active colors are neutral grayscale.
- **Engine unavailable:** inspect its dependency details and guide. A declared adapter is not proof that the native tool exists or its browser/graphics dependencies work.
- **Render failed:** inspect the output console. Native errors, browser runtime errors and unsupported media remain visible without deleting the previous successful artifact.
- **Browser tests cannot launch Chromium:** run the explicit browser installation, then inspect the Playwright report. This does not affect ordinary studio launch.
- **Project changed outside the editor:** reopen its source before saving rather than overwriting a conflicting revision. AI proposals also reject stale versions.

The cross-platform CI workflow is configured for Windows, macOS and Linux. Local results in this session establish Windows behavior; they are not a claim that all hosted CI jobs have already run. See [acceptance evidence](ACCEPTANCE.md) and [security](SECURITY.md).
