# AI C2M Studio for Windows

The desktop edition opens AI C2M Studio in its own application window. It starts and stops its private local service automatically; ordinary use does not require a terminal, a separate Python installation, Node.js or a browser tab. The black-and-white interface and local project workflow are the same as the web edition.

## Open the application

The source checkout excludes generated installers. [Build the Windows x64 installer](#build-from-source) and run `release/AI-C2M-Studio-Setup-0.1.0-x64.exe`. It offers a per-user installation and creates **AI C2M Studio** shortcuts in the Start Menu and on the desktop. After installation, open either shortcut. Opening the shortcut again brings the existing window forward.

The unpacked application can also be started directly from `release/win-unpacked/AI C2M Studio.exe`. Keep the complete `win-unpacked` folder together: the executable needs its adjacent resources and runtime files. This folder is suitable for a portable copy; copying only the executable is not sufficient.

Closing the window stops its local service and active renders. Save pending edits before closing. The desktop edition uses a separate loopback port from the repository's usual `http://127.0.0.1:8765`; no fixed browser URL is needed to open it.

## Projects, settings and logs

The default project data location is:

```text
%APPDATA%\AI C2M Studio\studio-data
```

Use **File → Open projects folder** to open it in Explorer. Press **Alt** to reveal the application menu if it is hidden. Back up the complete `studio-data` folder to preserve project files, imported assets, render history and saved settings. Uninstalling the application leaves this data in place.

When an existing repository workspace is migrated, its data is copied to the desktop profile only if the destination does not already exist. The original workspace remains untouched. Copied projects require execution approval again before running native code. The migration does not merge or overwrite newer desktop projects.

Desktop runtime settings live in `%APPDATA%\AI C2M Studio\desktop-settings.json`; diagnostics are in the neighboring `logs` folder. **Help → Open logs folder** opens it directly. Close the app before editing its settings. A custom `dataDirectory` must be an absolute path; do not point two running copies at the same data folder.

## Engines and AI

The current Windows package includes Node.js, Python and the dependencies for **Three.js, p5.js, Tone.js, Motion Canvas and Typst**. Typst is included when its optional Python binding is present on the build machine; other builds may include only the four browser engines. The exact included versions and engine list are recorded in `resources/studio/desktop-resources.json` next to the installed executable.

**Manim, Blender, OpenSCAD, Mermaid and FFmpeg** remain optional external engines. Install the engines you need separately and open **Engines & plugins** to check availability. Existing installations can be configured in `desktop-settings.json` without changing the bundled runtimes. For example:

```json
{
  "preferredPort": 18765,
  "engineEnvironment": {
    "STUDIO_MANIM_PYTHON": "C:\\path\\to\\manim-environment\\Scripts\\python.exe",
    "STUDIO_FFMPEG_BIN": "C:\\path\\to\\ffmpeg.exe",
    "STUDIO_BLENDER_BIN": "C:\\Program Files\\Blender Foundation\\Blender\\blender.exe"
  }
}
```

Use real paths for this machine. Additional supported overrides are `STUDIO_MANIM_BIN`, `STUDIO_TYPST_BIN`, `STUDIO_TYPST_PYTHON`, `STUDIO_OPENSCAD_BIN`, `STUDIO_MERMAID_BIN`, `STUDIO_CHROMIUM_BIN` and `STUDIO_PLUGIN_DIRS`. The last accepts semicolon-separated plugin folders. See the individual [engine guides](ENGINE_CATALOG.md) for prerequisites and contracts. Restart the desktop app after changing configuration.

The workspace installation helper can retain existing engine paths under the repository's `.venv` or `.tools` folders. Keep those folders, or configure independent engine installations, before removing the source workspace. The bundled application and its included engines do not need the source workspace.

The AI assistant still offers **Local** and **External** modes. Local AI requires an independently installed local server/model. External AI requires a provider account, endpoint, model and API key. No model, account or API credit is included. Remembered credentials use the same Windows user account's encrypted storage.

## Build from source

Desktop packaging targets **Windows x64**. Use Node.js 24 or a current 22.x release (22.13 or newer), npm 10+ and a full installation of Python 3.12 x64. The installer includes Electron 45. From a fresh checkout, run the following commands in PowerShell.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
npx install-electron
npm run desktop:dist
```

`desktop:dist` runs `desktop:pack` to build the interface, stage dependencies under `desktop-build`, package the application and verify its resource hashes. It then builds the NSIS installer from that verified unpacked application. Staging can also be run separately with `npm run desktop:prepare` after building the interface. It does not copy user projects, API keys, local environment files or development virtual environments into the application. Build tools may download their packaging dependencies during a build; launching the finished app does not install dependencies.

To install this workspace's build and copy its existing projects into the desktop profile, run `node scripts/install-desktop.mjs` after packaging. The helper preserves original data and never overwrites an existing desktop data folder. It can retain this machine's already installed optional engine paths in desktop settings; those external engines are not embedded in the installer.

Run the desktop checks with:

```powershell
npm run desktop:test
npm run desktop:verify
npm run desktop:smoke
```

`desktop:verify` checks the packaged notices and verifies the hashes of staged runtime and library files. `desktop:smoke` launches the packaged executable in an isolated temporary profile with system Node and Python removed from its PATH, then checks rendering and shutdown. Its screenshot and JSON report go to `test-results/`. Normal desktop projects remain untouched.

The local installer is unsigned. A verified publisher identity requires Windows code signing for a distributed release. Local verification results and remaining platform limits are recorded in the [QA walkthrough](QA_WALKTHROUGH.md) and [acceptance record](ACCEPTANCE.md).
