import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserAssetLoaders } from '../browser_files.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: node render.mjs <scene.tsx> <output.html>');
const folder = dirname(fileURLToPath(import.meta.url));
const result = await build({
  entryPoints: [resolve(folder, 'player.mjs')],
  alias: { 'studio-animation': resolve(input) },
  nodePaths: [resolve(folder, '../../node_modules')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  jsxImportSource: '@motion-canvas/2d/lib',
  define: { 'import.meta.env': '{}', 'import.meta.hot': 'undefined' },
  loader: browserAssetLoaders,
  plugins: [
    {
      name: 'motion-canvas-scene-imports',
      setup(builder) {
        // Standard Motion Canvas project imports append ?scene for Vite metadata.
        // This standalone player supplies names/runtime metadata without the editor.
        builder.onResolve({ filter: /\?scene$/ }, (args) =>
          builder.resolve(args.path.slice(0, -6), { resolveDir: args.resolveDir, kind: args.kind }),
        );
      },
    },
  ],
  logLevel: 'warning',
});
const bundle = Buffer.from(result.outputFiles[0].contents).toString('base64');
await writeFile(
  output,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Motion Canvas animation</title><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#080808;color:#f5f5f5;font:12px system-ui,sans-serif}body{display:flex;flex-direction:column}header{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px;border-bottom:1px solid #282828}button,a{font:inherit;background:#141414;color:#f5f5f5;border:1px solid #444;border-radius:3px;padding:6px 9px;text-decoration:none;cursor:pointer}button:disabled{opacity:.5;cursor:wait}[hidden]{display:none!important}#stage{display:flex;flex:1;min-height:0;align-items:center;justify-content:center;overflow:hidden}#stage canvas{display:block;max-width:100%;max-height:100%;object-fit:contain}footer{padding:10px;display:flex;gap:10px;align-items:center;border-top:1px solid #282828}input{flex:1;accent-color:#f5f5f5;min-width:80px}#status{color:#aaa;flex:1;white-space:pre-wrap}#status[role=alert]{color:#fff}
</style></head><body data-state="loading"><header><button id="play" disabled>Play</button><button id="restart" disabled>Restart</button><button id="snapshot" disabled>PNG</button><button id="record" disabled>Record WebM</button><button id="stop-record" hidden>Stop recording</button><a id="download" download="animation.webm" hidden>Download WebM</a><button id="save-studio" hidden>Save WebM to studio</button></header><main id="stage"></main><footer><input id="seek" type="range" min="0" max="0" value="0" step="1" aria-label="Animation frame" disabled><span id="status" aria-live="polite">Preparing Motion Canvas…</span></footer><script>
const bytes=Uint8Array.from(atob('${bundle}'),c=>c.charCodeAt(0));const script=document.createElement('script');script.textContent=new TextDecoder().decode(bytes);document.body.appendChild(script);
</script></body></html>`,
  'utf8',
);
console.log(
  'Bundled native Motion Canvas animation. Preview runs the generator and offers PNG/WebM export:',
  output,
);
