import Editor from '@monaco-editor/react';
import '../monacoSetup.js';

/** Read-only code viewer (used for the resurrected Python). */
export default function CodeView({ value, language = 'python' }) {
  return (
    <Editor
      onMount={(editor) => {
        // Fold the generated helper region so the converted program is what you see first
        setTimeout(() => editor.getAction('editor.foldAllMarkerRegions')?.run(), 50);
      }}
      language={language}
      theme="phosphor"
      value={value}
      loading={<div className="editor-loading">LOADING…</div>}
      options={{
        readOnly: true,
        domReadOnly: true,
        fontFamily: '"IBM Plex Mono", "Courier New", monospace',
        fontSize: 13,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        renderLineHighlight: 'none',
      }}
    />
  );
}
