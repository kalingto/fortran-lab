// The Fortran Lab as MCP tools (requirement R10). All tools are read-only: they run code in
// the sandboxes and return results; they never write files or change the project.
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { parseTrace } from '@fortran-lab/shared';
import { RunnerError } from '../../server/src/runner.js';
import { convertFortran, ConvertError } from '../../server/src/converters/fortran/index.js';
import { compareTraces, describeComparison } from '../../client/src/compare.js';
import { HELPERS } from '../../server/src/converters/fortran/runtime.js';

export const MAX_SOURCE_BYTES = 64 * 1024;
const SAMPLE_ROWS = 4;
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const source = z.string().min(1).max(MAX_SOURCE_BYTES)
  .describe('Complete Fortran program (main PROGRAM plus any CONTAINS/external procedures). Up to 64 KB.');
const form = z.enum(['free', 'fixed']).default('free')
  .describe('"fixed" for FORTRAN 77 punched-card layout (code from column 7, C in column 1 for comments), "free" for Fortran 90+.');

const message = z.object({ line: z.number().nullable(), column: z.number().nullable(), severity: z.string(), text: z.string() });
const runOutput = z.object({
  status: z.enum(['ok', 'runtime_error', 'output_truncated', 'killed', 'compile_error', 'timeout', 'busy', 'unavailable', 'error']),
  message: z.string().optional(),
  exitCode: z.number().nullable(),
  columns: z.array(z.string()),
  rowCount: z.number(),
  firstRows: z.array(z.array(z.number().nullable())),
  lastRows: z.array(z.array(z.number().nullable())),
  compilerMessages: z.array(message),
  stderr: z.string(),
  parseWarnings: z.number(),
  elapsedMs: z.number(),
});

const toJsonRows = (rows) => rows.map((r) => r.map((x) => (Number.isFinite(x) ? x : null)));
const text = (obj) => [{ type: 'text', text: JSON.stringify(obj, null, 2) }];
const clip = (s, n = 2000) => (s.length > n ? `${s.slice(0, n)}… (${s.length - n} more characters)` : s);

/** Compact, model-sized summary of a sandbox run. */
async function runFortranSummary(runner, src, frm) {
  try {
    const r = await runner.run({ source: src, form: frm });
    return {
      summary: {
        status: r.status, exitCode: r.exitCode, columns: r.trace.columns, rowCount: r.trace.rows.length,
        firstRows: toJsonRows(r.trace.rows.slice(0, SAMPLE_ROWS)),
        lastRows: toJsonRows(r.trace.rows.length > SAMPLE_ROWS ? r.trace.rows.slice(-SAMPLE_ROWS) : []),
        compilerMessages: r.compilerMessages, stderr: clip(r.stderr), parseWarnings: r.trace.warnings.length + r.trace.skippedWarnings, elapsedMs: r.elapsedMs,
      },
      raw: r,
    };
  } catch (e) {
    if (!(e instanceof RunnerError)) throw e;
    const status = { COMPILE_ERROR: 'compile_error', TIMEOUT: 'timeout', BUSY: 'busy', DOCKER_UNAVAILABLE: 'unavailable', SANDBOX_IMAGE_MISSING: 'unavailable' }[e.code] ?? 'error';
    return {
      summary: {
        status, message: e.message, exitCode: null, columns: [], rowCount: 0, firstRows: [], lastRows: [],
        compilerMessages: e.messages ?? [], stderr: clip(e.compilerOutput ?? ''), parseWarnings: 0, elapsedMs: e.elapsedMs ?? 0,
      },
      raw: null,
    };
  }
}

/** The converted program without the long helper block, unless the caller wants it. */
function programOnly(python) {
  const start = python.indexOf('#region Fortran semantics helpers');
  const end = python.indexOf('#endregion', start);
  if (start === -1 || end === -1) return python;
  // Name the helpers the program uses (not their internal functions such as _fmt_parse)
  const helpers = [...python.slice(start, end).matchAll(/^def (_\w+)\(/gm)].map((m) => m[1]).filter((n) => n in HELPERS);
  return `${python.slice(0, start)}# (helpers omitted: ${helpers.join(', ')}; call again with include_helpers: true for the runnable file)\n${python.slice(end + '#endregion'.length)}`;
}

/**
 * @param {{ runner: { run: Function }, runPython: (code: string) => Promise<object>, presets: object[] }} deps
 */
export function createLabServer({ runner, runPython, presets }) {
  const server = new McpServer({ name: 'fortran-lab', version: '0.1.0' }, { maxToolInputElements: 100 });

  server.registerTool('run_fortran', {
    title: 'Run Fortran',
    description: 'Compile a Fortran program with gfortran -O2 and run it in a locked-down sandbox (no network, read-only, 128 MB, 10 s). '
      + 'The program should print numbers in columns, optionally after a header line such as "# t x v". '
      + 'Returns the status, column names, row count, the first and last rows, and compiler messages with line numbers.',
    inputSchema: z.object({ source, form }),
    outputSchema: runOutput,
    annotations: READ_ONLY,
  }, async ({ source: src, form: frm }) => {
    const { summary } = await runFortranSummary(runner, src, frm);
    return { content: text(summary), structuredContent: summary };
  });

  server.registerTool('convert_fortran', {
    title: 'Convert Fortran to Python',
    description: 'Convert a Fortran program to Python/NumPy with the lab\'s deterministic rule-based converter (no AI). '
      + 'Returns the program part of the Python (helpers omitted unless include_helpers is true) and warnings, or the unsupported construct and its line.',
    inputSchema: z.object({ source, form, include_helpers: z.boolean().default(false).describe('Return the complete runnable file including the Fortran-semantics helper functions (long).') }),
    outputSchema: z.object({
      ok: z.boolean(),
      python: z.string().optional(),
      warnings: z.array(z.string()),
      error: z.object({ code: z.string(), message: z.string(), line: z.number().nullable(), construct: z.string().nullable() }).optional(),
    }),
    annotations: READ_ONLY,
  }, async ({ source: src, form: frm, include_helpers: full }) => {
    let out;
    try {
      const r = convertFortran(src, frm);
      out = { ok: true, python: full ? r.python : programOnly(r.python), warnings: r.warnings };
    } catch (e) {
      if (!(e instanceof ConvertError)) throw e;
      out = { ok: false, warnings: [], error: { code: e.code, message: e.message, line: e.line, construct: e.construct } };
    }
    return { content: out.ok ? [{ type: 'text', text: out.python }, ...(out.warnings.length ? [{ type: 'text', text: `Warnings:\n- ${out.warnings.join('\n- ')}` }] : [])] : text(out), structuredContent: out };
  });

  server.registerTool('resurrect_and_compare', {
    title: 'Resurrect and compare',
    description: 'Run the Fortran in the gfortran sandbox, convert it to Python/NumPy, run the Python in a separate no-network Python sandbox, '
      + 'and compare the two printouts column by column. Verdicts: identical (byte-identical printouts), match (all values within 1e-6 relative), '
      + 'differs, incomparable (different columns or row counts), not_converted, failed.',
    inputSchema: z.object({ source, form }),
    outputSchema: z.object({
      verdict: z.enum(['identical', 'match', 'differs', 'incomparable', 'not_converted', 'failed']),
      summary: z.string(),
      rows: z.number(),
      columns: z.array(z.object({ name: z.string(), maxAbs: z.number().nullable(), maxRel: z.number().nullable() })),
      fortran: z.object({ status: z.string(), elapsedMs: z.number() }),
      python: z.object({ status: z.string(), exitCode: z.number().nullable(), elapsedMs: z.number(), stderr: z.string() }).optional(),
      conversion: z.object({ warnings: z.array(z.string()), error: z.string().optional() }),
    }),
    annotations: READ_ONLY,
  }, async ({ source: src, form: frm }) => {
    let conv; let convError;
    try { conv = convertFortran(src, frm); } catch (e) { if (!(e instanceof ConvertError)) throw e; convError = e; }
    const [{ summary: f, raw }, py] = await Promise.all([
      runFortranSummary(runner, src, frm),
      conv ? runPython(conv.python) : Promise.resolve(null),
    ]);
    const base = { fortran: { status: f.status, elapsedMs: f.elapsedMs }, conversion: { warnings: conv?.warnings ?? [], ...(convError ? { error: convError.message } : {}) } };
    const finite = (x) => (Number.isFinite(x) ? x : null);
    let out;
    if (convError) out = { ...base, verdict: 'not_converted', summary: `Not converted: ${convError.message}`, rows: f.rowCount, columns: [] };
    else if (!raw || py.status !== 'ok') {
      const why = !raw ? `Fortran ${f.status}${f.message ? `: ${f.message}` : ''}` : `Python ${py.status} (exit ${py.exitCode})`;
      out = { ...base, verdict: 'failed', summary: `Could not compare: ${why}`, rows: f.rowCount, columns: [], python: py && { status: py.status, exitCode: py.exitCode, elapsedMs: py.elapsedMs, stderr: clip(py.stderr) } };
    } else {
      const c = compareTraces(raw.trace, parseTrace(py.stdout), { fortranText: raw.stdout, pythonText: py.stdout });
      out = {
        ...base, verdict: c.verdict, summary: describeComparison(c), rows: c.rows.fortran,
        columns: c.columns.map((col) => ({ name: col.name, maxAbs: finite(col.maxAbs), maxRel: finite(col.maxRel) })),
        python: { status: py.status, exitCode: py.exitCode, elapsedMs: py.elapsedMs, stderr: clip(py.stderr) },
      };
    }
    return { content: text(out), structuredContent: out };
  });

  server.registerTool('list_presets', {
    title: 'List preset programs',
    description: 'List the example physics programs that ship with the lab (FORTRAN 77 and Fortran 90).',
    outputSchema: z.object({ presets: z.array(z.object({ id: z.string(), title: z.string(), form: z.string(), description: z.string() })) }),
    annotations: READ_ONLY,
  }, async () => {
    const out = { presets: presets.map(({ id, title, form: frm, description }) => ({ id, title, form: frm, description })) };
    return { content: text(out), structuredContent: out };
  });

  server.registerTool('get_preset', {
    title: 'Get a preset program',
    description: 'Return the Fortran source of one preset program, for example to modify a parameter and run it.',
    inputSchema: z.object({ id: z.string().max(40).describe('Preset id from list_presets, e.g. "oscillator77" or "threebody"') }),
    outputSchema: z.object({ id: z.string(), title: z.string(), form: z.enum(['free', 'fixed']), source: z.string() }),
    annotations: READ_ONLY,
  }, async ({ id }) => {
    const p = presets.find((x) => x.id === id);
    if (!p) return { content: [{ type: 'text', text: `No preset "${id}". Available: ${presets.map((x) => x.id).join(', ')}` }], isError: true };
    const out = { id: p.id, title: p.title, form: p.form, source: p.source };
    return { content: [{ type: 'text', text: p.source }], structuredContent: out };
  });

  return server;
}
