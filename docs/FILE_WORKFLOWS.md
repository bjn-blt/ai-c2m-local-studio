# Source files, assets and engine entrypoints

Projects are ordinary source folders. The explorer separates editable UTF-8 text from binary assets, shows folders and marks the selected engine entrypoint with **ENTRY**. Importing a file preserves its bytes; it does not convert it into source accepted by every engine. Three separate questions apply:

1. Can the studio store and download this file? Most files can be imported within the limits below.
2. Can the active engine use it as its entrypoint or an asset? The engine's declared source extensions and actual asset APIs decide this.
3. Can the studio preview it? Content detection and installed viewers decide this independently of the engine and filename.

## Everyday file operations

Use **Import files**, folder import or drag-and-drop to review source and assets together. The import dialog preserves relative paths, allows a destination folder and lets you edit individual destinations. Existing files default to **Skip**; choose **Replace saved file** explicitly after reviewing a collision. A stale file revision rejects the replacement, and ordinary write failures roll back the batch rather than leave partial replacements.

The explorer supports filtering, collapsible folders and file/folder actions. **Rename or move** accepts another project-relative path. Moving the active entrypoint, or its containing folder, updates the manifest's entrypoint. It does not rewrite import statements, JSON asset paths or filenames inside source; update those references yourself. Deleting the entrypoint or its containing folder is blocked until you choose a different entrypoint. Empty folders survive portable ZIP export/import.

Use **Set as entrypoint** for an existing editable source file whose extension the active engine accepts. Opening a tab does not change what **Run** executes. You can keep helper modules, assets and source for other engines in the same project. Changing engines preserves existing files; a new starter is created only at the chosen new path.

Text opens in Monaco with independent file models and undo history. Recognized images, media, documents and models can use a read-only asset preview; supported text formats such as SVG/OBJ also retain source editing. Binary or oversized text files remain downloadable. Imported HTML is never executed as a studio-origin document or treated as an approved interactive render.

Save or review unsaved drafts before structural changes. Imports, moves and deletions use checked revisions and revoke remembered execution trust; they do not run code. Structural operations wait while a render is active. Hidden metadata, managed dependency directories, symbolic links and junctions cannot be managed through these controls. Paths use forward slashes and reject traversal, absolute paths and nonportable reserved names.

Current limits are 20 MiB per imported file, 64 MiB and 50 files per batch, and 2,000,000 bytes for editable source. Larger files can remain stored/downloadable without loading Monaco. The explorer caps projects at 5,000 files; folder operations also bound descendant counts. Portable project ZIPs have separate archive limits. No file operation is a crash-atomic filesystem transaction against power loss or an independent native writer.

## The ten engine contracts

The engine catalog exposes `input_extensions`, `asset_extensions` and `file_guidance`. Source extensions define which entrypoints the adapter accepts. Asset extensions are guidance about useful inputs, not a guarantee that every file or codec with that suffix is valid or that an asset is loaded automatically.

| Engine | Entrypoint | Asset and helper contract |
| --- | --- | --- |
| Manim | Python `.py` | Ordinary Python modules and explicitly referenced images/SVG/audio through installed Manim APIs. Relative paths use the entrypoint directory. `manim.settings.json` beside the entrypoint takes precedence, otherwise the project-root settings file is used. Custom fonts/LaTeX require their own setup. |
| Motion Canvas | `.tsx`, `.ts`, `.jsx`, `.js`, `.mjs` | Native scene or project exports; relative scene/helper modules and `?scene` imports. Explicit asset imports are embedded. JSX uses Motion Canvas's own JSX runtime. Recorded WebM remains video only. |
| Blender | Python `.py` | Ordinary Python and `bpy` asset-loading APIs. A `.blend` file is an asset/output, not an executable entrypoint; the wrapper starts from factory settings and does not automatically open imported scenes. Native Blender is absent on the recorded local machine, so these asset paths are not claimed as live-render verified. |
| Three.js | `.js`, `.mjs`, `.ts`, `.jsx`, `.tsx` | ES modules, explicit asset imports and author-selected Three loaders. JSX compiles when source supplies its matching runtime; React Three Fiber is not supplied. Relative runtime URL strings are not automatically packaged. |
| p5.js | Global-mode `.js` | Classic callbacks remain global. Referenced project assets are packaged; `studioInclude()` loads explicit classic JavaScript helpers. This is not an ES-module or TypeScript p5 adapter, and `p5.sound` is not included. See below. |
| Mermaid | `.mmd`, `.mermaid` | Mermaid diagram source. The maintained wrapper provides CLI/browser configuration and a monochrome theme; it is not a general asset bundler or Markdown document processor. Remote images/fonts are not a portable offline asset contract. |
| Typst | `.typ` | Relative `.typ` imports and explicitly referenced local images/data within the snapshot project root, including a nested entrypoint with shared parent assets. Font files are not automatically registered merely by importing them into the explorer. Package downloads remain the compiler's responsibility. |
| OpenSCAD | `.scad` | Native `include`/`use` and geometry/data import APIs resolve through the installed compiler and entrypoint location. There is no automatic conversion from imported meshes to SCAD source. OpenSCAD is absent locally, so real imported-asset rendering remains conditional. |
| Tone.js | `.js`, `.mjs`, `.ts` | ES modules exporting the scheduling function; explicit audio imports become embedded URLs. Await sample loading inside the async scheduling function before scheduling playback. |
| FFmpeg | Workflow `.json` | Structured recipe selecting real image/video/audio assets by project-root-relative path, including when the recipe is nested. Supported decoding depends on the selected FFmpeg build. The wrapper accepts validated fields/filters, not arbitrary CLI arguments or unrelated JSON. |

Native source can use `STUDIO_PROJECT_ROOT` to find the current immutable snapshot root. Native execution still has the user's filesystem/network permissions; copied project files are not a permission sandbox. Browser module imports resolve relative to the importing module. Project-local `node_modules` is omitted from snapshots; browser adapters use the studio's installed dependencies and do not install a project's npm dependencies automatically.

## Three.js, Motion Canvas and Tone asset imports

Import resources explicitly so esbuild can place them in the portable HTML:

```ts
import imageUrl from './assets/picture.png';
import sampleUrl from './assets/note.wav';
import modelUrl from './assets/triangle.gltf';
import fontUrl from './assets/icons.ttf';
import shader from './shaders/fragment.glsl';
import settings from './settings.json';
```

The shared loaders package common image, audio, video, font and model files as data URLs. GLSL/WGSL, vertex/fragment shader, TXT and CSV imports become text; JSON uses esbuild's JSON loader. Author code must pass the imported value to an appropriate engine API. For example, use an imported image URL with `THREE.TextureLoader` or Motion Canvas `Img`; await `Tone.Player.load(sampleUrl)` within the offline scheduling function; load an imported font with `FontFace` before using it.

An expression such as `load('./assets/picture.png')` is a runtime string, not a module import, and is not rewritten for these three engines. `new URL(..., import.meta.url)`, Vite-only asset conventions and remote imports are not a promised compatibility layer. Missing explicit imports fail compilation instead of shipping an unresolved file reference.

Embedding bytes does not prove that a browser can decode every format. Browser tests verify a real PNG, self-contained GLTF with embedded buffer, TTF font, sampled WAV and SVG image. Other packaged codecs/assets remain dependent on the consumer API and browser. GLTF resources must be self-contained: separate relative `.bin`/texture graphs and OBJ/MTL dependencies are not automatically collected or rewritten. A model loader must be imported by source; importing model bytes does not add one.

Preview policy permits embedded `data:`/`blob:` fetches, images, media and fonts while blocking HTTP(S) network requests. This lets sample/model/font decoding work without opening network access. Browser errors, including asynchronous Three loader failures, appear separately from a successful HTML compilation.

## p5 assets and classic helpers

Ordinary literal paths in supported p5 loading APIs are mapped to embedded project files:

```js
studioInclude('./helpers/palette.js');
let imageAsset;
function preload() {
  imageAsset = loadImage('./assets/picture.png');
}
function setup() {
  createCanvas(640, 400);
  image(imageAsset, 0, 0);
}
```

`studioAsset('./assets/picture.png')` explicitly returns a packaged URL for other APIs. `studioInclude('./helpers/palette.js')` evaluates a classic helper once; helpers share the sketch's global environment and do not accept ES `import`/`export` syntax. Paths resolve from the sketch entrypoint. Only literal referenced files and transitive classic helpers are collected; unused project assets are not copied wholesale into the HTML.

For computed paths, declare additional project-root-relative files in `p5.assets.json`:

```json
{"files":["assets/frame-1.png","assets/frame-2.png"]}
```

The p5 packager bounds embedded files to 20 MiB each, 64 MiB total and 256 files. Imported fonts, sound/video formats and shaders still depend on the relevant browser/p5 API. Tone.js is the maintained audio-synthesis engine; adding an audio file does not install `p5.sound`.

See the [engine catalog](ENGINE_CATALOG.md), [preview system](PREVIEW_SYSTEM.md), [security model](SECURITY.md) and [verification workflow](TESTING.md). Native engine installation and codec support remain separate from file management.
