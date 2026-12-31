/** Structural API v1 adapter. No repo-relative import or npm dependency needed. */
import { readFile, writeFile } from 'node:fs/promises';

const escape = value => value.replace(/[&<>"']/g, character => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));

export class Adapter {
  discover() { return {api_version: 1, name: 'Node SVG SDK example'}; }
  getCapabilities() { return {formats:['image/svg+xml'], modes:['default','draft']}; }
  async validateSource(context) {
    try {
      const value = JSON.parse(await readFile(context.input, 'utf8'));
      if (typeof value?.title !== 'string') return ['title must be a string.'];
      if (value.title.length > 100) return ['title must contain at most 100 characters.'];
      return [];
    } catch (error) { return ['Read a JSON object with a title: ' + error.message]; }
  }
  prepare() { console.log('Node adapter: prepare'); }
  async render(context) {
    const value = JSON.parse(await readFile(context.input, 'utf8'));
    const title = escape(value.title), mode = escape(context.mode);
    await writeFile(context.output,
      '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="400" viewBox="0 0 720 400">' +
      '<rect width="720" height="400" fill="#000"/>' +
      '<rect x="32" y="32" width="656" height="336" fill="none" stroke="#555"/>' +
      `<text x="64" y="180" fill="white" font-family="sans-serif" font-size="32">${title}</text>` +
      `<text x="64" y="230" fill="#999" font-family="sans-serif" font-size="16">Node SDK · ${mode}</text>` +
      '</svg>', 'utf8');
    console.log('Node adapter: render');
  }
  cleanup() { console.log('Node adapter: cleanup'); }
}
