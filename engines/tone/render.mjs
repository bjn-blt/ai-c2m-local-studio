import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserAssetLoaders } from '../browser_files.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: node render.mjs <source.js> <output.html>');
const folder = dirname(fileURLToPath(import.meta.url));
const result = await build({
  entryPoints: [resolve(folder, 'player.mjs')],
  alias: { 'studio-composition': resolve(input) },
  nodePaths: [resolve(folder, '../../node_modules')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  loader: browserAssetLoaders,
  logLevel: 'warning',
});
const bundle = Buffer.from(result.outputFiles[0].contents).toString('base64');
await writeFile(
  output,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tone.js audio</title><style>
*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#080808;color:#f5f5f5;font:13px system-ui,sans-serif}body{padding:24px;display:flex;flex-direction:column;gap:18px;max-width:920px;margin:auto}h1{font-size:16px;font-weight:500;margin:0}p{color:#aaa;margin:0;line-height:1.6}canvas{width:100%;height:160px;border-block:1px solid #282828}audio{width:100%;color-scheme:dark}nav{display:flex;gap:10px;align-items:center;flex-wrap:wrap}button,a{font:inherit;color:#f5f5f5;background:#141414;border:1px solid #444;padding:8px 12px;border-radius:3px;text-decoration:none;cursor:pointer}button:disabled{opacity:.5;cursor:wait}a[hidden]{display:none}#status[role=alert]{color:#f5f5f5;white-space:pre-wrap}
</style></head><body data-state="loading"><h1>Tone.js</h1><p id="status" aria-live="polite">Loading synthesizer…</p><canvas width="1024" height="160" aria-label="Rendered audio waveform"></canvas><audio controls preload="auto" aria-label="Rendered composition"></audio><nav><button id="render">Render audio again</button><a id="download" download="composition.wav" hidden>Download WAV</a><button id="save-studio" hidden>Save WAV to studio</button></nav><p>Press play to listen. Audio is synthesized locally; export the WAV above or keep this self-contained HTML.</p><script>
const bytes=Uint8Array.from(atob('${bundle}'),c=>c.charCodeAt(0));const script=document.createElement('script');script.textContent=new TextDecoder().decode(bytes);document.body.appendChild(script);
</script></body></html>`,
  'utf8',
);
console.log(
  'Bundled Tone.js composition. The preview synthesizes actual audio and offers PCM WAV export:',
  output,
);
