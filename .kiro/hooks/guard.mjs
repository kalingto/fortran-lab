// preToolUse (write, shell): block actions that break hackathon rules or destroy work.
// Exit 2 blocks the tool call; stderr goes back to Kiro, which should then ask the user.
import { readEvent, relPath, readText } from './io.mjs';
import { guardWrite, guardShell } from './lib.mjs';

const event = await readEvent();
const input = event.tool_input ?? {};
let reason = null;

if (typeof input.command === 'string' && !('path' in input) && !('content' in input)) {
  reason = guardShell(input.command);
} else if (input.path || input.file_path || input.content || input.newStr || input.replacement) {
  const target = input.path ?? input.file_path;
  const rel = relPath(target);
  reason = guardWrite({ ...input, newStr: input.newStr ?? input.replacement, path: rel ?? target ?? '' }, rel ? readText(rel) : '');
}

if (reason) {
  process.stderr.write(`Blocked by the fortran-lab guard hook: ${reason} Ask the user for explicit permission (or a safer alternative) before trying again.\n`);
  process.exit(2);
}
process.exit(0);
