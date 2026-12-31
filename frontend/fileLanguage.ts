const languages: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  json: 'json',
  gltf: 'json',
  md: 'markdown',
  markdown: 'markdown',
  html: 'html',
  htm: 'html',
  css: 'css',
  svg: 'xml',
  xml: 'xml',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  cfg: 'ini',
  typ: 'typst',
  mmd: 'mermaid',
  mermaid: 'mermaid',
  scad: 'openscad',
  glsl: 'c',
  vert: 'c',
  frag: 'c',
  wgsl: 'wgsl',
  txt: 'plaintext',
  csv: 'plaintext',
  obj: 'plaintext',
  stl: 'plaintext',
};

export function languageForFile(path: string, fallback = 'plaintext'): string {
  const name = path.split(/[\\/]/).pop() || '';
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return languages[extension] || fallback;
}
