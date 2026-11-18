#!/usr/bin/env node
// Fortran Lab MCP server over stdio. Kiro (or any MCP host) starts it as a child process.
// stdout carries the protocol, so everything else goes to stderr.
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createRunner } from '../../server/src/runner.js';
import { loadPresets } from '../../server/src/presets.js';
import { createLabServer } from './tools.js';
import { createPythonSandbox } from './pythonSandbox.js';

const runner = createRunner({ maxConcurrent: 2, maxQueue: 4 });
const runPython = createPythonSandbox();
const presets = await loadPresets();

void serveStdio(() => createLabServer({ runner, runPython, presets }));
console.error(`fortran-lab MCP server on stdio: ${presets.length} presets; tools run_fortran, convert_fortran, resurrect_and_compare, list_presets, get_preset`);
