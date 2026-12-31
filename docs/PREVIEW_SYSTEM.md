# Preview system

The universal preview selects a viewer from artifact formats through `frontend/preview.tsx`. It never selects a viewer by engine name. `backend/artifacts.py` checks known file signatures and structured content before assigning MIME/capability metadata; an unrecognized output remains `application/octet-stream` and is downloadable. An engine manifest cannot make arbitrary text executable merely by declaring it HTML.

## Included viewers

| Formats | Controls |
| --- | --- |
| PNG, JPEG, WebP, SVG, GIF | Image pan, wheel/button zoom, fit, original size, dimensions, export. SVG loads through an image element, which isolates its scripts. |
| Browser-supported MP4, WebM, Ogg video | Native play/pause/seek/volume, loop, playback speed, fullscreen, export. Codec support depends on the browser; failed playback offers an explanation and the original file remains exportable. |
| WAV, MP3, Ogg audio | Native playback/seek/volume, duration, loop, speed, export. A decoded amplitude waveform appears for locally decodable audio up to 20 MiB. MIDI is not treated as recorded audio. |
| PDF | Locally bundled PDF.js worker, page navigation, zoom, fit width, export. |
| STL, OBJ, GLB, GLTF | Three.js lighting, orbit/pan/zoom, fit/reset, wireframe. Use GLB or self-contained GLTF; external texture/material dependency packages are not imported automatically. |
| HTML/Canvas/WebGL/Web Audio | Sandboxed interactive iframe with a constrained export/error message bridge. |
| Unknown | Filename, MIME, size, explanation, download. |

Heavy PDF and model viewers load only when used. Switching artifacts remounts the viewer and resets its controls. A preview error boundary preserves the app and download access when a viewer fails. The last successful artifact stays visible during a subsequent render.

Some viewer matchers also accept additional browser formats by extension for compatible external metadata. This is not a promise of complete detector/codec support: AVIF, BMP, FLAC, M4A, and raw AAC are not fully recognized by the current artifact detector. Unrecognized content remains downloadable, and generic ISO-BMFF `ftyp` recognition does not yet distinguish every audio/image subtype. The table lists the initial supported format paths.

## Preview extension interface

A preview module may register a new format without adding engine cases:

```tsx
import { registerPreview, type ViewerProps } from './preview';

function CustomViewer({ artifact }: ViewerProps) {
  return <pre>Custom viewer for {artifact.name}</pre>;
}

const unregister = registerPreview({
  id: 'custom-format',
  accepts: (mime, extension) => mime === 'application/x-custom' || extension === '.custom',
  component: CustomViewer,
});
// Call unregister() when the module is unloaded.
```

The MIME value and extension passed to a matcher are normalized; an optional third argument supplies the full artifact and its capability metadata. New registrations are checked before built-in viewers; duplicate IDs are rejected. The active preview subscribes to registry changes, so registration/unregistration takes effect immediately. `resolvePreview()` returns a registration and `previewKind()` returns its ID or `unknown`. An explicit server `unknown` capability prevents a filename extension from selecting a built-in active viewer.

Self-contained HTML preview packages can also be discovered from the same local plugin directories without rebuilding. A package declares an API-version-1 `preview.json` with `id`, `name`, `mime_types`, `extensions`, and its HTML `file`. The backend validates paths and caps the viewer source at 2 MiB. The frontend loads its viewer in a separate `sandbox="allow-scripts"` iframe with network access blocked, then transfers `{type: 'studio-artifact', api_version: 1, artifact: {...metadata, buffer: ArrayBuffer}}` to that frame. The viewer must verify `event.source === parent`. Artifact delivery is limited to 32 MiB. See [examples/plugins/preview-text](../examples/plugins/preview-text) for a text-only example that uses `textContent` instead of HTML injection.

This preview interface is separate from the backend engine SDK. Uploading an engine manifest does not execute arbitrary frontend JavaScript in the studio origin. A new engine producing a supported format works immediately without a frontend rebuild.

## Isolated HTML bridge

Interactive artifacts execute with `sandbox="allow-scripts allow-downloads"`, without same-origin permission. Their response CSP blocks network connections and forms. The studio checks `event.source` against the currently mounted iframe's `contentWindow`; sandboxed frames have opaque origins, so matching the current source is essential.

After a user requests an export, the frame may send `{type: 'studio-export', name, mime, data}` to `parent`, with raw base64 in `data`. The bridge rejects path separators/control characters, invalid MIME/base64, concurrent exports, and encoded payloads over 90,000,000 characters. The API independently enforces a 64 MiB byte limit and recognizes actual media signatures before adding the export to persistent artifact history. The iframe may send `{type: 'studio-preview-error', message}` to record a runtime error; the bridge limits text to 2,000 characters.

Iframes isolate browser origins; they are not a complete protection against browser vulnerabilities, resource exhaustion, or native engine execution. See [SECURITY.md](../SECURITY.md) for the trust model.

## Verification

`npm test` covers format selection, registration/unregistration, unknown fallback selection, download URLs, and export-message validation. `npm run test:e2e` exercises actual image export, two-page PDF navigation/zoom, STL WebGL/wireframe, unsupported output fallback, Tone PCM audio export, and Motion Canvas WebM recording in Chromium. The browser suite uses its own temporary project directory and loopback server. Native engine rendering checks are separate Python tests.
