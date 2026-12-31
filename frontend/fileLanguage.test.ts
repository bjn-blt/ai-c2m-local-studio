import { describe, expect, it } from 'vitest';
import { languageForFile } from './fileLanguage';

describe('mixed project file languages', () => {
  it('uses the selected file format rather than the project engine language', () => {
    expect(languageForFile('manim/manim.settings.json', 'python')).toBe('json');
    expect(languageForFile('models/README.MD', 'javascript')).toBe('markdown');
    expect(languageForFile('assets/logo.svg', 'typescript')).toBe('xml');
    expect(languageForFile('lib/helper.ts', 'python')).toBe('typescript');
    expect(languageForFile('docs/main.typ')).toBe('typst');
    expect(languageForFile('diagram.mermaid')).toBe('mermaid');
    expect(languageForFile('shape.scad')).toBe('openscad');
    expect(languageForFile('notes.txt', 'python')).toBe('plaintext');
    expect(languageForFile('scene.custom', 'custom-language')).toBe('custom-language');
  });
});
