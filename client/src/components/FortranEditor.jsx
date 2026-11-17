import { useEffect, useRef } from 'react';
import Editor from '@monaco-editor/react';
import { monaco } from '../monacoSetup.js';
import { languageFor } from '../fortranLanguage.js';

/**
 * Fortran code editor. Shows compiler messages as squiggles and runs on Ctrl/Cmd+Enter.
 * @param {{ value: string, form: 'free'|'fixed', onChange: (v: string) => void, onRun: () => void,
 *           messages: {line:number|null, column:number|null, severity:string, text:string}[] }} props
 */
export default function FortranEditor({ value, form, onChange, onRun, messages, onEditorReady }) {
  const editorRef = useRef(null);
  const onRunRef = useRef(onRun);
  onRunRef.current = onRun;

  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(model, 'gfortran', (messages ?? []).filter((m) => m.line).map((m) => ({
      startLineNumber: m.line,
      startColumn: m.column ?? 1,
      endLineNumber: m.line,
      endColumn: model.getLineMaxColumn(Math.min(m.line, model.getLineCount())),
      message: m.text,
      severity: m.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
    })));
  }, [messages, value]);

  return (
    <Editor
      language={languageFor(form)}
      theme="phosphor"
      value={value}
      onChange={(v) => onChange(v ?? '')}
      onMount={(editor) => {
        editorRef.current = editor;
        onEditorReady?.(editor);
        if (import.meta.env.DEV) window.__labEditor = editor; // used by scripts/browser-check.mjs
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => onRunRef.current());
      }}
      loading={<div className="editor-loading">LOADING EDITOR…</div>}
      options={{
        fontFamily: '"IBM Plex Mono", "Courier New", monospace',
        fontSize: 14,
        minimap: { enabled: false },
        rulers: form === 'fixed' ? [6, 72] : [],
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: 2,
        renderLineHighlight: 'line',
        cursorBlinking: 'phase',
      }}
    />
  );
}
