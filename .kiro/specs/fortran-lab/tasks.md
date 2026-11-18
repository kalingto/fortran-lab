# Implementation Plan: Vintage Supercomputer Lab

Deadline: Dec 4, 2026, 2:00 PM PT. Aim to finish features by Nov 28 and use the last days for polish, video, and write-up.

- [x] 1. Project setup
  - [x] 1.1 Init git repo, MIT `LICENSE`, `.gitignore` (must NOT ignore `.kiro/`), npm workspaces for `server` and `client`. _R9.1, R9.2_
  - [x] 1.2 Add steering files in `.kiro/steering/` (stack, security rules, theme). _R9_
  - [x] 1.3 Add Vitest and fast-check; add `npm test`.

- [x] 2. Trace parsing (shared module)
  - [x] 2.1 Implement `parseTrace` and `formatTrace` with Fortran `D`/`E` number handling. _R3.1-R3.5_
  - [x] 2.2 Property test: round-trip. _R3.6_
  - [x] 2.3 Property test: parser never throws; column counts are consistent. _R3.4_
  - [x] 2.4 Unit tests for header, comments, NaN/Infinity, bad lines.

- [x] 3. Sandbox image and Runner
  - [x] 3.1 Write `sandbox/Dockerfile` (gfortran, non-root) and entrypoint script. _R2.1_
  - [x] 3.2 Implement `runner.js` with `spawn`, limits, timeout kill, output cap, temp-dir cleanup. _R2.2-R2.8_
  - [x] 3.3 Integration tests: success, compile error, infinite loop, output flood, no network, leftover containers. _R2, R8_
  - [x] 3.4 Add a concurrency cap and `DOCKER_UNAVAILABLE` handling. _R8.2_

- [x] 4. Presets
  - [x] 4.1 Write `oscillator.f90`, `projectile.f90`, `threebody.f90` with `# t x v`-style headers. _R6_
  - [x] 4.2 Verify each compiles and produces sane output (energy check for the three-body case).
  - [x] 4.3 Add a genuine FORTRAN 77 fixed-form oscillator (`oscillator77.f`) as the default preset; output identical to the F90 version. _R1.4, R6_

- [x] 5. API server
  - [x] 5.1 Express app with `/api/health`, `/api/presets`, `/api/run`. _R2, R8.3_
  - [x] 5.2 Input validation, size limit, `form` allow-list, per-IP rate limit.
  - [x] 5.3 Supertest API tests.

- [ ] 6. Frontend: editor and plots
  - [x] 6.1 Vite + React shell, Monaco editor, Fortran grammar, preset picker. _R1_
  - [x] 6.2 Run flow with status and error display. _R8.1_
  - [x] 6.3 `Plot2D` (time series and x–y path) with animation controls, pan, zoom. _R4.1-R4.4_
  - [x] 6.4 Min/max decimation for large traces; measure 100k rows. _R4.5_ (`npm run check:browser`: worst frame 33 ms, draw 2.5-3 ms)
  - [ ] 6.5 `Plot3D` with Three.js and orbit controls. _R4.1_ (deferred: no preset outputs x, y, z yet; pair with S2 Lorenz attractor)
  - [x] 6.6 Empty-state handling. _R4.6_
  - [x] 6.7 Warn when the source layout does not match the FORM setting, with a one-click switch (never rewrites code). _R1.4_

- [x] 7. Converter: rules provider
  - [x] 7.1 Tokenizer and parser for the supported subset (fixed and free form). _R5.3_
  - [x] 7.2 Python code generator with 1-based index helper and NumPy mapping.
  - [x] 7.3 `ConvertError` with line and construct for unsupported code. _R5.4_
  - [x] 7.4 Property test: output parses as Python or an error is thrown. _R5.4_
  - [x] 7.5 Preset equivalence test: Fortran vs Python outputs within 1e-6. _R5.7_ (all four presets are byte-identical on x86-64)
  - [x] 7.6 Differential property test: random programs from the supported subset give the same printout and exit code in gfortran and Python; fixture programs for integer maths, arrays, procedures, F77, strings, control flow and FORMAT. _R5.3_
  - [x] 7.7 `npm run convert -- <file>` command-line converter.

- [x] 8. Converter: providers and endpoint
  - [x] 8.1 Provider interface, `preset` fast path, `POST /api/convert`. _R5.2_
  - [x] 8.2 Rate limit for AI providers. _R5.9_
  - [x] 8.3 Optional `ollama` provider with output validation. (live-tested with llama3.2:3b: `OLLAMA_LIVE=1`)
  - [x] 8.4 Optional `bedrock` provider using `@aws-sdk/client-bedrock-runtime` (Converse API); key and region from environment. _R5.8_ (tested with a fake client; not called live)
  - [x] 8.5 AI output checker (`validatePython.js`): parses in the Python container, imports only numpy/math/sys, refuses eval/exec/open, dunder tricks, file/network APIs; `auto` provider = rules first, AI only for unsupported constructs; LRU cache; presets converted at startup.

- [x] 9. Browser Python and comparison
  - [x] 9.1 Pyodide Web Worker with lazy load and NumPy. _R5.5_
  - [x] 9.2 Compare view with max abs/relative difference per column. _R5.6_
  - [x] 9.3 Resurrect button: convert on the server, load Pyodide in parallel, reuse or rerun Fortran, run Python in a Web Worker (30 s limit, 5 MB output cap), Fortran/Python/Compare plot views with dashed overlay, verdict (byte-identical / within 1e-6 / differs), read-only Python tab with folded helpers, copy and download, stale-conversion warning.
  - [x] 9.4 Browser runtime guard: converted code may import only numpy/math/sys/time, gets a reduced `sys`, and has no open/eval/exec/compile. Checker also refuses `sys.modules`-style escapes.
  - [x] 9.5 Browser check: all four presets' Python is byte-identical in Pyodide; first Resurrect about 6 s (Python + NumPy download), later ones under 1 s.

- [x] 10. Theme and polish (Costume Contest touches)
  - [x] 10.1 Phosphor green CRT style, scanlines, line-printer panel, punch-card loader. _R7.1_
  - [x] 10.2 Reduced-motion setting and contrast check. _R7.2, R7.3_
  - [x] 10.3 Skippable "resurrection" animation. _R7.4_ (tombstone cracks, ghost rises, "IT'S ALIVE!"; SKIP, click or Esc; never with reduced motion)
  - [x] 10.4 Punched-card reader while Fortran runs: real IBM 029 codes for the first statement, punched column by column, then fed into the reader (about 1.5 s; click to skip).
  - [x] 10.5 Tektronix 4014 storage-tube plot style: monochrome, 4014 line patterns instead of colours, PLOT-10 tick marks, page-erase flash.
  - [x] 10.6 Settings (Motion: system/full/reduced, CRT on/off, plot style) saved in localStorage; contrast test reads styles.css and checks WCAG AA for every text colour pair; control borders raised to 4.9:1.
  - [x] 10.8 CARD DECK view: the program as 80-column IBM 029 cards, one per line, with FORTRAN statement-card field markings, sequence numbers in columns 73-80, colour-coded comment and continuation cards, labels, over-long lines flagged, lazy drawing, click a card to jump to its line. _R7.1_
  - [x] 10.7 Resurrect button: inline SVG icon (tombstone with a rising arrow) and the label "RESURRECT AS PYTHON", replacing the coffin character that rendered as an urn in some fonts.

- [x] 11. Kiro workflow evidence
  - [x] 11.1 Add hooks (`.kiro/agents/fortran-lab.json`, scripts in `.kiro/hooks/`, tests in `test/hooks.test.js`):
    - agentSpawn: project status, next open tasks, failing checks into Kiro's context
    - preToolUse (write, shell): block ignoring `.kiro/`, credentials in files, force push, `reset --hard`, `clean -f`, `--no-verify`, `rm -rf` of `/`/`~`/project, `docker prune`, `git config --global`
    - postToolUse (write): gfortran strict compile + converter check for Fortran files, related unit tests for JS, `.kiro/` tracked check for `.gitignore`, JSON syntax
    - userPromptSubmit: feed still-failing checks back to Kiro
    - stop: unit suite when code changed during the turn
    - git pre-commit (`.githooks/`, `core.hooksPath`): secret scan, `.kiro/` tracked, changed presets compile, unit tests
  - [x] 11.2 Optional MCP server (e.g. docs or GitHub) and note how it helped. (decided against: built-in web, shell and browser tooling covered the need; recorded in KIRO_USAGE.md)
  - [x] 11.3 Write `KIRO_USAGE.md` covering specs, steering, hooks, MCP, PBT, and vibe-coding comparison. _R9.4_

- [ ] 12. Packaging and deployment
  - [x] 12.1 `docker-compose.yml` for one-command start. _R9.5_ (multi-stage Dockerfile, sandbox images built by compose, Docker socket trade-off documented, `npm run check:prod` smoke test incl. CSP)
  - [x] 12.2 README, `ARCHITECTURE.md`, security notes. _R9.3_
  - [ ] 12.3 Deploy to a dedicated small host (public URL) and smoke-test.

- [ ] 13. Submission
  - [ ] 13.1 Record a demo video under 3 minutes and upload it to YouTube (public).
  - [ ] 13.2 Post a blog (bonus) and a social post with `#KiroweenHackathon26` (bonus).
  - [ ] 13.3 Submit on Devpost with category **Resurrection**, GitHub URL, app URL, and write-up. _R9_

- [x] 14. Fortran Lab MCP server (plan in docs/HANDOFF.md)
  - [x] 14.1 `mcp/server.js` with the official MCP SDK over stdio; tools `run_fortran`, `convert_fortran`, `resurrect_and_compare`, `list_presets`, `get_preset` (read-only, same limits as the API, compact results). _R10_
  - [x] 14.2 Unit tests through the SDK's in-memory transport; Docker integration test (three-body byte-identical).
  - [x] 14.3 Register under `mcpServers` in `.kiro/agents/fortran-lab.json`; checked end to end with `kiro-cli chat --agent fortran-lab --no-interactive` (Kiro called get_preset and resurrect_and_compare: identical, 401 rows).
  - [x] 14.4 Requirements R10, design, README and KIRO_USAGE.md updates.

## Stretch goals
- [ ] S1. Rust/WebAssembly conversion target with a server-side `wasm-pack` build step.
- [ ] S2. More presets (pendulum, Lorenz attractor).
- [ ] S3. Shareable permalinks for programs.
