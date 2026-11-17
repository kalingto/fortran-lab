// Tests for the Kiro hook rules in .kiro/hooks/lib.mjs, plus end-to-end runs of the hook scripts.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gitignoreIgnores, guardWrite, guardShell, checksFor, findSecrets, REQUIRED_KIRO_PATHS } from '../.kiro/hooks/lib.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const hook = (script, event) => spawnSync('sh', [path.join(ROOT, '.kiro/hooks/node.sh'), script], { input: JSON.stringify(event), encoding: 'utf8', cwd: ROOT });

// Fake credentials assembled at run time so this file never contains a real-looking secret.
const FAKE_AWS_KEY = ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('');
const FAKE_GH = ['ghp', '_', 'a'.repeat(36)].join('');
const FAKE_PEM = ['-----BEGIN', 'OPENSSH', 'PRIVATE', 'KEY-----'].join(' ');

describe('gitignoreIgnores agrees with git check-ignore', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'flab-ignore-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  // Same layout as the project, so git knows which paths are directories
  for (const p of REQUIRED_KIRO_PATHS.slice(1)) {
    mkdirSync(path.join(dir, path.dirname(p)), { recursive: true });
    writeFileSync(path.join(dir, p), 'x');
  }
  /** One git call per .gitignore text: which of the required paths does git ignore? */
  const gitIgnored = (text) => {
    writeFileSync(path.join(dir, '.gitignore'), text);
    const r = spawnSync('git', ['check-ignore', '--no-index', ...REQUIRED_KIRO_PATHS], { cwd: dir, encoding: 'utf8' });
    return new Set(r.stdout.split('\n').filter(Boolean));
  };
  const agrees = (text) => {
    const git = gitIgnored(text);
    return REQUIRED_KIRO_PATHS.every((p) => gitignoreIgnores(text, p) === git.has(p));
  };

  const cases = ['.kiro', '.kiro/', '/.kiro/', '.kiro/*', '.kiro/**', '**/.kiro', '.*', '.k*', '*', '.kiro/specs/', '.kiro/hooks/.state/',
    'node_modules/\ndist/', '.kiro\n!.kiro', '*.md', 'specs/', '.kiro/steering/*.md', '# .kiro', '.kiro/agents', 'tasks.md', '.kiro/hooks/*.mjs\n!.kiro/hooks/lib.mjs'];
  it.each([...cases, '.kiro\n!specs', '.kiro/\n!.kiro/specs/'])('%j', (text) => {
    const git = gitIgnored(text);
    for (const p of REQUIRED_KIRO_PATHS) expect(gitignoreIgnores(text, p), `${p}`).toBe(git.has(p));
  });

  it('property: matches git for generated patterns', () => {
    const seg = fc.constantFrom('.kiro', 'specs', 'hooks', 'steering', 'agents', 'fortran-lab', '*', '**', '.*', '*.md', '*.mjs', 'lib.mjs', 'tasks.md', 'x');
    const pattern = fc.tuple(fc.boolean(), fc.boolean(), fc.array(seg, { minLength: 1, maxLength: 3 }), fc.boolean())
      .map(([neg, lead, segs, trail]) => `${neg ? '!' : ''}${lead ? '/' : ''}${segs.join('/')}${trail ? '/' : ''}`);
    fc.assert(fc.property(fc.array(pattern, { minLength: 1, maxLength: 3 }), (lines) => agrees(lines.join('\n'))), { numRuns: 120 });
    rmSync(dir, { recursive: true, force: true });
  }, 30000);
});

describe('guardWrite', () => {
  it('blocks .gitignore edits that would ignore .kiro, in every write mode', () => {
    expect(guardWrite({ path: '.gitignore', command: 'create', content: 'node_modules/\n.kiro/\n' })).toMatch(/Kiroween/);
    expect(guardWrite({ path: '.gitignore', command: 'insert', content: '.*' }, 'node_modules/')).toMatch(/\.kiro/);
    expect(guardWrite({ path: '.gitignore', command: 'strReplace', oldStr: 'dist/', newStr: 'dist/\n.kiro' }, 'dist/\n')).toMatch(/\.kiro/);
  });

  it('allows ordinary .gitignore edits, including ignoring hook state under .kiro', () => {
    expect(guardWrite({ path: '.gitignore', command: 'insert', content: '.kiro/hooks/.state/' }, 'node_modules/\n')).toBeNull();
    expect(guardWrite({ path: '.gitignore', command: 'create', content: 'node_modules/\ncoverage/\n' })).toBeNull();
  });

  it('blocks credentials in any file', () => {
    expect(guardWrite({ path: 'server/src/x.js', command: 'create', content: `const key = '${FAKE_AWS_KEY}';` })).toMatch(/AWS access key/);
    expect(guardWrite({ path: 'README.md', command: 'strReplace', oldStr: 'a', newStr: `token ${FAKE_GH}` })).toMatch(/GitHub token/);
    expect(guardWrite({ path: 'k.pem', command: 'create', content: `${FAKE_PEM}\nabc` })).toMatch(/private key/);
  });

  it('allows normal code', () => {
    expect(guardWrite({ path: 'server/src/app.js', command: 'create', content: 'const AKIA = 1; // not a key' })).toBeNull();
  });
});

describe('guardShell', () => {
  it.each([
    'git push --force origin main', 'git push -f', 'cd x && git reset --hard HEAD~1', 'git clean -fdx',
    'git commit --no-verify -m x', 'git commit -nm "x"', 'git config --global user.name x',
    'rm -rf /', 'rm -rf ~', 'rm -rf .', 'rm -rf ..', 'rm -fr $HOME', 'docker system prune -af', 'docker image prune',
  ])('blocks: %s', (cmd) => { expect(guardShell(cmd)).not.toBeNull(); });

  it.each([
    'git push origin main', 'git status', 'git commit -q -m "fix"', 'git commit -m "no -n here"', 'git config user.name "Ka Ling To"',
    'rm -f scripts/.seed.test.js', 'rm -rf /tmp/flab-chrome', 'rm -rf ./dist', 'npm test', 'docker run --rm img', 'git log --oneline -n 5',
  ])('allows: %s', (cmd) => { expect(guardShell(cmd)).toBeNull(); });
});

describe('checksFor', () => {
  it.each([
    ['presets/threebody.f90', ['fortran']],
    ['presets/oscillator77.f', ['fortran']],
    ['presets/presets.json', ['json', 'vitest']],
    ['server/src/converters/fortran/codegen.js', ['vitest']],
    ['client/src/plot/decimate.js', ['vitest']],
    ['server/test/api.test.js', ['vitest']],
    ['.gitignore', ['kiro-tracked']],
    ['.kiro/agents/fortran-lab.json', ['json']],
    ['.kiro/hooks/lib.mjs', ['vitest']],
    ['README.md', []],
    ['.kiro/specs/fortran-lab/tasks.md', []],
  ])('%s', (file, kinds) => { expect(checksFor(file).map((c) => c.kind)).toEqual(kinds); });
});

describe('findSecrets', () => {
  it('finds nothing in the project sources it guards', () => {
    const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => /\.(m?js|jsx|json|md|f90|f|sh)$/.test(f) && !f.includes('package-lock'));
    const hits = files.filter((f) => existsSync(path.join(ROOT, f))).flatMap((f) => findSecrets(readFileSync(path.join(ROOT, f), 'utf8')).map((s) => `${f}: ${s}`));
    expect(hits).toEqual([]);
  });
});

describe('hook scripts end to end', () => {
  it('guard blocks with exit 2 and a reason for Kiro', () => {
    const r = hook('guard.mjs', { hook_event_name: 'preToolUse', tool_name: 'shell', tool_input: { command: 'git push --force' } });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Blocked by the fortran-lab guard hook: force-pushing/);
  });

  it('guard allows normal tool calls', () => {
    expect(hook('guard.mjs', { tool_name: 'shell', tool_input: { command: 'npm test' } }).status).toBe(0);
    expect(hook('guard.mjs', { tool_name: 'write', tool_input: { command: 'create', path: path.join(ROOT, 'notes.txt'), content: 'hi' } }).status).toBe(0);
  });

  it('guard reads the current .gitignore for edits', () => {
    const r = hook('guard.mjs', { tool_name: 'write', tool_input: { command: 'insert', path: path.join(ROOT, '.gitignore'), content: '.kiro/' } });
    expect(r.status).toBe(2);
  });

  it('after-write ignores files outside the project and files with no checks', () => {
    expect(hook('after-write.mjs', { tool_input: { path: '/tmp/elsewhere.f90' } }).status).toBe(0);
    expect(hook('after-write.mjs', { tool_input: { path: path.join(ROOT, 'README.md') } }).status).toBe(0);
  });

  it('after-write validates JSON files', () => {
    const scratch = path.join(ROOT, '.kiro/hooks/.state/scratch');
    mkdirSync(scratch, { recursive: true });
    const bad = path.join(scratch, 'bad.json');
    writeFileSync(bad, '{ nope');
    const r = hook('after-write.mjs', { tool_input: { path: bad } });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/invalid JSON/);
    writeFileSync(bad, '{"ok": true}');
    expect(hook('after-write.mjs', { tool_input: { path: bad } }).status).toBe(0); // and the failure is cleared
    rmSync(scratch, { recursive: true, force: true });
  });

  it('a failure for a file that is later deleted is dropped', () => {
    const scratch = path.join(ROOT, '.kiro/hooks/.state/scratch2');
    mkdirSync(scratch, { recursive: true });
    const bad = path.join(scratch, 'gone.json');
    writeFileSync(bad, '{ nope');
    expect(hook('after-write.mjs', { tool_input: { path: bad } }).status).toBe(1);
    expect(hook('prompt-context.mjs', {}).stdout).toContain('gone.json');
    rmSync(scratch, { recursive: true, force: true });
    expect(hook('prompt-context.mjs', {}).stdout).not.toContain('gone.json');
  });

  it('prompt-context is silent when nothing is failing', () => {
    const r = hook('prompt-context.mjs', { hook_event_name: 'userPromptSubmit', prompt: 'hi' });
    expect(r.status).toBe(0);
  });
});
