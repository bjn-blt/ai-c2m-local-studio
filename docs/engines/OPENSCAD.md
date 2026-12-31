# OpenSCAD

The OpenSCAD adapter invokes the separately installed native command-line tool
to compile standard `.scad` source. It is visible in the engine list when absent;
missing dependencies do not prevent studio startup.

Install [OpenSCAD](https://openscad.org/downloads.html) and put its executable on
PATH, or set `STUDIO_OPENSCAD_BIN` before launching the studio. The adapter also
checks the conventional Windows and macOS application locations. No OpenSCAD
download is performed automatically. The dependency probe runs `--version`.
On Windows the conventional installation's `openscad.com` console wrapper is
preferred so native diagnostics are captured reliably.

Create an OpenSCAD project to start with the supplied constructive solid geometry
example. STL is the default output and uses the universal 3D viewer. 3MF exports
use the download fallback. PNG uses the image viewer, with an automatically
framed, fully rendered 854×480 view.

```powershell
.\.venv\Scripts\python.exe engines/openscad/render.py examples/openscad/main.scad output.stl
.\.venv\Scripts\python.exe engines/openscad/render.py examples/openscad/main.scad output.3mf
.\.venv\Scripts\python.exe engines/openscad/render.py examples/openscad/main.scad output.png
```

The wrapper uses argument arrays and the project source directory as its working
directory, so native `include`/`use` and local model imports remain usable. Source
is portable to ordinary `openscad -o output.stl main.scad` outside the studio.
The studio supplies timeouts, process-tree cancellation, error logs, history, and
export. Native execution uses your user permissions; it is not sandboxed.

PNG export may require graphics/native runtime support even in a command-line
installation. On Linux without a display the wrapper sets Qt's offscreen platform
if the user has not configured one. Some OpenSCAD builds may still require a
virtual display; native errors are reported, never replaced with mock output.

OpenSCAD is absent on the current Windows machine. Unit tests cover override
handling and structured export arguments; actual STL/3MF/PNG integration tests
are explicitly skipped until it is installed. This integration is implemented,
but is not claimed as locally render-verified.

OpenSCAD is GPL-2.0-or-later licensed and is not bundled or redistributed. Original
wrapper code and the included example are MIT licensed. Review the selected
OpenSCAD build and imported asset licenses before redistribution. CLI semantics
follow the official [command-line documentation](https://en.wikibooks.org/wiki/OpenSCAD_User_Manual/Using_OpenSCAD_in_a_command_line_environment).
