// MCP tools through a real MCP client over an in-memory transport (no Docker).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createLabServer, MAX_SOURCE_BYTES } from '../src/tools.js';
import { RunnerError } from '../../server/src/runner.js';
import { loadPresets } from '../../server/src/presets.js';
import { convertFortran } from '../../server/src/converters/fortran/index.js';

const presets = await loadPresets();
const OK = "program p\n  print '(a)', '# t x'\n  print *, 0.0d0, 1.0d0\nend program\n";
const GOTO = 'program p\n  integer :: i\n  i = 0\n10 i = i + 1\n  if (i < 3) goto 10\nend program\n';
const PRINTOUT = '# t x\n   0.0000000000000000        1.0000000000000000     \n';

function fakeRunner({ error = null, rows = 10 } = {}) {
  const calls = [];
  return {
    calls,
    async run(input) {
      calls.push(input);
      if (error) throw error;
      const data = Array.from({ length: rows }, (_, i) => [i, i * i]);
      return { status: 'ok', exitCode: 0, trace: { columns: ['t', 'x'], rows: data, warnings: [], skippedWarnings: 0 }, stdout: PRINTOUT, stderr: '', compilerMessages: [], elapsedMs: 5, truncated: false };
    },
  };
}

let client;
let deps;
async function connect(overrides = {}) {
  deps = { runner: fakeRunner(), runPython: async () => ({ status: 'ok', exitCode: 0, stdout: PRINTOUT, stderr: '', elapsedMs: 7 }), presets, ...overrides };
  const server = createLabServer(deps);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '1.0.0' });
  await server.connect(st);
  await client.connect(ct);
}
afterEach(async () => { await client?.close(); });

describe('tool list', () => {
  beforeEach(() => connect());

  it('offers five read-only tools with descriptions and schemas', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['convert_fortran', 'get_preset', 'list_presets', 'resurrect_and_compare', 'run_fortran']);
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(t.description.length).toBeGreaterThan(40);
      expect(t.outputSchema).toBeDefined();
    }
    const run = tools.find((t) => t.name === 'run_fortran');
    expect(run.inputSchema.properties.form.enum).toEqual(['free', 'fixed']);
    expect(run.inputSchema.properties.source.description).toMatch(/64 KB/);
  });
});

describe('run_fortran', () => {
  it('returns a compact summary, not the whole printout', async () => {
    await connect({ runner: fakeRunner({ rows: 100000 }) });
    const r = await client.callTool({ name: 'run_fortran', arguments: { source: OK } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ status: 'ok', columns: ['t', 'x'], rowCount: 100000 });
    expect(r.structuredContent.firstRows).toEqual([[0, 0], [1, 1], [2, 4], [3, 9]]);
    expect(r.structuredContent.lastRows).toHaveLength(4);
    expect(JSON.stringify(r).length).toBeLessThan(4000);
    expect(deps.runner.calls).toEqual([{ source: OK, form: 'free' }]);
  });

  it('reports compile errors with line numbers as a normal result the model can read', async () => {
    const err = new RunnerError('COMPILE_ERROR', 'Compilation failed', { messages: [{ line: 2, column: 8, severity: 'error', text: 'bad' }], compilerOutput: 'x' });
    await connect({ runner: fakeRunner({ error: err }) });
    const r = await client.callTool({ name: 'run_fortran', arguments: { source: 'program p\n x = = 1\nend' } });
    expect(r.structuredContent).toMatchObject({ status: 'compile_error', compilerMessages: [{ line: 2, column: 8 }] });
  });

  it.each([['TIMEOUT', 'timeout'], ['BUSY', 'busy'], ['DOCKER_UNAVAILABLE', 'unavailable']])('maps %s to status %s', async (code, status) => {
    await connect({ runner: fakeRunner({ error: new RunnerError(code, 'x') }) });
    const r = await client.callTool({ name: 'run_fortran', arguments: { source: OK } });
    expect(r.structuredContent.status).toBe(status);
  });

  it('rejects oversized source and bad form before running anything', async () => {
    await connect();
    const big = await client.callTool({ name: 'run_fortran', arguments: { source: 'x'.repeat(MAX_SOURCE_BYTES + 1) } });
    expect(big.isError).toBe(true);
    const badForm = await client.callTool({ name: 'run_fortran', arguments: { source: OK, form: 'punched' } });
    expect(badForm.isError).toBe(true);
    expect(deps.runner.calls).toEqual([]);
  });
});

describe('convert_fortran', () => {
  beforeEach(() => connect());

  it('returns the program without the long helper block by default', async () => {
    const r = await client.callTool({ name: 'convert_fortran', arguments: { source: presets.find((p) => p.id === 'oscillator77').source, form: 'fixed' } });
    expect(r.structuredContent.ok).toBe(true);
    expect(r.structuredContent.python).toContain('for i in range(0, 401):');
    expect(r.structuredContent.python).toMatch(/helpers omitted: _items, _wf;/); // only the helpers the program uses
    expect(r.structuredContent.python).not.toContain('def _fmt_parse');
  });

  it('include_helpers returns the complete runnable file', async () => {
    const src = presets.find((p) => p.id === 'threebody').source;
    const r = await client.callTool({ name: 'convert_fortran', arguments: { source: src, include_helpers: true } });
    expect(r.structuredContent.python).toBe(convertFortran(src, 'free').python);
  });

  it('reports unsupported constructs with the line', async () => {
    const r = await client.callTool({ name: 'convert_fortran', arguments: { source: GOTO } });
    expect(r.structuredContent).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_CONSTRUCT', line: 5, construct: 'GOTO' } });
  });
});

describe('resurrect_and_compare', () => {
  it('identical printouts', async () => {
    await connect({ runner: fakeRunner({ rows: 1 }) });
    const r = await client.callTool({ name: 'resurrect_and_compare', arguments: { source: OK } });
    expect(r.structuredContent.verdict).toBe('identical');
  });

  it('differs: names the columns and sizes of the differences', async () => {
    await connect({ runner: fakeRunner({ rows: 1 }), runPython: async () => ({ status: 'ok', exitCode: 0, stdout: '# t x\n0 1.5\n', stderr: '', elapsedMs: 1 }) });
    const r = await client.callTool({ name: 'resurrect_and_compare', arguments: { source: OK } });
    expect(r.structuredContent.verdict).toBe('differs');
    expect(r.structuredContent.columns.find((c) => c.name === 'x').maxAbs).toBe(1.5); // Fortran printed 0, Python 1.5
  });

  it('not_converted for unsupported Fortran (the Fortran still runs)', async () => {
    await connect();
    const r = await client.callTool({ name: 'resurrect_and_compare', arguments: { source: GOTO } });
    expect(r.structuredContent).toMatchObject({ verdict: 'not_converted', fortran: { status: 'ok' } });
    expect(r.structuredContent.summary).toMatch(/GOTO/);
  });

  it('failed when the Python crashes, with its error output', async () => {
    await connect({ runPython: async () => ({ status: 'error', exitCode: 1, stdout: '', stderr: 'Traceback: boom', elapsedMs: 1 }) });
    const r = await client.callTool({ name: 'resurrect_and_compare', arguments: { source: OK } });
    expect(r.structuredContent).toMatchObject({ verdict: 'failed', python: { status: 'error', stderr: 'Traceback: boom' } });
  });
});

describe('presets', () => {
  beforeEach(() => connect());

  it('list and get', async () => {
    const list = await client.callTool({ name: 'list_presets', arguments: {} });
    expect(list.structuredContent.presets.map((p) => p.id)).toEqual(presets.map((p) => p.id));
    const one = await client.callTool({ name: 'get_preset', arguments: { id: 'oscillator77' } });
    expect(one.structuredContent).toMatchObject({ id: 'oscillator77', form: 'fixed' });
    expect(one.structuredContent.source).toContain('PROGRAM OSC77');
  });

  it('unknown preset is an error result listing the valid ids', async () => {
    const r = await client.callTool({ name: 'get_preset', arguments: { id: 'nope' } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/oscillator77/);
  });
});
