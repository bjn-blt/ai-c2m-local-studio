# Architectural decisions

## Exactly ten first-party engines

The initial set is Manim, Motion Canvas, Blender, Three.js, p5.js, Mermaid, Typst, OpenSCAD, Tone.js and FFmpeg. Optional runtimes are detected independently so a missing installation cannot block launch. The external SVG example and SDK examples prove extension paths without increasing that first-party count. Registration does not imply successful rendering on a machine lacking the engine.

## Native source and filesystem projects

Python, JavaScript, TSX, Mermaid, Typst and SCAD remain the source of truth. FFmpeg uses a validated media-processing recipe because it operates on input assets and filters. Small JSON project manifests and source directories provide portability without introducing a database. Portable ZIP imports validate paths and clear imported execution trust.

## One local origin by default

FastAPI serves the production frontend and API at loopback port 8765. The launcher builds stale/missing frontend assets, prints the URL and opens the browser. Vite's separate port is reserved for explicit development mode. This reduces the everyday launch surface and keeps the install independent of heavy native engines and models.

## Small monochrome interface

React, Monaco and Lucide provide the editor shell. Small components and plain CSS keep the interface monochrome. Neutral grays and white on near-black leave color to the rendered media. Users can resize or hide panels and reach common actions through the command palette and keyboard shortcuts.

## Engines and previews stay independent

Manifests and SDK adapters produce typed artifact metadata. The backend identifies known file content; the frontend resolves a viewer from format/capability. Unknown files preserve download access. New formats use separate preview registrations or sandboxed HTML preview plugins. Adding an engine that emits a supported format needs no core viewer edit or frontend rebuild.

## Explicit trust with controlled process lifetime

Subprocesses use argument arrays and one render slot. Unique source snapshots/output directories, cancellation, timeout handling, Windows job objects and POSIX process groups prevent many lifecycle/stale-output problems. They do not remove native filesystem or network privileges. Permission/resource declarations are not represented as a general security sandbox. The optional Docker path supplies a separately configured local image with restricted mounts, network and resources; it never pulls an image or silently changes execution mode. A real containment/export test is recorded separately from command tests and from ten-engine native coverage. See [DOCKER.md](DOCKER.md).

## Browser engines export real media

Three.js and p5.js bundle local runtimes into HTML and expose snapshots. Tone.js synthesizes actual offline audio and exports PCM WAV. Motion Canvas executes actual native TSX generator scenes and records its canvas as WebM. Browser recording is real-time and can drop frames; it is not described as a deterministic offline MP4 pipeline. Exported media can be persisted through a validated bridge, while HTML remains portable.

## Versioned local plugin SDK

API version 1 includes declarative CLI manifests, Python/Node adapter contracts and optional lifecycle hooks. External modules run in child processes after execution approval, not during manifest listing. Engine and preview plugin APIs are separate. Forced cancellation cannot promise plugin cleanup code will run; studio process termination and temporary-directory cleanup remain the fallback.

## Local AI by default, external AI by explicit choice

Ollama remains the default, with a loopback OpenAI-compatible alternative and no cloud account requirement. Separate preserved Local/External profiles make switching deliberate without discarding local setup. External mode supports OpenAI Responses and Anthropic Messages through native adapters, and Gemini/custom services through documented OpenAI-compatible Chat Completions. Manual external model IDs avoid coupling the UI to changing vendor catalogs. The same grayscale interface identifies the destination, enabled context and potential charges before explicit Send; failure never silently selects a different provider.

Credentials stay in backend process memory unless the user explicitly chooses Windows DPAPI remembering. There is no plaintext settings/browser-storage fallback. Scoping by complete normalized endpoint and protocol prevents a custom URL or path change from inheriting another service's key. A connection identity prevents stale browser tabs from sending context to a newly selected external destination. Public HTTPS address validation and pinned connections keep external-provider configuration separate from loopback services; redirects and ambient proxies are disabled.

Context remains explicit and bounded in both modes. Single-file drafts and multi-file proposals require review; stale originals are rejected. Approved file application revokes remembered execution trust and never starts rendering. A model's invalid code or JSON is reported as a model-quality limit, not silently executed or automatically retried. Controlled protocol tests do not establish paid-provider access or live output quality.

## Evidence-based release status

Real render tests run only when their dependencies exist; absent dependencies produce skips. Browser tests exercise actual viewers and exports. A configured cross-platform CI matrix is recorded separately from an executed cross-platform result. Documentation and dependency inventories support release preparation; no GitHub publishing, binary redistribution or model download happens automatically. The [acceptance record](ACCEPTANCE.md) remains the source for incomplete or conditional requirements.
