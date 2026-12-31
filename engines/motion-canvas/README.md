# Motion Canvas

This adapter bundles actual `@motion-canvas/2d` TSX scenes and runs their generator through the real Motion Canvas `Player` and `Stage`. A default `makeScene2D(function* (view) {…})` scene works directly, as does a `makeProject({scenes: […]})` configuration with relative `?scene` imports. The studio supplies runtime scene names and metadata normally injected by the Motion Canvas Vite plugin. The full upstream editor is not embedded.

Optional named `settings` export: `{width: 960, height: 540, fps: 30, background: '#080808'}`. Resolution is limited to 16–3840 pixels per dimension, frame rate to 1–60. Relative modules and imported images/video/audio are embedded into the HTML. A network request from a scene is blocked by the preview content policy. Use system fonts or embedded assets.

The preview has play/pause, restart, frame seeking and actual PNG snapshots. **Record WebM** plays one iteration while Chromium/Firefox MediaRecorder captures the real canvas. Use **Download WebM** afterward, or **Save WebM to studio** to persist it in history when embedded. Recording is video only; it runs in real time and can drop frames when the browser is throttled, so keep the preview visible. Stop recording manually for interactive slide scenes; an upper limit of five minutes prevents indefinite recording. Use the upstream Motion Canvas FFmpeg exporter for deterministic production MP4/image-sequence workflows. A bundled HTML artifact remains portable without a local development server.

The server render job compiles the standalone player; scene evaluation and rendering occur in the browser and report their own errors. An HTML compilation alone does not prove that the scene rendered successfully.

References: [native scenes](https://motioncanvas.io/docs/quickstart/), [Motion Canvas rendering](https://motioncanvas.io/docs/rendering/), [official player implementation](https://github.com/motion-canvas/motion-canvas/blob/v3.17.2/packages/player/src/main.ts). Motion Canvas is MIT licensed. Core and 2D packages are installed through npm and pinned together at 3.17.2.
