# FFmpeg

FFmpeg processes real imported image, video, and audio assets. The adapter
accepts a structured JSON workflow rather than a shell command. It provides
H.264/AAC MP4, VP9/Opus WebM, PCM WAV, and palette-optimized GIF export through
the standard video, audio, and image viewers.

## Installation

Install [FFmpeg](https://ffmpeg.org/download.html) separately and put it on PATH,
or set `STUDIO_FFMPEG_BIN` to its executable before launching the studio.

An alternative is a selected, isolated Python environment containing the
`imageio-ffmpeg` wheel, which includes a native FFmpeg executable:

```powershell
.\.venv\Scripts\python.exe -m venv .venv/media
.\.venv\media\Scripts\python.exe -m pip install "imageio-ffmpeg==0.7.0" "typst==0.15.0"
```

The wrapper automatically detects this environment. Installing both optional
packages downloaded approximately 60.6 MB of wheels and occupies approximately
155 MiB on the tested Windows machine. The environments are ignored by Git and
are not needed to launch other engines. On macOS/Linux, substitute the `bin/python`
paths for `Scripts/python.exe`.

The engine status runs `ffmpeg -version`; a missing or invalid configured
executable makes the engine unavailable. The wrapper never downloads a binary
while rendering. Codec availability depends on the selected build. The tested
Windows wheel contains FFmpeg 7.1 with libx264, libvpx-vp9, libopus, and AAC.

## Workflow

New projects include an original monochrome `assets/sample.ppm` and a three-second
440 Hz `assets/sample.wav`. These generated assets use the repository's MIT
license. Replace them with imported media and update the paths.

```json
{
  "input": "assets/sample.ppm",
  "input_type": "image",
  "audio_input": "assets/sample.wav",
  "duration_seconds": 3,
  "start_seconds": 0,
  "fps": 24,
  "width": 640,
  "height": 360,
  "video_filters": [
    {"name": "fade", "type": "in", "duration": 0.5}
  ],
  "audio_filters": [
    {"name": "volume", "gain": 0.4},
    {"name": "fade", "type": "out", "start": 2.5, "duration": 0.5}
  ]
}
```

`input_type` is `image`, `video`, or `audio`. `audio_input` optionally supplies a
second asset and replaces any original video's audio. Image inputs loop for the
requested duration. Video/audio inputs are trimmed using `start_seconds` and
`duration_seconds`. GIF and video outputs need an image or video stream. WAV
needs audio in the primary input or in `audio_input`.

| Setting | Range/default |
| --- | --- |
| `duration_seconds` | 0.1–3600; default 3 |
| `start_seconds` | 0–3600; default 0 |
| `fps` | Integer 1–120; default 24 |
| `width`, `height` | Even integers, 16–3840 and 16–2160; default 640×360 |
| `sample_rate` (WAV) | Integer 8000–192000; default 44100 |
| `channels` (WAV) | 1 or 2; default 2 |

Video filters are applied before the final fit/pad operation. Available
structured filters:

| Filter name | Additional fields |
| --- | --- |
| `hflip`, `vflip`, `negate`, `grayscale` | None |
| `crop` | Even `width`, `height`; nonnegative integer `x`, `y` |
| `transpose` | `direction`: `clockwise` or `counterclockwise` |
| `fade` | `type`: `in`/`out`; `start`, `duration` in seconds |

Audio filters support `volume` (`gain`: 0–4), `tempo` (`factor`: 0.5–2), and
`fade` with the same time fields. Each filter array allows at most 30 items.
Unknown fields, unsupported filter names, invalid values, remote input URLs,
and paths escaping the project are rejected. Missing streams and unsupported
codecs produce FFmpeg's native error in the console.

Select an output format in the studio, or invoke the wrapper directly:

```powershell
.\.venv\Scripts\python.exe engines/ffmpeg/render.py examples/ffmpeg/main.json output.mp4
.\.venv\Scripts\python.exe engines/ffmpeg/render.py examples/ffmpeg/main.json output.webm
.\.venv\Scripts\python.exe engines/ffmpeg/render.py examples/ffmpeg/main.json output.wav
.\.venv\Scripts\python.exe engines/ffmpeg/render.py examples/ffmpeg/main.json output.gif
```

## Validation and licenses

The adapter uses argument arrays, native stream mapping, and filter expressions
built only from validated values. It does not accept arbitrary shell strings,
protocol inputs, or file-opening filter expressions. Native render approval,
process-tree cancellation, and studio timeouts still apply.

Real tests process the supplied image/audio, verify all four file signatures,
read actual nonzero WAV samples, and test the API's format metadata and download.
They skip explicitly when FFmpeg is absent. Validation also covers path escape,
invalid filter operations, field limits, and configured executable overrides.

Original wrapper code and starter assets are MIT licensed. FFmpeg licensing
depends on its build configuration. The tested imageio wheel's Windows binary
enables GPL/version3 and includes libx264; it is separately installed and is not
redistributed in this repository. Inspect the selected binary's `-version` and
`-L` output before redistribution. Commercial use of output media and
redistribution of an FFmpeg build are separate matters. See
[FFmpeg legal information](https://ffmpeg.org/legal.html) and the official
[filter reference](https://ffmpeg.org/ffmpeg-filters.html).
