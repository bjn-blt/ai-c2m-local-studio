# AI C2M Studio

Write code, run a renderer and inspect the result side by side. AI C2M Studio is a local creative coding environment for animation, 3D scenes, audio, video, diagrams and documents. Projects are ordinary folders on your computer. You can work without an AI account or connect a local model or external provider.

[Getting started](#run-from-source) · [Windows desktop](docs/DESKTOP.md) · [Engines](#rendering-engines) · [Examples](examples/) · [AI setup](docs/OLLAMA.md) · [MIT license](LICENSE)

![The AI C2M Studio editor and a live p5.js preview of a radial sketch](docs/images/desktop-smoke.png)

## Run from source

Use **Node.js 24** or a current Node.js 22 release (22.13 or later), **npm 10+** and **Python 3.12**. From the project root, choose your platform.

**Windows PowerShell**

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
npm run studio
```

**macOS and Linux**

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci
npm run studio
```

The launcher builds the interface and opens [127.0.0.1:8765](http://127.0.0.1:8765). Stop the server with Ctrl+C. For development with hot reload, use `npm run studio:dev`. See [installation and troubleshooting](docs/INSTALLATION.md) for interpreter, port and data directory settings.

**Try your first render.** Choose **New project**, select **p5.js**, name the project and create it. Review the starter, choose **Run** and approve execution. Change the loop count in `main.js`, run again and use **Download PNG** to save a frame. This works with the base installation.

**Windows desktop.** [Build the x64 installer](docs/DESKTOP.md#build-from-source) to launch the studio from the Start Menu. The installed app includes its own Python and Node.js runtimes. The source repository excludes generated installers and local projects.

## Rendering engines

Four browser engines work after the base installation. The remaining adapters stay visible and show setup instructions when their tools are missing. Each engine has a [starter project](examples/).

| Engine | Source | Output | Setup |
| --- | --- | --- | --- |
| [Manim Community](docs/engines/MANIM.md) | Python | MP4, PNG, GIF | Separate Python environment |
| [Motion Canvas](engines/motion-canvas/) | TypeScript / TSX | Interactive HTML, PNG, WebM | Included |
| [Blender](docs/engines/BLENDER.md) | Python / bpy | PNG, MP4, GLB, BLEND | Blender |
| [Three.js](examples/three/) | JavaScript / TypeScript | WebGL HTML, PNG | Included |
| [p5.js](examples/p5/) | JavaScript | Canvas HTML, PNG | Included |
| [Mermaid](docs/engines/MERMAID.md) | Mermaid | SVG, PNG, PDF | CLI and Chromium |
| [Typst](docs/engines/TYPST.md) | Typst | PDF, first-page SVG or PNG | CLI or Python binding |
| [OpenSCAD](docs/engines/OPENSCAD.md) | SCAD | STL, 3MF, PNG | OpenSCAD |
| [Tone.js](engines/tone/) | JavaScript / TypeScript | Interactive HTML, PCM WAV | Included |
| [FFmpeg](docs/engines/FFMPEG.md) | JSON workflow | MP4, WebM, WAV, GIF | FFmpeg |

Browser engines generate self-contained HTML. The preview can capture frames, synthesize audio or record video where supported. Motion Canvas records video-only WebM in real time, so browser throttling can drop frames. See the [engine catalog](docs/ENGINE_CATALOG.md) for formats and limitations.

## Working in the studio

- **Files** — Import files and folders, review name conflicts, move assets and choose an engine entrypoint. Tabs retain drafts and undo history. Transfer projects as ZIP archives. See [file types and workflows](docs/FILE_WORKFLOWS.md).
- **Preview and export** — Inspect images, audio, video, PDFs, 3D models and interactive output. Follow live logs, cancel a render or reopen a previous result. See the [preview system](docs/PREVIEW_SYSTEM.md).
- **Optional AI** — Use Ollama or a local OpenAI-compatible server. External mode supports OpenAI, Anthropic, Gemini and custom OpenAI-compatible HTTPS endpoints. Review the destination and context before sending. Provider charges may apply. Review edits before applying them and approve rendering separately. See [AI setup and key storage](docs/OLLAMA.md).
- **Extensions** — Register engines and preview plugins through manifests. Find version checks, runtime availability and settings under **Engines & plugins**. See the [plugin guide](docs/PLUGIN_DEVELOPMENT.md).

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| Save | Ctrl+S | Cmd+S |
| Run | Ctrl+Enter | Cmd+Enter |
| Open projects | Ctrl+O | Cmd+O |
| Command palette | Ctrl+Shift+P | Cmd+Shift+P |

## Security and project data

Keep the service on loopback. **Native renderers and plugins run with your account's filesystem and network permissions.** Review unfamiliar code before approving it. The [trust model](docs/SECURITY.md) describes the controls and [optional Docker isolation](docs/DOCKER.md). Follow [SECURITY.md](SECURITY.md) for private vulnerability reports.

Back up `studio-data/` when running from source or `%APPDATA%\AI C2M Studio\studio-data` on Windows desktop. These folders hold your local projects, settings and render history.

## Development status

Version 0.1.0 is a development release. The desktop build targets Windows x64. Native Blender and OpenSCAD rendering, live AI output quality and cross-platform coverage have [documented limits](docs/ACCEPTANCE.md). Check the workflow results for the commit you use.

After the base installation, run `npm run check`, `npm run desktop:test` and `python -m pytest -q` with your virtual environment activated. The [testing guide](docs/TESTING.md) covers optional browser, renderer and integration tests.

[Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) · [Performance](docs/PERFORMANCE.md) · [Release checklist](docs/PUBLISHING.md)

## Author and license

Created by [Baizhan Baibolat](https://github.com/bjn-blt). The original studio code and examples are available under the [MIT License](LICENSE). Third-party libraries, engines, models and assets retain their own licenses. See the [third-party notices](THIRD_PARTY_LICENSES.md) and [dependency inventory](docs/DEPENDENCY_LICENSES.md).
