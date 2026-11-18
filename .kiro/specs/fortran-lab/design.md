# Design: Vintage Supercomputer Lab

## Architecture

```
Browser (React + Vite)
 ├─ Editor (Monaco, Fortran)
 ├─ Plot (Canvas 2D / Three.js 3D)
 ├─ Pyodide worker (runs converted Python)
 └─ API client
        │ HTTPS JSON
Node.js server (Express)
 ├─ POST /api/run        → Runner → Docker (gfortran sandbox)
 ├─ POST /api/convert    → Converter provider (rules | preset | ollama | bedrock)
 ├─ GET  /api/presets
 └─ GET  /api/health
```

## Repository layout

```
fortran-lab/
├─ .kiro/{specs,steering,hooks}/
├─ LICENSE (MIT), README.md, ARCHITECTURE.md, KIRO_USAGE.md
├─ docker-compose.yml
├─ sandbox/Dockerfile            # debian-slim + gfortran, non-root user
├─ server/src/{index,runner,parseTrace,formatTrace,rateLimit}.js
├─ server/src/converters/{index,rules,preset,ollama,bedrock}.js
├─ server/test/
├─ presets/{oscillator,projectile,threebody}.{f90,py}
└─ client/src/{App,Editor,Plot2D,Plot3D,Compare,pyodideWorker}.jsx|js
```

## Components

### Runner (`server/src/runner.js`)
- Sends the source to the container on stdin (`docker run -i`). No bind mounts, so it also works when the server itself runs in a container with the Docker socket.
- Uses `child_process.spawn('docker', [...args])` with an argument array. No shell, no string interpolation.
- Container flags: `--rm -i --pull never --network none --read-only --tmpfs /work:rw,exec,size=16m,uid=1000,gid=1000 --memory 128m --memory-swap 128m --cpus 1 --pids-limit 64 --ulimit nofile=64:64 --ulimit core=0 --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 --label fortran-lab.sandbox=1`.
- Container entrypoint script: `sandbox/flab-run.sh` writes stdin to `/work/main.f90` (or `main.f`), compiles, prints the marker `__FLAB_RUN__` to stderr, then runs the program. A missing marker means compilation failed.
- Wall-clock timeout kills the container with `docker kill` by name. Stdout is read through a size-capped buffer.
- Fixed-form is chosen by file extension: `.f` for F77, `.f90` for free form. The client sends a `form` field (`fixed`|`free`), validated against an allow-list.

### Trace parsing (`parseTrace.js`, `formatTrace.js`)
- `parseTrace(text) → { columns, rows, warnings }`. Converts Fortran `D` exponents to `E`.
- `formatTrace(trace) → text`. Together they satisfy the round-trip property (R3.6).
- Rows are stored as `Float64Array` columns for fast plotting.

### Converters (`server/src/converters`)
- Interface: `convert({ source, form }) → { python, warnings } | throws ConvertError{ code, line, construct }`.
- `rules` (`server/src/converters/fortran/`): four stages.
  1. `source.js`: physical lines to logical statements (fixed/free form, comments, continuation, labels, `;`).
  2. `lexer.js`: tokens (case-insensitive names, `D`/`E` exponents, `_kind` suffixes, `.op.` operators).
  3. `parser.js`: recursive-descent parser to a syntax tree; matches F77 labelled `DO 10 ... 10 CONTINUE`, including shared labels.
  4. `codegen.js`: symbol tables, types (INTEGER, REAL(4/8), LOGICAL, CHARACTER), implicit typing rules, Python output.
  - `runtime.js`: Python helpers included only when used: `_idiv`/`_imod`/`_ipow` (Fortran integer semantics), `_nint` (round half away from zero), `_rpow` (NaN for negative base), `_wl` (gfortran list-directed layout), `_wf` (FORMAT engine: A, I, F, E, ES, EN, D, G, L, X, T, /, kP, SP/SS, repeat groups, reversion).
  - Arrays are NumPy arrays in Fortran (column) order; `a(i)` becomes `a[i - lb]` with the declared lower bound. Whole-array assignment is in place (`a[...] = ...`) so arguments are updated like Fortran's pass-by-reference.
  - Subroutines return the scalar arguments they change; callers assign them back. Internal procedures become nested functions with `nonlocal` for host variables they assign.
  - `DO` loops become `range(...)`; when the loop variable is read after the loop, `for ... else` sets it to Fortran's final value.
  - Default-REAL constants keep their exact single-precision value (0.1 becomes 0.10000000149011612) to match Fortran; REAL variables are computed in double precision (warning).
  - Unsupported (ConvertError with line and construct): GOTO, COMMON, EQUIVALENCE, modules, derived types, ALLOCATABLE, pointers, file I/O and READ, SELECT CASE, WHERE/FORALL, statement functions, F77 sequence association, COMPLEX, quad precision.
- `preset`: matches a SHA-256 of the normalized source to a stored `.py`. Used as a fast path and a safety net for the demo.
- `ollama`, `bedrock`: send a fixed system prompt plus the source. The reply is validated: it must parse as Python (`ast.parse` check in a sandbox) and must print rows in the Trace format.
- Provider is chosen with `CONVERTER_PROVIDER`. Default is `rules` with `preset` fallback.

### Rate limiting
- In-memory token bucket per client IP for `/api/convert` when the provider is `ollama` or `bedrock`. Per-IP limits also apply to `/api/run` (default 30 per minute) with a global concurrency cap of 4 containers.

### Frontend
- **Editor**: `@monaco-editor/react` with a custom Monarch Fortran grammar.
- **Plot2D**: Canvas with a typed-array draw loop. For large traces, decimate by min/max per pixel column. Animation uses `requestAnimationFrame` and a cursor index.
- **Plot3D**: Three.js line geometry with `OrbitControls`.
- **Pyodide** (314.0.8, Python 3.14, NumPy 2.4): its core files are bundled from npm (`vite-plugin-static-copy`, served at `/assets/pyodide/`); NumPy is fetched from the Pyodide CDN on first use and checked against the SHA-256 hashes in the bundled `pyodide-lock.json`. It loads lazily in a module Web Worker (`client/src/python/pyodideWorker.js`), started while the server converts. The page-side runner (`pythonRunner.js`) enforces a 30 s limit and a 5 MB output cap by terminating the worker. A Python harness restricts imports to numpy/math/sys/time, hands out a reduced `sys`, and removes open/eval/exec/compile from builtins. Output goes through the same `parseTrace` as Fortran output, and `compare.js` reports per-column max absolute and relative differences and whether the printouts are byte-identical.
- **Compare view**: overlays Fortran and Python Traces, shows max absolute and relative difference per column.
- **Theme**: CSS variables, phosphor glow with `text-shadow`, scanline overlay, `prefers-reduced-motion` support.

## API

`GET /api/health` → 200 `{ status: "ok", docker, image }` or 503 `{ status: "degraded", docker, image, message }`. Cached for 5 s.

`GET /api/presets` → `[{ id, title, description, form, plot }]`. `GET /api/presets/:id` adds `source`. The catalog is `presets/presets.json`; `plot` is `{ mode: "time", x, y: [...] }` or `{ mode: "xy", pairs: [[x, y], ...] }`.

`POST /api/run` body `{ source: string, form?: "free"|"fixed" }` (JSON only, body limit 256 KB, source limit 64 KB)
- 200 `{ status: "ok"|"runtime_error"|"output_truncated"|"killed", exitCode, trace, truncated, stderr, compilerMessages, elapsedMs }`
- 400 `BAD_REQUEST` (invalid JSON, missing source, bad form)
- 413 `SOURCE_TOO_LARGE`
- 415 `UNSUPPORTED_MEDIA_TYPE`
- 422 `COMPILE_ERROR` `{ messages: [{ line, column, severity, text }], compilerOutput }`
- 422 `TIMEOUT` `{ stage }`. Not 408, because some clients retry 408 automatically.
- 429 `RATE_LIMITED` with `Retry-After` (token bucket per client IP, default 30 per minute)
- 503 `BUSY` | `DOCKER_UNAVAILABLE` | `SANDBOX_IMAGE_MISSING`
- 500 `SANDBOX_ERROR` | `INTERNAL` (details logged server-side only)

Every error body is `{ code, message, ... }`. `X-Forwarded-For` is ignored unless `TRUST_PROXY` is set. Logs record status and timing, never source code.

`GET /api/convert/providers` → `{ default, providers: [{ name, kind: "rules"|"ai", label, available, reason? }] }`

`POST /api/convert` body `{ source, form?, provider?: "auto"|"rules"|"ollama"|"bedrock" }` (JSON only, source limit 64 KB)
- `auto` (default): rules converter first; an AI provider only for UNSUPPORTED_CONSTRUCT. Syntax errors are never sent to AI.
- 200 `{ python, provider, warnings, cached }`. AI results always carry a warning to compare against Fortran.
- 400 `BAD_REQUEST` | `UNKNOWN_PROVIDER`; 413 `SOURCE_TOO_LARGE`; 415 `UNSUPPORTED_MEDIA_TYPE`
- 422 `UNSUPPORTED_CONSTRUCT` | `SYNTAX_ERROR` `{ line, construct }`
- 429 `RATE_LIMITED` with `Retry-After`: 60 conversions per minute per client, plus 10 AI conversions per hour (`AI_CONVERSIONS_PER_HOUR`)
- 502 `INVALID_OUTPUT` (AI code failed the checker) | `PROVIDER_ERROR`; 503 `PROVIDER_UNAVAILABLE` | `VALIDATOR_UNAVAILABLE`
- AI output is never returned unchecked. The checker (`validatePython.js`) parses it with `ast` in the no-network Python container and refuses imports other than numpy/math/sys (blocking Pyodide's `js` and `pyodide.http`), eval/exec/open/`__import__`, dunder attributes other than `__name__`/`__doc__`, and file/process APIs. It never runs the code.
- Results are cached (LRU, 200 entries, keyed by provider, form and SHA-256 of the source), and the presets are converted at startup.

## Security

| Threat | Mitigation |
|---|---|
| Malicious Fortran (`CALL SYSTEM`, file writes, fork bombs) | No network, read-only root, tmpfs only, pids/memory/CPU limits, dropped capabilities, non-root user, timeout |
| Command injection | `spawn` with an argument array; source delivered as a file; `form` allow-listed |
| Output flooding | Stdout cap and truncation flag |
| Resource exhaustion | Source size cap, concurrency cap, per-IP rate limit |
| AI key leakage | Keys read server-side from environment only; never sent to the client |
| Untrusted converted Python | Runs only in the browser inside Pyodide in a Worker |

Note: Docker is a strong but not perfect boundary. For a public deployment run the Runner on a dedicated host with no sensitive data.

## Correctness properties (property-based tests, `fast-check`)

1. **Trace round-trip**: for any generated Trace, `parseTrace(formatTrace(t))` equals `t`.
2. **Parser robustness**: for arbitrary strings, `parseTrace` never throws and never returns rows with a wrong column count.
3. **Fortran number parsing**: for any finite double, formatting in Fortran `D`/`E` style then parsing returns the same value within one ULP.
4. **Preset equivalence**: for each Preset, converted Python output equals Fortran output within 1e-6 relative tolerance. For parameter perturbations (generated within safe ranges), the equivalence still holds.
5. **Converter safety**: for arbitrary input, the `rules` converter either returns Python that passes `ast.parse` or throws `ConvertError`. It never returns partial code silently.
6. **Sandbox limits**: any program that loops forever or prints without end terminates within the timeout and the output cap, and no container remains afterward (integration test).

## Testing strategy
- **Unit**: Vitest for parsing, formatting, converters, and rate limiting.
- **Property**: `fast-check` for the properties above.
- **Integration**: Supertest against the API with Docker available (skipped with a clear message otherwise). Includes compile error, timeout, output flood, and network-denied cases.
- **Frontend**: component tests for the plot controls. A manual end-to-end script covers the demo flow.

## Tooling constraints
- Node 24 LTS (`.nvmrc` = 24, `engines.node >= 22`). Use current Vite, Vitest, Express and fast-check. ESM modules throughout.
- The Docker image for the server uses `node:24`.

## MCP server (R10)
`mcp/` workspace, official MCP TypeScript SDK v2 (`@modelcontextprotocol/server` 2.4, Zod 4 schemas), stdio transport (`serveStdio`). `mcp/run.sh` selects Node from `.nvmrc`; the `fortran-lab` agent starts it via `mcpServers` and allows `@fortran-lab`.
- `createLabServer({ runner, runPython, presets })` in `mcp/src/tools.js` takes its dependencies, so tests pass fakes. Every tool has an input and output schema, `readOnlyHint: true`, and an AI-oriented description.
- `run_fortran`: the API runner (same sandbox flags and limits; `maxConcurrent: 2`). `convert_fortran`: the rules converter; the helper block is replaced by a note naming the helpers unless `include_helpers` is true. `resurrect_and_compare`: Fortran run and conversion in parallel, Python in the `fortran-lab-python` container (`mcp/src/pythonSandbox.js`: no network, read-only, 256 MB, 30 s, 5 MB), then `compareTraces`.
- Errors the model should react to (compile errors, timeouts, unsupported constructs) are ordinary results with a `status` or `verdict`; schema violations come back as `isError` results from the SDK; `maxToolInputElements: 100`.

## Kiro hooks
Defined in the workspace agent `.kiro/agents/fortran-lab.json` (start with `kiro-cli chat --agent fortran-lab` or `/agent swap fortran-lab`). Scripts in `.kiro/hooks/` run through `node.sh`, which selects Node from `.nvmrc`. Rules live in `lib.mjs` and are unit- and property-tested (the gitignore matcher is checked against `git check-ignore`).
- A `postToolUse` failure is shown to the user, saved in `.kiro/hooks/.state/state.json` (git-ignored), and passed to Kiro by the `userPromptSubmit` hook on the next prompt, because `postToolUse` output does not reach the model.
- `preToolUse` exit code 2 blocks the tool call and returns the reason to Kiro, which must then ask the user.
- The git pre-commit hook covers commits made outside Kiro.

## Key decisions
- **Docker CLI via `spawn`** instead of a Docker SDK: fewer dependencies and a smaller attack surface.
- **Rule-based converter first**: works offline and for free, and is deterministic for demos. AI providers are optional.
- **Python/NumPy through Pyodide** first: no build step on the server. Rust/WASM is a stretch goal.
- **Shared parser module**: one implementation of `parseTrace` guarantees the same behavior for Fortran output and Python output.
