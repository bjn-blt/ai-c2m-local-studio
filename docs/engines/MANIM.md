# Manim Community

Manim is registered even when it is not installed. The Engines panel reports its
availability and installation version. The studio does not import Manim during
startup or require it for other engines.

## Installation

Install it in a separate environment. From the studio root on Windows:

```powershell
.\.venv\Scripts\python.exe -m venv .venv/manim
.\.venv\manim\Scripts\python.exe -m pip install "manim==0.22.1"
```

The adapter automatically finds this environment. It is ignored by Git and is
separate from backend dependencies. On the tested Windows machine this selected
installation occupies approximately 352 MiB. It downloads Python packages and
native wheels; it does not download LaTeX, Blender, or AI models.

On macOS/Linux, use `.venv/bin/python` and `.venv/manim/bin/python` in the same
commands. Some operating systems need native Cairo/Pango development libraries;
follow the [official installation guide](https://docs.manim.community/en/stable/installation/uv.html).

For an existing install, configure an interpreter before starting the studio:

```powershell
$env:STUDIO_MANIM_PYTHON = 'C:\path\to\manim-env\Scripts\python.exe'
npm run studio
```

Alternatively set `STUDIO_MANIM_BIN` to the Manim executable, or place `manim` on
PATH. An explicit override takes precedence; an invalid override produces an
unavailable status rather than silently using a different installation.

## Workflow

Create a Manim Community project, edit `main.py`, and render. The provided
black-and-white example uses Cairo, `Text`, shapes, and native animations. It
requires no LaTeX installation. `Tex` and `MathTex` need a separately installed
LaTeX toolchain; errors from that toolchain appear in the render console.

`manim.settings.json` configures the selected scene and render quality:

```json
{
  "scene": "StudioScene",
  "quality": "l",
  "width": 854,
  "height": 480,
  "fps": 15
}
```

Only `scene`, `quality`, `width`, `height`, and `fps` are accepted. Quality supports
Manim's `l`, `m`, `h`, `p`, and `k` presets. Width and height must be supplied
together and be even; fps must be an integer from 1 to 120. The default is the
low-quality draft preset. Source remains ordinary Python and can import other
project files. If the settings file has no scene selection, the adapter chooses
`StudioScene`, then a sole Scene subclass. Multiple scenes require an explicit
selection. Discovery parses Python declarations without executing source.

MP4 is the default output and uses the universal video viewer. PNG and GIF use
the image viewer. All outputs are downloadable through the standard artifact
contract. A video scene needs at least one `play()` or `wait()` call.

The standalone adapter accepts all supported export extensions:

```powershell
.\.venv\Scripts\python.exe engines/manim/render.py examples/manim/main.py output.mp4
.\.venv\Scripts\python.exe engines/manim/render.py examples/manim/main.py output.png
.\.venv\Scripts\python.exe engines/manim/render.py examples/manim/main.py output.gif
```

Outside the studio, the example is directly usable with Manim:

```powershell
.\.venv\manim\Scripts\python.exe -m manim -ql examples/manim/main.py StudioScene
```

## Execution and validation

The adapter invokes Manim's documented CLI with argument arrays, the Cairo
renderer, no external preview window, and an isolated per-job media directory.
It copies exactly one completed artifact to the studio output path and removes
temporary partial movies after completion or failure. The studio manages the
process tree, cancellation, timeout, history, and export. Source runs with your
user permissions in trusted native mode; a Python environment is not a sandbox.
After a forced cancellation, the studio invokes the manifest's cleanup command.
The wrapper verifies its output ownership record and a matching temporary-directory
marker before deleting the interrupted render's media. Arbitrary paths and
symbolic-link cleanup targets are rejected.

The dependency probe reads installed distribution metadata in the selected
interpreter to avoid importing graphics/scientific packages during startup.
An actual render is the definitive check for working native dependencies.

Automated tests cover safe scene discovery, settings validation, command
arguments, artifact collection, explicit configuration, error reporting, actual
MP4/PNG/GIF rendering, and API preview/export. Real-render tests skip when Manim
is absent. Manim Community 0.22.1 was actually tested on Windows/Python 3.12.

Manim Community is MIT licensed and separately installed. Project fonts, music,
and other imported assets retain their own licenses. See
[Manim CLI configuration](https://docs.manim.community/en/stable/guides/configuration.html)
and [output settings](https://docs.manim.community/en/stable/tutorials/output_and_config.html).
