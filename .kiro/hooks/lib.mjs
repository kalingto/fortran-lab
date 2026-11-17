// Shared, side-effect-free rules for the fortran-lab hooks (tested in test/hooks.test.js).

/** Paths that must stay in git for the Kiroween submission. */
export const REQUIRED_KIRO_PATHS = [
  '.kiro',
  '.kiro/specs/fortran-lab/requirements.md',
  '.kiro/specs/fortran-lab/design.md',
  '.kiro/specs/fortran-lab/tasks.md',
  '.kiro/steering/project.md',
  '.kiro/agents/fortran-lab.json',
  '.kiro/hooks/lib.mjs',
];

export const SECRET_PATTERNS = [
  { name: 'AWS access key ID', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'AWS secret access key', re: /aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+=]{40}/i },
  { name: 'private key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/ },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{30,}\b/ },
  { name: 'OpenAI/Anthropic-style API key', re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}\b/ },
];

/** @returns {string[]} names of secrets found in `text` */
export function findSecrets(text) {
  return SECRET_PATTERNS.filter((p) => p.re.test(String(text ?? ''))).map((p) => p.name);
}

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i += 1; if (glob[i + 1] === '/') i += 1; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function parseGitignore(text) {
  const rules = [];
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.replace(/\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    const dirOnly = line.endsWith('/');
    line = line.replace(/\/+$/, '');
    const anchored = line.includes('/');
    rules.push({ negate, dirOnly, anchored, re: globToRegExp(line.replace(/^\//, '')) });
  }
  return rules;
}

/** Last matching rule wins for one path (not looking at parents). */
function matchesOwnRules(rules, p, isDir) {
  const name = p.slice(p.lastIndexOf('/') + 1);
  let ignored = false;
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue;
    if (r.anchored ? r.re.test(p) : r.re.test(name)) ignored = !r.negate;
  }
  return ignored;
}

/**
 * Does a .gitignore text ignore `path`? Follows git: comments, negation (last match wins),
 * anchored patterns (containing '/'), directory-only patterns, and the rule that once a
 * directory is excluded git never looks inside it, so a later "!" cannot re-include its files.
 * Every path in REQUIRED_KIRO_PATHS except the last component is a directory.
 */
export function gitignoreIgnores(text, path) {
  const rules = parseGitignore(text);
  const parts = path.split('/');
  for (let i = 0; i < parts.length; i += 1) {
    const prefix = parts.slice(0, i + 1).join('/');
    const isDir = i < parts.length - 1 || path === '.kiro';
    if (matchesOwnRules(rules, prefix, isDir)) return true; // an excluded directory hides everything below
  }
  return false;
}

/**
 * Decide whether a write is allowed. `current` is the file's current text (for edits).
 * @returns {string|null} reason to block, or null to allow
 */
export function guardWrite({ path = '', command, content, oldStr, newStr, insertLine, replaceAll }, current = '') {
  const added = [content, newStr].filter((x) => typeof x === 'string').join('\n');
  const secrets = findSecrets(added);
  if (secrets.length) {
    return `the new text contains what looks like a ${secrets.join(', ')}. Secrets belong in environment variables or a secrets manager, never in project files.`;
  }
  if (/(^|\/)\.gitignore$/.test(path)) {
    let next = current;
    if (command === 'create') next = content ?? '';
    else if (command === 'strReplace' && typeof oldStr === 'string') next = replaceAll ? current.split(oldStr).join(newStr ?? '') : current.replace(oldStr, newStr ?? '');
    else if (command === 'insert') {
      const lines = current.split('\n');
      lines.splice(insertLine ?? lines.length, 0, content ?? '');
      next = lines.join('\n');
    }
    const lost = REQUIRED_KIRO_PATHS.filter((p) => gitignoreIgnores(next, p));
    if (lost.length) {
      return `this .gitignore change would ignore ${lost[0]}. Kiroween rules require the .kiro directory (specs, steering, hooks) to be committed, or the submission can be disqualified.`;
    }
  }
  return null;
}

const SHELL_RULES = [
  { re: /\bgit\s+push\b[^|;&]*\s(?:--force(?:-with-lease)?|-f)\b/, why: 'force-pushing rewrites shared history' },
  { re: /\bgit\s+reset\s+[^|;&]*--hard\b/, why: 'git reset --hard throws away uncommitted work' },
  { re: /\bgit\s+clean\s+-[a-zA-Z]*f/, why: 'git clean -f deletes untracked files permanently' },
  { re: /\bgit\s+(?:commit|push)\b[^|;&]*\s--no-verify\b/, why: '--no-verify skips the pre-commit checks' },
  { re: /\bgit\s+commit\b[^|;&]*\s-[a-zA-Z]*n[a-zA-Z]*\b/, why: 'git commit -n skips the pre-commit checks' },
  { re: /\bgit\s+config\s+[^|;&]*--global\b/, why: 'it changes your global git configuration outside this project' },
  { re: /\brm\s+(?:-[a-zA-Z]*\s+)*-[a-zA-Z]*r[a-zA-Z]*\s+(?:-[a-zA-Z]+\s+)*(?:\/|~|\$HOME|\.{1,2})\/?(?:\s|$|;|&)/, why: 'it recursively deletes /, your home directory or the whole project' },
  { re: /\bdocker\s+(?:system|image|container|volume|builder)\s+prune\b/, why: 'docker prune deletes images and volumes that other projects may need' },
];

/** @returns {string|null} reason to block a shell command, or null */
export function guardShell(command) {
  // Ignore quoted text such as commit messages: git commit -m "skip -n" is fine
  const cmd = String(command ?? '').replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");
  const hit = SHELL_RULES.find((r) => r.re.test(cmd));
  return hit ? hit.why : null;
}

/**
 * Which quick checks to run after a file is written.
 * @param {string} rel path relative to the project root, with '/' separators
 */
export function checksFor(rel) {
  if (/^(?:presets|server\/test\/fixtures\/convert)\/[^/]+\.(?:f90|f|for)$/i.test(rel)) return [{ kind: 'fortran', file: rel }];
  if (rel === 'presets/presets.json') return [{ kind: 'json', file: rel }, { kind: 'vitest', file: 'server/test/api.test.js', related: false }];
  if (/^(?:shared|server|client|test)\/.+\.test\.m?js$/.test(rel)) return [{ kind: 'vitest', file: rel, related: false }];
  if (/^(?:shared|server|client)\/.+\.(?:m?js|jsx)$/.test(rel) && !rel.includes('/fixtures/')) return [{ kind: 'vitest', file: rel, related: true }];
  if (/^\.kiro\/hooks\/.+\.mjs$/.test(rel)) return [{ kind: 'vitest', file: 'test/hooks.test.js', related: false }];
  if (rel === '.gitignore') return [{ kind: 'kiro-tracked' }];
  if (/\.json$/.test(rel)) return [{ kind: 'json', file: rel }];
  return [];
}

/** Remove ANSI colour codes and keep the useful tail of tool output. */
export function tail(text, lines = 15) {
  // eslint-disable-next-line no-control-regex
  const clean = String(text ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim());
  return clean.slice(-lines).join('\n');
}
