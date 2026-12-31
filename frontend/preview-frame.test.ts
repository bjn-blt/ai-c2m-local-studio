import { describe, expect, it } from 'vitest';
import { previewExport } from './previews/PreviewFrame';

describe('isolated preview export messages', () => {
  const message = {
    type: 'studio-export',
    name: 'output.png',
    mime: 'image/png',
    data: 'aGVsbG8=',
  };
  it('accepts a bounded base64 payload and returns only the file fields', () => {
    expect(previewExport({ ...message, unexpected: 'ignored' })).toEqual({
      name: 'output.png',
      mime: 'image/png',
      data: 'aGVsbG8=',
    });
  });
  it('rejects traversal, invalid types, and malformed payloads', () => {
    for (const patch of [
      { name: '../output.png' },
      { name: 'a\\b.png' },
      { name: 'a\0b' },
      { mime: 'text/html;bad' },
      { data: '!!!=' },
      { data: 'data:image/png;base64,aGVsbG8=' },
      { data: 'a' },
      { data: 42 },
      { type: 'other' },
    ])
      expect(previewExport({ ...message, ...patch })).toBeNull();
    expect(previewExport(null)).toBeNull();
  });
});
