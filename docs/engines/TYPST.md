# Typst

The Typst adapter compiles standard `.typ` source to PDF, SVG, or PNG. PDF
retains all pages; image exports intentionally show the first page through the
universal image viewer. Multi-file imports and local image assets work relative
to the project entrypoint. The compiler's root is restricted to that directory.

## Installation

Install the [Typst CLI](https://typst.app/open-source/) separately and add it to
PATH, or configure `STUDIO_TYPST_BIN` with its executable path.

Alternatively install the Python binding in the selected optional environment:

```powershell
.\.venv\Scripts\python.exe -m venv .venv/media
.\.venv\media\Scripts\python.exe -m pip install "typst==0.15.0" "imageio-ffmpeg==0.7.0"
```

The wrapper automatically finds this environment. For an existing separate
binding install, set `STUDIO_TYPST_PYTHON` to that environment's Python executable.
An explicit executable/interpreter override takes precedence. The availability
probe reports the CLI or binding version without importing the compiler into
the backend process.

The selected Windows Typst wheel download was approximately 29.4 MB. The
combined Typst/FFmpeg environment occupies approximately 155 MiB. No optional
compiler is required for studio startup. On macOS/Linux use the environment's
`bin/python` paths.

## Usage

Create a Typst project, edit `main.typ`, and render. The starter is a compact
technical document using standard system fonts. Syntax and compilation errors
appear in the render log. The adapter preserves the compiler's actual errors.

```powershell
.\.venv\Scripts\python.exe engines/typst/render.py examples/typst/main.typ output.pdf
.\.venv\Scripts\python.exe engines/typst/render.py examples/typst/main.typ output.svg
.\.venv\Scripts\python.exe engines/typst/render.py examples/typst/main.typ output.png
```

Source is usable directly with `typst compile main.typ output.pdf` outside the
studio. Prefer local fonts/assets for portable, offline projects. Explicit
`@preview` package imports may cause Typst to fetch a package that is not cached;
vendor required packages for a fully offline document.

The CLI is called with structured arguments and an explicit project root. The
Python binding runs in its separate interpreter. Neither is presented as an OS
sandbox. The studio supplies process limits, cancellation, artifact history,
safe retrieval, and download.

Real automated tests compile PDF/PNG/SVG through the API, verify signatures and
export headers, verify multi-page image behavior, and check invalid source
diagnostics. These run when the CLI or optional binding is installed and skip
when neither is available. Typst binding 0.15.0 was actually tested on Windows.

Typst and its Python binding are Apache-2.0 licensed and separately installed.
Imported fonts and other assets retain their own licenses. See the
[Typst documentation](https://typst.app/docs/) and the binding's
[documented compile API](https://github.com/messense/typst-py).
