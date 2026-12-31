import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserAssetLoaders } from '../browser_files.mjs';

const [input, output] = process.argv.slice(2);
const studioModules = resolve(dirname(fileURLToPath(import.meta.url)), '../../node_modules');
// Entry points let esbuild select JS/TS/JSX/TSX from the actual file suffix;
// imported helper modules retain their own language and relative asset paths.
const result = await build({
  entryPoints: [resolve(input)],
  nodePaths: [studioModules],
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
  `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#080808}canvas{display:block}button{position:fixed;right:10px;top:10px;z-index:2;background:#181818;color:white;border:1px solid #555555;padding:7px;cursor:pointer}#error{position:fixed;left:8px;bottom:8px;color:#ffaaaa;white-space:pre-wrap}</style></head><body><button id="save">Download PNG</button><button id="persist" style="top:48px">Save PNG to studio</button><div id="error"></div><script>
function reportError(reason) {const message=reason?.message||String(reason);document.getElementById('error').textContent=message;parent.postMessage({type:'studio-preview-error',message},'*');}
window.addEventListener('error', e => reportError(e.error||e.message));
window.addEventListener('unhandledrejection', e => reportError(e.reason));
const bytes=Uint8Array.from(atob('${bundle}'),c=>c.charCodeAt(0)); const script=document.createElement('script'); script.textContent=new TextDecoder().decode(bytes); document.body.appendChild(script);
document.getElementById('save').addEventListener('click',()=>{const canvas=document.querySelector('canvas');if(!canvas)return;const a=document.createElement('a');a.download='scene.png';a.href=canvas.toDataURL('image/png');a.click();});
document.getElementById('persist').addEventListener('click',()=>{const canvas=document.querySelector('canvas');if(canvas)parent.postMessage({type:'studio-export',name:'scene.png',mime:'image/png',data:canvas.toDataURL('image/png').split(',')[1]},'*');});
</script></body></html>`,
  'utf8',
);
console.log('Bundled Three.js scene:', output);
