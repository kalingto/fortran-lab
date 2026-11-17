// Needs Docker and the sandbox image (npm run build:sandbox).
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createRunner, SANDBOX_LABEL } from '../src/runner.js';

function dockerReady() {
  try {
    execFileSync('docker', ['image', 'inspect', 'fortran-lab-sandbox:latest'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const ready = dockerReady();
if (!ready) console.warn('Skipping sandbox integration tests: Docker or fortran-lab-sandbox:latest is not available');

function leftoverContainers() {
  return execFileSync('docker', ['ps', '-aq', '--filter', `label=${SANDBOX_LABEL}`], { encoding: 'utf8' }).trim();
}

async function waitForNoContainers(ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (leftoverContainers() === '') return '';
    await new Promise((r) => setTimeout(r, 200));
  }
  return leftoverContainers();
}

describe.skipIf(!ready)('sandbox runner (Docker)', () => {
  const runner = createRunner({ timeoutMs: 8000 });

  beforeAll(() => { expect(leftoverContainers()).toBe(''); });
  afterEach(async () => { expect(await waitForNoContainers()).toBe(''); }); // R2.6

  it('compiles and runs free-form source and returns a Trace', async () => {
    const res = await runner.run({ source: `program p
  integer :: i
  print '(a)', '# t x'
  do i = 0, 4
    print *, i*0.5d0, (i*0.5d0)**2
  end do
end program` });
    expect(res.status).toBe('ok');
    expect(res.trace.columns).toEqual(['t', 'x']);
    expect(res.trace.rows).toEqual([[0, 0], [0.5, 0.25], [1, 1], [1.5, 2.25], [2, 4]]);
  });

  it('compiles fixed-form F77 source', async () => {
    const source = [
      '      PROGRAM F77',
      '      DO 10 I = 1, 3',
      '      WRITE(*,*) I, I*I',
      '   10 CONTINUE',
      '      END',
    ].join('\n');
    const res = await runner.run({ source, form: 'fixed' });
    expect(res.trace.rows).toEqual([[1, 1], [2, 4], [3, 9]]);
  });

  it('returns compiler messages with line numbers on a compile error (R2.7)', async () => {
    await expect(runner.run({ source: 'program bad\n  x = = 1\nend program\n' })).rejects.toMatchObject({
      code: 'COMPILE_ERROR',
      messages: [expect.objectContaining({ line: 2, severity: 'error' })],
    });
  });

  it('reports a runtime error and keeps partial output', async () => {
    const res = await runner.run({ source: "program p\n  print *, 1.0, 2.0\n  error stop 3\nend program" });
    expect(res.status).toBe('runtime_error');
    expect(res.exitCode).toBe(3);
    expect(res.trace.rows).toEqual([[1, 2]]);
  });

  it('stops an infinite loop at the timeout (R2.3)', async () => {
    const fast = createRunner({ timeoutMs: 3000 });
    const started = Date.now();
    await expect(fast.run({ source: 'program p\n  do\n  end do\nend program' }))
      .rejects.toMatchObject({ code: 'TIMEOUT', stage: 'run' });
    expect(Date.now() - started).toBeLessThan(6000);
  });

  it('caps an output flood and stops the program (R2.4)', async () => {
    const capped = createRunner({ maxStdoutBytes: 64 * 1024 });
    const res = await capped.run({ source: 'program p\n  do\n    print *, 1.0d0, 2.0d0\n  end do\nend program' });
    expect(res.status).toBe('output_truncated');
    expect(res.truncated).toBe(true);
    expect(Buffer.byteLength(res.stdout)).toBeLessThanOrEqual(64 * 1024);
    expect(res.trace.rows.length).toBeGreaterThan(100);
  });

  it('runs with no network, a read-only root and a non-root user (R2.2)', async () => {
    // With --network none the IPv4 routing table is empty. (Interface names are
    // not a good check: the kernel adds stub tunnel devices such as tunl0 to every
    // network namespace.)
    const res = await runner.run({ source: `program p
  call execute_command_line('tail -n +2 /proc/net/route | wc -l')
  call execute_command_line('id -u')
  call execute_command_line('touch /etc/x 2>/dev/null && echo writable || echo readonly')
end program` });
    expect(res.stdout.trim().split(/\s+/)).toEqual(['0', '1000', 'readonly']);
  });

  it('enforces the concurrency cap', async () => {
    const one = createRunner({ maxConcurrent: 1, maxQueue: 0 });
    const src = "program p\n  print *, 1\nend program";
    const first = one.run({ source: src });
    await expect(one.run({ source: src })).rejects.toMatchObject({ code: 'BUSY' });
    await expect(first).resolves.toMatchObject({ status: 'ok' });
  });

  it('reports a missing image clearly', async () => {
    const missing = createRunner({ image: 'fortran-lab-sandbox:does-not-exist' });
    await expect(missing.run({ source: 'end' })).rejects.toMatchObject({ code: 'SANDBOX_IMAGE_MISSING' });
  });
});
