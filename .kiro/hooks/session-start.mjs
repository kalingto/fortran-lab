// agentSpawn: project status for Kiro's context at the start of a session.
import { run, git, dockerImage, loadState, readText } from './io.mjs';

const lines = ['## fortran-lab session context (from .kiro/hooks/session-start.mjs)'];

const branch = git('branch', '--show-current') || '(detached)';
lines.push(`- Git: branch ${branch}; last commits:`);
for (const c of git('log', '--oneline', '-5').split('\n').filter(Boolean)) lines.push(`    ${c}`);
const dirty = git('status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean);
lines.push(`- Uncommitted changes: ${dirty.length ? `${dirty.length} file(s): ${dirty.slice(0, 8).map((l) => l.slice(3)).join(', ')}${dirty.length > 8 ? ', ...' : ''}` : 'none'}`);

const want = readText('.nvmrc').trim();
const node = run('node', ['-v']).stdout.trim();
lines.push(`- Node: ${node} (project wants ${want || '?'}${node.startsWith(`v${want}`) ? ', OK' : '; run "nvm use"'})`);

const engine = run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 8000 });
if (!engine.ok) lines.push('- Docker: engine is not running; the sandbox and integration tests need it');
else {
  const imgs = ['fortran-lab-sandbox:latest', 'fortran-lab-python:latest'].map((i) => `${i} ${dockerImage(i) ? 'present' : 'MISSING (npm run build:sandbox)'}`);
  lines.push(`- Docker ${engine.stdout.trim()}: ${imgs.join('; ')}`);
}

const open = readText('.kiro/specs/fortran-lab/tasks.md').split('\n').filter((l) => /^\s*- \[ \] /.test(l)).map((l) => l.trim().replace(/^- \[ \] /, ''));
lines.push(`- Next open spec tasks (${open.length} open in .kiro/specs/fortran-lab/tasks.md):`);
for (const t of open.slice(0, 6)) lines.push(`    ${t.slice(0, 140)}`);

const { failures = {} } = loadState();
const f = Object.keys(failures);
lines.push(`- Failing hook checks: ${f.length ? f.map((k) => k.replace(/^file:/, '')).join(', ') : 'none'}`);
lines.push('- Workflow: follow the spec, tick tasks in tasks.md when done, commit locally after each task (never push without asking).');
process.stdout.write(`${lines.join('\n')}\n`);
