# Engine catalog

Exactly ten first-party engine adapters are registered. Availability is detected locally and is independent of registration. The Windows snapshot for 2026-10-28 has eight dependency-available engines; Blender and OpenSCAD are not installed. Their tests exercise adapter contracts and skip real native rendering. A fresh installation can show fewer available engines until optional tools are installed.

| Engine / ID | Native source | Adapter outputs | Execution / preview | Current local evidence |
| --- | --- | --- | --- | --- |
| [Manim Community](engines/MANIM.md) / `manim` | `.py` and optional `manim.settings.json` | MP4, PNG, GIF | Headless Cairo; video/image viewer | Installed; real native rendering/API tests |
| [Motion Canvas](../engines/motion-canvas/README.md) / `motion-canvas` | `.tsx`, `.ts`, `.jsx`, `.js`, `.mjs`; native scene or project | HTML; browser PNG/WebM | Real Player/Stage; interactive iframe, then image/video | Installed; real bundling, imported SVG and browser animation/recording tests |
| [Blender Python](engines/BLENDER.md) / `blender` | `.py` using `bpy` | PNG, MP4, GLB, BLEND | Headless Python; image/video/model or download | Adapter/unit tests; native rendering skipped because Blender is absent |
| [Three.js example](../examples/three/) / `three` | ES-module `.js`, `.mjs`, `.ts`, `.jsx`, `.tsx` | HTML; browser PNG | Real WebGL scene in isolated iframe | Installed; actual animation/PNG export plus imported PNG, embedded GLTF, TTF and typed-helper browser checks |
| [p5.js example](../examples/p5/) / `p5` | Global-mode `.js` | HTML; browser PNG | Real canvas sketch in isolated iframe | Installed; real bundling/API tests; earlier manual canvas execution |
| [Mermaid](engines/MERMAID.md) / `mermaid` | `.mmd`, `.mermaid` | SVG, PNG, PDF | CLI with local Chromium; image/document viewer | Installed; actual render, malformed-source and math tests |
| [Typst](engines/TYPST.md) / `typst` | `.typ` with local imports/assets | PDF, first-page SVG/PNG | Separate compiler process; document/image viewer | Installed binding; actual PDF/SVG/PNG tests |
| [OpenSCAD](engines/OPENSCAD.md) / `openscad` | `.scad` | STL, 3MF, PNG | CLI; STL model/image or 3MF download | Adapter/unit tests; real outputs skipped because OpenSCAD is absent |
| [Tone.js](../engines/tone/README.md) / `tone` | ES-module `.js`, `.mjs`, `.ts` scheduling function | HTML; browser PCM WAV | `Tone.Offline`, native audio controls and waveform | Installed; actual non-silent synthesis/export and imported local WAV sample browser checks |
| [FFmpeg](engines/FFMPEG.md) / `ffmpeg` | JSON workflow with actual input assets | MP4, WebM, WAV, GIF | Native asset/filter processing; video/audio/image viewer | Installed optional binary; actual output/filter/API tests |

See [ACCEPTANCE.md](ACCEPTANCE.md) for the evidence boundary and final suite results. Each engine has a [portable example project](../examples/). The external `plugins/svg-example` and `examples/plugins/*` demonstrate extensibility; they are separate from the ten first-party adapters.

The explorer can store source and assets for several engines together. An accepted import, supported entrypoint extension, packaged asset and working viewer are separate capabilities. See [file workflows](FILE_WORKFLOWS.md) for exact path conventions, binary/text handling, classic p5 helpers, explicit browser asset imports and format/codec limits. JSX compilation for Three requires source to provide the corresponding JSX runtime; React Three Fiber and a visual component editor are not bundled.

## Browser versus native exports

The studio render job for p5, Three.js, Motion Canvas and Tone.js creates a self-contained HTML bundle. Browser evaluation then produces the actual scene or audio, reports runtime errors and exposes media exports. An HTML build alone is not an audio/video rendering result. Tone's WAV is offline-synthesized 16-bit PCM. Motion Canvas's WebM is real-time, video only; deterministic upstream image-sequence/FFmpeg workflows remain outside this wrapper. Browser-specific audio/video codec support still applies.

Manim uses ordinary Scene subclasses, selected through its settings file when needed. Blender evaluates ordinary `bpy` Python then performs the chosen export. Typst's PDF preserves all pages; its image formats export page one. OpenSCAD 3MF and Blender BLEND use a download fallback because no built-in viewer handles those formats. FFmpeg processes supplied project media and validated filters; it is not treated as a source-animation engine.

## Availability and installation

**Engines & plugins** shows detected versions/dependencies, supported extensions, unavailable reasons and installation guidance. Dependency checks for external plugins require approval before executing their probes. Browser runtimes arrive through the base npm install. Native compilers, FFmpeg, Mermaid's CLI/browser and AI models remain separately installed; startup does not download them.

Use the engine-specific guides above and [installation](INSTALLATION.md). Native wrapper environment overrides include `STUDIO_MANIM_PYTHON`, `STUDIO_BLENDER_BIN`, `STUDIO_MERMAID_BIN`, `STUDIO_CHROMIUM_BIN`, `STUDIO_TYPST_BIN`, `STUDIO_TYPST_PYTHON`, `STUDIO_OPENSCAD_BIN` and `STUDIO_FFMPEG_BIN`. See each guide for exact accepted forms and optional environment locations.

## Future candidates — not implemented or installed by the studio

| Group | Candidates |
| --- | --- |
| 2D graphics | SVG.js, PixiJS, Paper.js, Processing, Nannou, Rough.js |
| Animation / video | MoviePy, Editly, Lottie, VapourSynth, MLT |
| Diagrams | D2, Graphviz, PlantUML, TikZ, Python Diagrams |
| 3D / CAD | JSCAD, CadQuery, build123d, FreeCAD, Babylon.js, POV-Ray |
| Audio | SuperCollider, Csound, Sonic Pi, Strudel, MIDI libraries |
| Scientific graphics | Matplotlib, Plotly, PyVista, VTK |
| Documents / presentations | PptxGenJS, Slidev, Marp, Quarto, Pandoc |
| Maps | CesiumJS, deck.gl, MapLibre |
| Interactive scenes | Phaser, Godot, raylib, Bevy |
| Technical assets | KiCad, fontTools, ImageMagick |

These are expansion candidates from the original brief, not support claims. Evaluate a proven code-driven/headless interface, safe artifact contract, actual rendering tests and redistribution terms before adding one. MIDI needs a synthesizer to become audible output; a MIDI file is not recorded audio. Engine redistribution, generated media, assets and model-weight rights are separate considerations; the [third-party inventory](../THIRD_PARTY_LICENSES.md) records the current distribution boundary.
