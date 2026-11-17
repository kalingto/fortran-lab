// Fortran 77/90 syntax highlighting for Monaco (Monarch tokenizer). Case-insensitive.

const KEYWORDS = [
  'program', 'end', 'endprogram', 'subroutine', 'endsubroutine', 'function', 'endfunction', 'module', 'endmodule',
  'contains', 'use', 'only', 'implicit', 'none', 'call', 'return', 'stop', 'error', 'do', 'enddo', 'while',
  'if', 'then', 'else', 'elseif', 'endif', 'select', 'case', 'default', 'endselect', 'where', 'elsewhere',
  'forall', 'goto', 'go', 'to', 'continue', 'cycle', 'exit', 'print', 'write', 'read', 'open', 'close',
  'format', 'parameter', 'dimension', 'allocatable', 'allocate', 'deallocate', 'intent', 'in', 'out', 'inout',
  'pure', 'elemental', 'recursive', 'result', 'save', 'data', 'common', 'external', 'intrinsic', 'type', 'endtype',
  'interface', 'endinterface', 'public', 'private', 'optional', 'pointer', 'target', 'kind', 'len',
];
const TYPES = ['integer', 'real', 'double', 'precision', 'doubleprecision', 'complex', 'logical', 'character'];
const INTRINSICS = [
  'abs', 'sqrt', 'exp', 'log', 'log10', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh',
  'mod', 'modulo', 'min', 'max', 'sum', 'product', 'maxval', 'minval', 'size', 'shape', 'dot_product', 'matmul',
  'nint', 'int', 'dble', 'float', 'sign', 'floor', 'ceiling', 'huge', 'tiny', 'epsilon', 'trim', 'adjustl',
  'present', 'allocated', 'any', 'all', 'count', 'reshape', 'transpose', 'execute_command_line',
];

function tokenizer(fixedForm) {
  return {
    ignoreCase: true,
    keywords: KEYWORDS,
    types: TYPES,
    intrinsics: INTRINSICS,
    tokenizer: {
      root: [
        // Fixed form (F77) only: C, c or * in column 1 starts a comment line.
        ...(fixedForm ? [[/^[cC*].*$/, 'comment']] : []),
        [/!.*$/, 'comment'],
        [/'([^'\n]|'')*'/, 'string'],
        [/"([^"\n]|"")*"/, 'string'],
        [/\.(true|false)\.(_\w+)?/, 'constant'],
        [/\.(and|or|not|eqv|neqv|eq|ne|lt|le|gt|ge)\./, 'operator'],
        [/(\d+\.\d*|\.\d+|\d+)([eEdDqQ][+-]?\d+)?(_\w+)?/, 'number'],
        [/[a-zA-Z_]\w*/, { cases: { '@keywords': 'keyword', '@types': 'type', '@intrinsics': 'predefined', '@default': 'identifier' } }],
        [/[=+\-*/<>]+|::/, 'operator'],
      ],
    },
  };
}

/** Language id for a source form. */
export const languageFor = (form) => (form === 'fixed' ? 'fortran-fixed' : 'fortran');

export function registerFortran(monaco) {
  const config = {
    comments: { lineComment: '!' },
    brackets: [['(', ')'], ['[', ']']],
    autoClosingPairs: [{ open: '(', close: ')' }, { open: '[', close: ']' }, { open: "'", close: "'", notIn: ['string'] }, { open: '"', close: '"', notIn: ['string'] }],
  };
  monaco.languages.register({ id: 'fortran', extensions: ['.f90'], aliases: ['Fortran (free form)'] });
  monaco.languages.register({ id: 'fortran-fixed', extensions: ['.f', '.for'], aliases: ['Fortran 77 (fixed form)'] });
  for (const [id, fixed] of [['fortran', false], ['fortran-fixed', true]]) {
    monaco.languages.setLanguageConfiguration(id, config);
    monaco.languages.setMonarchTokensProvider(id, tokenizer(fixed));
  }
}

export const FORTRAN_THEME = {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '4f8a5b', fontStyle: 'italic' },
    { token: 'keyword', foreground: '7dff9a', fontStyle: 'bold' },
    { token: 'type', foreground: 'ffb000' },
    { token: 'predefined', foreground: '66ccff' },
    { token: 'number', foreground: 'ffd27f' },
    { token: 'string', foreground: 'ff9fb2' },
    { token: 'constant', foreground: 'ff9fb2' },
    { token: 'operator', foreground: 'b8f5c4' },
    { token: 'identifier', foreground: 'c8f7d2' },
  ],
  colors: {
    'editor.background': '#08110b',
    'editor.foreground': '#c8f7d2',
    'editorLineNumber.foreground': '#2f6b45',
    'editorLineNumber.activeForeground': '#7dff9a',
    'editorCursor.foreground': '#7dff9a',
    'editor.selectionBackground': '#1f4d2e',
    'editor.lineHighlightBackground': '#0f1f14',
    'editorGutter.background': '#08110b',
  },
};
