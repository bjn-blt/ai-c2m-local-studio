# Third-party software and redistribution

Baizhan Baibolat licenses the original AI C2M Studio code and examples under the [MIT license](LICENSE). Dependencies, runtime binaries, fonts, models and imported assets keep their own licenses. The source checkout contains dependency manifests and a lockfile. Installed packages and generated desktop builds are excluded from Git.

The generated [dependency inventory](docs/DEPENDENCY_LICENSES.md) records versions and declared license metadata from `package-lock.json` and the Python environment. Regenerate it with `npm run licenses`; validate available metadata with `npm run licenses:check`. Metadata checks do not replace reading the applicable license and notices.

## Browser dependencies

| Dependency | Declared license | Distribution in this project |
| --- | --- | --- |
| React, Monaco Editor, Three.js, Tone.js, Motion Canvas | MIT | The app build or generated browser artifacts include the relevant runtime code. |
| Lucide React | ISC | Its license file also credits the MIT-licensed Feather portions. |
| p5.js | LGPL-2.1 | Included locally in p5 HTML exports, with its upstream header. Retain the LGPL license and applicable notices, and meet source/replacement obligations when redistributing it or a modified version. |
| PDF.js (`pdfjs-dist`) | Apache-2.0 | Lazy PDF viewer and a local worker. Preserve upstream license and notice requirements. PDF.js also includes separately licensed optional font/CMap assets; consult its installed license files if redistributing those assets. |
| Vite, esbuild, TypeScript, Vitest, ESLint, Playwright and development dependencies | See inventory | Development/build/test tools. Playwright downloads its own test browser separately when explicitly requested. Its browser binaries have their own notices. |

Unmodified license files live inside each installed npm package. `npm ci` restores exact locked package versions. Self-contained HTML can embed third-party runtime code; distributing such an HTML file may carry obligations beyond distributing only the user's sketch or scene source.

## Windows desktop builds

The x64 package includes Electron and Chromium, a Node.js executable for rendering, a portable Python 3.12 interpreter with selected packages, and JavaScript libraries. The build can also include the Typst Python binding. Check `resources/studio/desktop-resources.json` for each package's actual inventory.

- Electron and Chromium ship with `LICENSE.electron.txt` and `LICENSES.chromium.html` next to the application executable.
- Node.js and Python ship with their upstream licenses in `resources/runtime/node` and `resources/runtime/python`. The Python packages retain their installed distribution metadata.
- The compiled editor and viewers have notices in `resources/studio/third-party-notices`. Render-time npm packages retain their files in `resources/studio/node_modules`, including the p5.js license and library source.

## Engine integrations

| Engine | Project's declared license | Notes |
| --- | --- | --- |
| Manim Community | MIT | Its optional dependencies, including FFmpeg and LaTeX tools, have separate terms. |
| Motion Canvas | MIT | The integration uses its real browser runtime from npm. |
| Blender | GPL-3.0-or-later | Installed separately; invoked headlessly through Python scripts. A distributor bundling Blender must review its GPL obligations. |
| Three.js | MIT | Browser runtime installed through npm. |
| p5.js | LGPL-2.1 | Browser runtime installed through npm; see above. |
| Mermaid | MIT | CLI/browser dependencies are installed separately for native diagram rendering. |
| Typst | Apache-2.0 | A separate CLI or Python binding for source installs. Windows builds may include the binding. Document fonts and other assets have their own terms. |
| OpenSCAD | GPL-2.0-or-later | Installed separately; invoked through its CLI. |
| Tone.js | MIT | Browser audio runtime installed through npm. |
| FFmpeg | LGPL-2.1-or-later by default; build-dependent | Enabling GPL components changes the applicable license; nonfree build options can affect redistributability. Inspect the exact binary's `ffmpeg -L` and build configuration. |

The desktop build leaves the Manim, Blender, OpenSCAD, Mermaid and FFmpeg command-line tools external. Electron has its own media libraries. Review the actual binaries and their notices when redistributing a build. Assets, fonts, samples and plugins can impose additional conditions on the resulting media.

## AI models, examples, and assets

No AI model weights are bundled or downloaded automatically. Ollama and each separately installed model have their own licenses. Original examples and the FFmpeg image and audio fixtures in this repository are covered by the studio's MIT license unless a file states otherwise. Imported assets remain subject to their original terms. This repository does not claim rights to user-provided files.

Before publishing a packaged distribution, retain all applicable notices and review the licenses of the exact files included in that distribution. The inventory supports that review and does not provide legal advice.
