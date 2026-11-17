# Architecture

The full design, with API error codes, the threat table and the correctness properties, is in [.kiro/specs/fortran-lab/design.md](.kiro/specs/fortran-lab/design.md). This page is the overview.

```
Browser                                              Server (Node 24, Express 5)
┌──────────────────────────────────────┐   JSON    ┌──────────────────────────────────────┐
│ React page                           │ ───────▶  │ POST /api/run      → runner.js        │──▶ docker run (per run)
│  Monaco editor (Fortran, Python)     │           │ POST /api/convert  → converter service│    fortran-lab-sandbox
│  Plot2D canvas, card deck, printout  │ ◀───────  │ GET  /api/presets, /api/health        │    gfortran, no network
│  Pyodide Web Worker (Python 3.14)    │           │ static page + Content-Security-Policy │
└──────────────────────────────────────┘           └──────────────────────────────────────┘
          ▲  NumPy wheel (SHA-256 checked)                    │ AI fallback (optional)
          └── cdn.jsdelivr.net/pyodide                         ├──▶ Ollama (local)
                                                               ├──▶ Amazon Bedrock (Converse)
                                                               └──▶ docker run fortran-lab-python (checks AI code)
```

## Request flows

**Run.**
1. The page sends `{ source, form }` to `/api/run`.
2. `runner.js` starts `docker run -i … fortran-lab-sandbox <form>` with an argument array, never a shell string, and writes the source to stdin.
3. Inside the container, `flab-run.sh` compiles with gfortran and prints a marker on stderr when compilation succeeds. That marker separates compile errors from runtime errors.
4. Stdout is capped at 5 MB, the run is killed at 10 s, and the server parses the output with the shared `parseTrace`.
5. The response carries the parsed trace and the raw printout.

**Resurrect.**
1. The page asks `/api/convert` for Python and, at the same time, starts loading Pyodide in a Web Worker.
2. The server's `auto` policy tries the deterministic converter first. It falls back to an AI provider only for `UNSUPPORTED_CONSTRUCT`, and AI output must pass the Python checker.
3. The worker runs the Python with a restricted import hook, a reduced `sys` and no `open`/`eval`/`exec`. The page stops the worker after 30 s or 5 MB of output.
4. `compare.js` matches the Python trace against the Fortran trace and reports the largest absolute and relative difference per column, plus whether the printouts are byte-identical.

## The converter (server/src/converters/fortran)

| Stage | File | Job |
|---|---|---|
| 1 | `source.js` | Physical lines to statements: fixed and free form, comments, continuation, labels, `;` |
| 2 | `lexer.js` | Tokens: case-insensitive names, `D`/`E` exponents, `_kind` suffixes, `.op.` operators |
| 3 | `parser.js` | Recursive descent to a syntax tree. Matches F77 `DO 10 … 10 CONTINUE`, including shared labels |
| 4 | `codegen.js` | Symbol tables, types, implicit typing, Python output |
| – | `runtime.js` | Python helpers for Fortran semantics, included only when used |

Design choices that make the output match Fortran:
- **Arrays:** NumPy arrays in column-major order, with `a(i)` becoming `a[i - lb]`. Whole-array assignment is in place (`a[...] = …`), so procedure arguments behave like pass-by-reference.
- **Scalar arguments:** subroutines return the scalar arguments they change, and the caller assigns them back. Internal procedures are nested functions, with `nonlocal` for host variables they assign.
- **DO variables:** `for … else` gives the DO variable Fortran's value after the loop.
- **Constants:** default-precision constants keep their exact single-precision value, so `0.1` becomes `0.10000000149011612`, as in Fortran.

## Testing

| Layer | What | Where |
|---|---|---|
| Unit and property tests | Trace parser round trip, plot decimation and ticks, form detection, comparison, Hollerith codes, card deck, rate limiter, gitignore matcher, converter never crashing on random input | `*/test/*.test.js` (Vitest + fast-check) |
| Differential tests | Random Fortran programs (120 per test run, fixed seed) run through both gfortran and the converted Python must print the same thing. In a 1,200-program run across six seeds, 1,193 were byte-identical; the other 7 differed only in the last bit of a libm `sin`/`tanh`/`atan` result. | `server/test/convert.integration.test.js` |
| Integration tests | Sandbox limits (timeout, output flood, no network, read-only, non-root), presets' physics (energy conservation, analytic solutions), API end to end, AI-output checker attacks | `server/test/*.integration.test.js` |
| Browser checks | Headless Chrome over the DevTools protocol: compile-error squiggles, frame times with 100,000 rows, Resurrect in Pyodide, theme, card deck, Content-Security-Policy | `scripts/browser-check.mjs`, `scripts/prod-check.mjs` |

## Key decisions

- **Docker CLI through `spawn`, not a Docker SDK.** Fewer dependencies, and the argument array keeps user input out of any shell.
- **A rule-based converter first, AI second.** It's deterministic, free and offline, and every preset comes out byte-identical. AI covers what the rules do not, and it is labelled and checked.
- **Python in the browser.** It runs on the user's machine and needs no server CPU, and the comparison happens where the user can see it.
- **One parser for both outputs.** `shared/src/trace.js` parses both the Fortran and the Python output, so the comparison cannot be skewed by two parsers that disagree.
