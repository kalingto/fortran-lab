import { describe, it, expect } from 'vitest';
import { buildDockerArgs, parseCompilerMessages, Limiter, RunnerError, createRunner } from '../src/runner.js';

const base = { name: 'flab-test', image: 'img:1', memory: '128m', cpus: '1', pidsLimit: 64 };

describe('buildDockerArgs', () => {
  it('includes every sandbox restriction from R2.2', () => {
    const args = buildDockerArgs({ ...base, form: 'free' });
    const joined = args.join(' ');
    for (const flag of ['--rm', '--network none', '--read-only', '--memory 128m', '--memory-swap 128m',
      '--cpus 1', '--pids-limit 64', '--cap-drop ALL', '--security-opt no-new-privileges',
      '--user 1000:1000', '--pull never']) {
      expect(joined).toContain(flag);
    }
    expect(args.slice(-2)).toEqual(['img:1', 'free']);
  });

  it('rejects any form outside the allow-list', () => {
    for (const form of ['FREE', 'free; rm -rf /', '', undefined, '--privileged']) {
      expect(() => buildDockerArgs({ ...base, form })).toThrow(RunnerError);
    }
  });
});

describe('parseCompilerMessages', () => {
  it('extracts line, column and text from gfortran output', () => {
    const stderr = '/work/main.f90:2:8:\n\n    2 |   x = = 1\n      |        1\nError: Invalid character in name at (1)\n'
      + '/work/main.f:5:3:\n\nWarning: Unused variable \'y\' declared at (1)\n';
    expect(parseCompilerMessages(stderr)).toEqual([
      { line: 2, column: 8, severity: 'error', text: 'Invalid character in name at (1)' },
      { line: 5, column: 3, severity: 'warning', text: "Unused variable 'y' declared at (1)" },
    ]);
  });

  it('handles errors without a location', () => {
    expect(parseCompilerMessages('Fatal Error: cannot open file')).toEqual([
      { line: null, column: null, severity: 'error', text: 'cannot open file' },
    ]);
  });
});

describe('Limiter', () => {
  it('never runs more than max tasks at once and rejects when the queue is full', async () => {
    const limiter = new Limiter(2, 3);
    let active = 0;
    let peak = 0;
    const releases = [];
    const task = () => limiter.run(() => new Promise((resolve) => {
      active += 1; peak = Math.max(peak, active);
      releases.push(() => { active -= 1; resolve(); });
    }));

    const running = [task(), task(), task(), task(), task()]; // 2 active + 3 queued
    await expect(task()).rejects.toMatchObject({ code: 'BUSY' });
    while (releases.length || limiter.active) {
      await new Promise((r) => setTimeout(r, 0));
      releases.shift()?.();
    }
    await Promise.all(running);
    expect(peak).toBe(2);
    expect(limiter.active).toBe(0);
  });

  it('frees the slot when a task throws', async () => {
    const limiter = new Limiter(1, 0);
    await expect(limiter.run(async () => { throw new Error('x'); })).rejects.toThrow('x');
    await expect(limiter.run(async () => 42)).resolves.toBe(42);
  });
});

describe('createRunner input validation (no Docker needed)', () => {
  const runner = createRunner({ dockerPath: '/nonexistent/docker' });

  it.each([
    [{}, 'BAD_REQUEST'],
    [{ source: '   ' }, 'BAD_REQUEST'],
    [{ source: 'end', form: 'weird' }, 'BAD_REQUEST'],
    [{ source: 'x'.repeat(64 * 1024 + 1) }, 'SOURCE_TOO_LARGE'],
  ])('rejects %#', async (input, code) => {
    await expect(runner.run(input)).rejects.toMatchObject({ code });
  });

  it('reports DOCKER_UNAVAILABLE when the docker CLI is missing', async () => {
    await expect(runner.run({ source: 'end' })).rejects.toMatchObject({ code: 'DOCKER_UNAVAILABLE' });
  });
});
