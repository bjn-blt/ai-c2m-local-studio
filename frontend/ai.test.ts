import { describe, expect, it } from 'vitest';
import { proposedCode, proposedEdits, requestError } from './AIPanel';

describe('AI request diagnostics', () => {
  it('shows provider validation messages without echoing rejected inputs', () => {
    expect(
      requestError(
        { detail: [{ loc: ['body', 'base_url'], msg: 'Use 127.0.0.1.', input: 'private input' }] },
        422,
      ),
    ).toBe('Use 127.0.0.1.');
    expect(requestError({ detail: 'The local provider is unavailable.' }, 503)).toBe(
      'The local provider is unavailable.',
    );
    expect(requestError({ detail: [{ unexpected: true }] }, 422)).toBe('Request failed (422).');
    expect(requestError(null, 500)).toBe('Request failed (500).');
    expect(requestError({ detail: 'x'.repeat(5000) }, 400)).toHaveLength(2000);
  });
});

describe('AI proposal extraction', () => {
  it('only offers an unambiguous complete fenced block', () => {
    expect(proposedCode('Suggested:\n```js\nconst x = 1;\n```')).toBe('const x = 1;');
    expect(proposedCode('```js\none\n```\n```js\ntwo\n```')).toBeNull();
    expect(proposedCode('```js\nunfinished')).toBeNull();
    expect(proposedCode('No code here')).toBeNull();
  });
});

describe('Structured AI edit proposals', () => {
  it('accepts complete source edits and ignores model-supplied revision fields', () => {
    const edits = [
      {
        path: 'main.tsx',
        content: 'export default 1;',
        expected_original: 'untrusted model value',
      },
      { path: 'lib/helper.ts', content: 'export const x = 2;' },
    ];
    expect(proposedEdits('```json\n' + JSON.stringify({ edits }) + '\n```')).toEqual([
      { path: 'main.tsx', content: 'export default 1;' },
      { path: 'lib/helper.ts', content: 'export const x = 2;' },
    ]);
    expect(
      proposedEdits(
        JSON.stringify({ edits: [{ path: './main.js', content: 'native relative path' }] }),
      ),
    ).toEqual([{ path: 'main.js', content: 'native relative path' }]);
  });
  it('rejects traversal, hidden metadata, Windows streams and duplicate paths', () => {
    for (const path of [
      '../escape.js',
      '/absolute.js',
      '.studio.json',
      'folder/.secret',
      'main.js:stream',
      'NUL.js',
      'folder/../main.js',
    ]) {
      expect(() =>
        proposedEdits(
          '```json\n' + JSON.stringify({ edits: [{ path, content: 'bad' }] }) + '\n```',
        ),
      ).toThrow();
    }
    expect(() =>
      proposedEdits(
        '```json\n' +
          JSON.stringify({
            edits: [
              { path: 'main.js', content: 'one' },
              { path: 'MAIN.js', content: 'two' },
            ],
          }) +
          '\n```',
      ),
    ).toThrow();
  });
  it('keeps ordinary JSON source as a single-file draft and rejects malformed edit sets', () => {
    expect(proposedEdits('```json\n{"args":["-version"]}\n```')).toBeNull();
    expect(() => proposedEdits('```json\n{"edits":[]}\n```')).toThrow();
    expect(() =>
      proposedEdits('```json\n{"edits":[{"path":"main.js","content":4}]}\n```'),
    ).toThrow();
    expect(proposedEdits('```json\n{"edits":[')).toBeNull();
  });
});
