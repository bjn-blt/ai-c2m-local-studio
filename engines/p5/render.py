"""Bundle a p5 global-mode sketch as a self-contained HTML artifact."""

import base64
import json
import sys
from pathlib import Path

# The desktop interpreter isolates its search path; explicitly load the
# adapter's own trusted helper beside this file, also from other working dirs.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from project_assets import package_files

source, output = map(Path, sys.argv[1:3])
library = Path(__file__).resolve().parents[2] / "node_modules" / "p5" / "lib" / "p5.min.js"
if not library.is_file():
    raise SystemExit("p5.js library missing; run npm install in the studio directory.")


def encode(data):
    return base64.b64encode(data).decode("ascii")


# The user source is data until inserted into a script inside the sandboxed frame.
p5 = encode(library.read_bytes())
sketch = encode(source.read_bytes())
project_files = encode(json.dumps(package_files(source)).encode("utf-8"))
output.write_text(
    f"""<!doctype html><html><head><meta charset="utf-8"><style>
html,body{{margin:0;width:100%;height:100%;background:#080808;color:white;font:12px sans-serif;overflow:auto}}
body{{display:flex;align-items:center;justify-content:center}}
canvas{{max-width:100%;height:auto!important}}button{{position:fixed;right:10px;top:10px;z-index:2;background:#181818;color:white;border:1px solid #555555;padding:7px;cursor:pointer}}
#error{{position:fixed;left:8px;bottom:8px;color:#eeeeee;white-space:pre-wrap}}
</style></head><body><button id="save">Download PNG</button><button id="persist" style="top:48px">Save PNG to studio</button><div id="error"></div><script>
window.addEventListener('error', e => {{ document.getElementById('error').textContent = e.message; parent.postMessage({{type:'studio-preview-error',message:e.message}},'*'); }});
function load(encoded) {{ const bytes=Uint8Array.from(atob(encoded), c=>c.charCodeAt(0)); const s=document.createElement('script'); s.textContent=new TextDecoder().decode(bytes); document.body.appendChild(s); }}
const packaged = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('{project_files}'), c=>c.charCodeAt(0))));
const base = new URL(packaged.entrypoint, 'https://studio.invalid/');
function projectPath(path) {{
  if(typeof path !== 'string') return null;
  const url = new URL(path, base);
  return url.origin === base.origin ? decodeURIComponent(url.pathname.slice(1)) : null;
}}
window.studioAsset = path => {{
  const key = projectPath(path);
  if(!key || !Object.prototype.hasOwnProperty.call(packaged.assets,key)) throw new Error('Project asset not found: '+path);
  return packaged.assets[key];
}};
const included = new Set();
window.studioInclude = path => {{
  const key = projectPath(path);
  if(!key || !Object.prototype.hasOwnProperty.call(packaged.helpers,key)) throw new Error('Classic JavaScript helper not found: '+path);
  if(!included.has(key)) {{ included.add(key); load(packaged.helpers[key]); }}
}};
function localAsset(path) {{
  const key = projectPath(path);
  return key && Object.prototype.hasOwnProperty.call(packaged.assets,key) ? packaged.assets[key] : path;
}}
load('{p5}');
for(const name of ['loadImage','loadJSON','loadStrings','loadTable','loadFont','loadBytes','createVideo','createAudio']) {{
  const original = p5.prototype[name];
  if(typeof original === 'function') p5.prototype[name] = function(path,...args) {{
    return original.call(this,Array.isArray(path) ? path.map(localAsset) : localAsset(path),...args);
  }};
}}
const originalShader = p5.prototype.loadShader;
if(originalShader) p5.prototype.loadShader = function(vertex,fragment,...args) {{return originalShader.call(this,localAsset(vertex),localAsset(fragment),...args);}};
load('{sketch}');
document.getElementById('save').addEventListener('click', () => {{ if (window.saveCanvas) window.saveCanvas('sketch','png'); }});
document.getElementById('persist').addEventListener('click', () => {{ const canvas=document.querySelector('canvas'); if(canvas) parent.postMessage({{type:'studio-export',name:'sketch.png',mime:'image/png',data:canvas.toDataURL('image/png').split(',')[1]}},'*'); }});
</script></body></html>""",
    encoding="utf-8",
)
print("Bundled p5.js sketch:", output.name)
