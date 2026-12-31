import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import TypeScriptWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import { languageForFile } from './fileLanguage';

for (const [id, extensions, keywords] of [
  ['typst', ['.typ'], 'let set show import include if else for in as context true false none auto'],
  [
    'mermaid',
    ['.mmd', '.mermaid'],
    'flowchart graph subgraph end sequenceDiagram participant actor loop alt else opt par stateDiagram-v2 classDiagram erDiagram gantt pie journey',
  ],
  [
    'openscad',
    ['.scad'],
    'module function include use if else for intersection_for let assign true false undef union difference intersection translate rotate scale mirror color hull minkowski cube sphere cylinder polygon polyhedron import surface',
  ],
] as const) {
  monaco.languages.register({ id, extensions: [...extensions] });
  monaco.languages.setMonarchTokensProvider(id, {
    keywords: keywords.split(' '),
    tokenizer: {
      root: [
        [/\/\/.*$|%%.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/"(?:[^"\\]|\\.)*"/, 'string'],
        [/[0-9]+(?:\.[0-9]+)?/, 'number'],
        [/[a-zA-Z_$][\w$-]*/, { cases: { '@keywords': 'keyword', '@default': '' } }],
        [/[{}()[\]]/, 'delimiter.bracket'],
        [/[#=<>:+*/!|&;,.~-]/, 'delimiter'],
      ],
      comment: [
        [/[^/*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/[/*]/, 'comment'],
      ],
    },
  });
}

// The default Monaco loader uses a CDN. Supply local assets and workers instead.
self.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    return label === 'json'
      ? new JsonWorker()
      : ['typescript', 'javascript'].includes(label)
        ? new TypeScriptWorker()
        : new EditorWorker();
  },
};
loader.config({ monaco });
monaco.editor.defineTheme('studio-monochrome', {
  base: 'vs-dark',
  inherit: false,
  rules: [
    { token: '', foreground: 'E6E6E6', background: '111111' },
    { token: 'comment', foreground: '777777', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'FFFFFF' },
    { token: 'string', foreground: 'BEBEBE' },
    { token: 'number', foreground: 'D4D4D4' },
    { token: 'type', foreground: 'E4E4E4' },
    { token: 'delimiter', foreground: '949494' },
    { token: 'tag', foreground: 'ECECEC' },
    { token: 'attribute.name', foreground: 'BDBDBD' },
    { token: 'attribute.value', foreground: 'E0E0E0' },
    { token: 'regexp', foreground: 'BEBEBE' },
  ],
  colors: {
    'editor.background': '#111111',
    'editor.foreground': '#E6E6E6',
    'editorLineNumber.foreground': '#515151',
    'editorLineNumber.activeForeground': '#B0B0B0',
    'editorCursor.foreground': '#FFFFFF',
    'editor.selectionBackground': '#3B3B3B',
    'editor.inactiveSelectionBackground': '#2C2C2C',
    'editor.lineHighlightBackground': '#191919',
    'editorIndentGuide.background1': '#252525',
    'editorIndentGuide.activeBackground1': '#454545',
    'editorWhitespace.foreground': '#303030',
    'editorWidget.background': '#191919',
    'editorWidget.border': '#3A3A3A',
    'editorSuggestWidget.background': '#191919',
    'editorSuggestWidget.border': '#3A3A3A',
    'editorSuggestWidget.selectedBackground': '#333333',
    'editorHoverWidget.background': '#191919',
    'editorHoverWidget.border': '#3A3A3A',
    'editorLink.activeForeground': '#FFFFFF',
    focusBorder: '#777777',
    'scrollbarSlider.background': '#FFFFFF18',
    'scrollbarSlider.hoverBackground': '#FFFFFF30',
    'scrollbarSlider.activeBackground': '#FFFFFF40',
    'editorBracketHighlight.foreground1': '#EEEEEE',
    'editorBracketHighlight.foreground2': '#AAAAAA',
    'editorBracketHighlight.foreground3': '#CCCCCC',
    'editorBracketHighlight.foreground4': '#999999',
    'editorBracketHighlight.foreground5': '#DDDDDD',
    'editorBracketHighlight.foreground6': '#BBBBBB',
  },
});
export default function CodeEditor({
  path,
  language,
  value,
  onChange,
  onSelection,
}: {
  path: string;
  language: string;
  value: string;
  onChange: (value: string) => void;
  onSelection?: (value: string) => void;
}) {
  return (
    <Editor
      path={path}
      height="100%"
      theme="studio-monochrome"
      language={languageForFile(path, language)}
      value={value}
      onChange={(value) => onChange(value || '')}
      onMount={(editor) => {
        editor.onDidChangeCursorSelection((event) =>
          onSelection?.(editor.getModel()?.getValueInRange(event.selection) || ''),
        );
      }}
      options={{
        fontSize: 13,
        fontFamily: 'Cascadia Code, Consolas, monospace',
        lineHeight: 22,
        minimap: { enabled: false },
        automaticLayout: true,
        padding: { top: 16 },
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        bracketPairColorization: { enabled: false },
        renderLineHighlight: 'line',
        overviewRulerBorder: false,
      }}
    />
  );
}
