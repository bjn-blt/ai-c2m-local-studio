import { describe, expect, it } from 'vitest';
import {
  artifactDownloadUrl,
  previewKind,
  registerPreview,
  resolvePreview,
  type Artifact,
} from './preview';
describe('format-based preview selection', () => {
  it('selects supported viewers without engine knowledge', () => {
    expect(previewKind('image/svg+xml', '.svg')).toBe('image');
    expect(previewKind('video/mp4', '.mp4')).toBe('video');
    expect(previewKind('audio/wav', '.wav')).toBe('audio');
    expect(previewKind('application/pdf', '.pdf')).toBe('document');
  });
  it('falls back for unknown formats', () =>
    expect(previewKind('application/x-unknown', '.xyz')).toBe('unknown'));
  it('contains a broken plugin matcher so other formats and unknown fallback remain usable', () => {
    const remove = registerPreview({
      id: 'broken-matcher',
      accepts: () => {
        throw new Error('Broken third-party matcher');
      },
      component: () => null,
    });
    try {
      expect(previewKind('image/png', '.png')).toBe('image');
      expect(previewKind('application/x-unknown', '.xyz')).toBe('unknown');
    } finally {
      remove();
    }
  });
  it('recognizes model formats even when an external engine uses a generic MIME type', () => {
    for (const extension of ['.STL', '.obj', '.glb', '.gltf'])
      expect(previewKind('application/octet-stream', extension)).toBe('model');
    expect(previewKind('application/pdf; charset=binary', '')).toBe('document');
  });
  it('allows a viewer to register a new format and be removed without touching engine code', () => {
    const remove = registerPreview({
      id: 'custom-test-viewer',
      accepts: (mime) => mime === 'application/x-new-format',
      component: () => null,
    });
    expect(previewKind('application/x-new-format', '.new')).toBe('custom-test-viewer');
    remove();
    expect(previewKind('application/x-new-format', '.new')).toBe('unknown');
  });
  it('rejects duplicate registrations and preserves the original viewer', () => {
    expect(() =>
      registerPreview({ id: 'image', accepts: () => true, component: () => null }),
    ).toThrow('already registered');
    expect(previewKind('image/png', '.png')).toBe('image');
  });
  it('only uses passive built-in viewers when inspecting imported project files', () => {
    const remove = registerPreview({
      id: 'asset-script',
      accepts: () => true,
      component: () => null,
    });
    try {
      expect(resolvePreview('image/png', '.png', undefined, true)?.id).toBe('image');
      expect(resolvePreview('application/pdf', '.pdf', undefined, true)?.id).toBe('document');
      expect(resolvePreview('text/html', '.html', undefined, true)).toBeUndefined();
      expect(resolvePreview('application/javascript', '.js', undefined, true)).toBeUndefined();
    } finally {
      remove();
    }
  });
  it('preserves existing URL parameters when exporting', () => {
    expect(artifactDownloadUrl('/api/artifacts/a')).toBe('/api/artifacts/a?download=true');
    expect(artifactDownloadUrl('/api/artifacts/a?token=abc')).toBe(
      '/api/artifacts/a?token=abc&download=true',
    );
  });
  it('honors explicit server signature rejection and permits separately registered capabilities', () => {
    const artifact: Artifact = {
      id: 'test',
      name: 'unrecognized.html',
      mime: 'application/octet-stream',
      extension: '.html',
      size: 12,
      engine: 'any',
      url: '/api/artifact',
      preview_capability: 'unknown',
    };
    expect(resolvePreview(artifact.mime, artifact.extension, artifact)).toBeUndefined();
    const remove = registerPreview({
      id: 'custom-protocol',
      accepts: (_mime, _extension, value) => value?.preview_capability === 'custom-protocol',
      component: () => null,
    });
    expect(
      resolvePreview(artifact.mime, artifact.extension, {
        ...artifact,
        preview_capability: 'custom-protocol',
      })?.id,
    ).toBe('custom-protocol');
    remove();
  });
});
