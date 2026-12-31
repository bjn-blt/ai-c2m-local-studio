# Tone.js

The adapter bundles the real Tone.js library and native JavaScript into a self-contained HTML artifact. On opening the preview, `Tone.Offline` synthesizes an actual audio buffer locally. Use its audio controls to listen and **Download WAV** for a 16-bit PCM audio file. The outer studio export preserves the HTML including the synthesizer and source. Playback requires a user gesture under browser audio policies.

Export a default scheduling function. It runs inside an offline audio context and receives `{Tone, transport, duration, context}`. Imports from `tone` share this same context. Export `duration` in seconds (0.05–300), `sampleRate` (44100 or 48000), and `channels` (1 or 2). Schedule using absolute audio-clock times; if using the supplied transport, start it at `0`. Wait for async samples inside the scheduling function. Imported WAV/MP3/OGG files are embedded as data URLs by esbuild, so the preview needs no network. Relative JavaScript imports work normally.

The render job compiles the artifact. Audio synthesis happens in the preview and reports its own progress or errors. **Download WAV** saves locally; when embedded, **Save WAV to studio** sends the rendered audio to the studio artifact bridge for persistent history. Standalone HTML keeps direct downloads available.

References: [Tone.Offline](https://tonejs.github.io/docs/14.7.58/fn/Offline), [Tone.js transport scheduling](https://github.com/Tonejs/Tone.js/wiki/Transport). Tone.js is MIT licensed and installed separately by npm.
