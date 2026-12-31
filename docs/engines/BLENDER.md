# Blender Python

Blender is registered as a built-in engine even when it is absent. It is
separately installed and does not block studio startup. This integration uses
ordinary Python scripts and headless Blender; there is no graphical modeling
workflow in the studio.

## Installation

Install [Blender](https://www.blender.org/download/) separately. No large native
download is performed automatically. Add its executable to PATH or configure it
before launching the studio:

```powershell
$env:STUDIO_BLENDER_BIN = 'C:\Program Files\Blender Foundation\Blender 4.5\blender.exe'
npm run studio
```

The adapter also checks conventional Blender Foundation installation folders on
Windows, `/Applications/Blender.app` on macOS, and conventional Linux executable
locations. An explicit override takes precedence. The status probe runs
`blender --version` with a short timeout and reports the discovered version.

Blender 4.2+ is the intended baseline. Blender is absent in the current verified
environment, so native integration tests are **skipped**, and the adapter is
not labeled as locally render-verified. Install it and run the tests below to
verify the selected version and graphics environment.

## Source and export

Create a Blender Python project. The supplied `main.py` builds a lit, monochrome
torus scene with a camera, floor, and optional two-second animation using
Blender's `bpy` API. It uses CPU Cycles and modest draft settings. Edit source
directly to change geometry, lighting, materials, animation, or render quality.

The source should create a scene and assign `bpy.context.scene.camera`; it does
not need to call a render operator. After evaluating the source, the adapter
exports the chosen format:

| Format | Behavior | Preview |
| --- | --- | --- |
| PNG (default) | Render the current frame | Universal image viewer |
| MP4 | Render `frame_start` through `frame_end` with H.264 | Universal video viewer |
| GLB | Export visible scene objects using Blender's glTF exporter | Universal model viewer |
| BLEND | Save the scene as an editable Blender file | Download fallback |

The source has normal project imports and file paths relative to its containing
directory. `STUDIO_OUTPUT` is available as an optional global string containing
the selected output path. Standard scripts that do not refer to that global
remain portable outside the studio.

```powershell
.\.venv\Scripts\python.exe engines/blender/render.py examples/blender/main.py output.png
.\.venv\Scripts\python.exe engines/blender/render.py examples/blender/main.py output.mp4
.\.venv\Scripts\python.exe engines/blender/render.py examples/blender/main.py output.glb
.\.venv\Scripts\python.exe engines/blender/render.py examples/blender/main.py output.blend
```

## Execution and validation

The wrapper starts Blender with `--background`, `--factory-startup`,
`--disable-autoexec`, and `--python-exit-code 1`. Python error handling is
configured before the driver script runs. The driver executes the requested
project script, applies the selected output settings, and performs the export.
Errors and native progress are streamed through the studio console.

These switches provide predictable startup; they do not sandbox the explicitly
executed project Python. Trusted native code retains your user permissions. The
studio controls the wrapper process tree and enforces cancellation/timeouts.
Blender's internal render settings can be expensive; start with the example's
draft quality before raising samples or resolution.

Run adapter and real integration tests with:

```powershell
.\.venv\Scripts\python.exe -m pytest tests/test_native_engines.py -q
```

When Blender is installed, tests produce actual PNG, MP4, and GLB files and
validate their signatures. When it is absent, these cases are explicitly
skipped. Unit tests exercise dependency overrides and the ordered command-line
arguments without pretending that these are actual renders.

The studio's adapter code is MIT licensed. Blender is GPL licensed and is not
redistributed with the studio. Blender application redistribution and imported
asset licenses need their own review. See
[Blender's license](https://www.blender.org/about/license/) and the official
[command-line rendering manual](https://docs.blender.org/manual/en/latest/advanced/command_line/render.html).
