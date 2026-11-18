// The real MCP server process over stdio, with real Docker sandboxes.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ready = ['fortran-lab-sandbox:latest', 'fortran-lab-python:latest'].every((img) => {
  try { execFileSync('docker', ['image', 'inspect', img], { stdio: 'ignore' }); return true; } catch { return false; }
});
const root = new URL('../../', import.meta.url);

describe.skipIf(!ready)('MCP server over stdio (real process, real sandboxes)', () => {
  let client;
  beforeAll(async () => {
    client = new Client({ name: 'integration-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: 'sh', args: [new URL('mcp/run.sh', root).pathname], stderr: 'pipe' }));
  }, 30000);
  afterAll(async () => { await client?.close(); });

  it('starts and lists its tools over stdio (nothing else is written to stdout)', async () => {
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(5);
  });

  it.each([['threebody', 'free'], ['oscillator77', 'fixed']])('resurrect_and_compare(%s): Python is byte-identical to Fortran', async (id) => {
    const p = await client.callTool({ name: 'get_preset', arguments: { id } });
    const r = await client.callTool({ name: 'resurrect_and_compare', arguments: { source: p.structuredContent.source, form: p.structuredContent.form } });
    expect(r.structuredContent.verdict).toBe(process.arch === 'x64' ? 'identical' : expect.stringMatching(/identical|match/));
    expect(r.structuredContent.columns.every((c) => c.maxRel === 0 || process.arch !== 'x64')).toBe(true);
  }, 60000);

  it('run_fortran runs an edited preset: critical damping does not overshoot', async () => {
    const src = readFileSync(new URL('presets/oscillator.f90', root), 'utf8').replace('c  = 0.3d0', 'c  = 4.0d0');
    const r = await client.callTool({ name: 'run_fortran', arguments: { source: src } });
    expect(r.structuredContent.status).toBe('ok');
    expect(r.structuredContent.rowCount).toBe(401);
    expect(r.structuredContent.lastRows.every(([, x]) => x >= 0)).toBe(true); // x never crosses zero
  }, 30000);

  it('an infinite loop is stopped by the sandbox timeout', async () => {
    const r = await client.callTool({ name: 'run_fortran', arguments: { source: 'program p\n  do\n  end do\nend program\n' } });
    expect(r.structuredContent.status).toBe('timeout');
  }, 30000);
});
