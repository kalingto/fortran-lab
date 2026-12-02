# Vintage Supercomputer Lab

**Kiroween 2026 · Resurrection category.** Edit classic FORTRAN 77 and Fortran 90 physics programs in the browser. A gfortran sandbox runs them and the lab plots the results live. Then one button resurrects the program as Python/NumPy, runs it in your browser with WebAssembly, and proves it prints the same numbers.

![Three-body orbit resurrected: Python output is byte-identical(tested CPU x86_-64 only) to Fortran](docs/screenshots/resurrect.png)

## What it does

| | |
|---|---|
| **Edit** | Monaco editor with Fortran syntax colouring for fixed form (F77 punched-card layout) and free form (F90+). If the code's layout does not match the FORM setting, a hint names the line and offers a one-click switch. |
| **Run** | `POST /api/run` compiles and runs the program with `gfortran -O2` in a throw-away container: no network, read-only file system, 128 MB memory, 1 CPU, 64 processes, 10 s timeout, 5 MB output cap. |
| **Plot** | The printed numbers (`# t x v` header, then rows) become an animated canvas plot: time series or x–y paths, pan, zoom, 1:1 aspect, 60 fps with 100,000 rows. |
| **Resurrect** | A rule-based converter turns the Fortran into readable Python/NumPy, Pyodide runs it in a Web Worker, and the lab compares the two printouts column by column. All four presets are **byte-identical**. |
| **AI fallback** | For constructs the converter does not support (for example `GOTO`), an optional AI provider can convert instead: Ollama (local, free) or Amazon Bedrock (paid). AI code is checked before it reaches the browser and is labelled as AI-generated. |
| **1970s lab** | CRT scanlines, a punched-card reader (real IBM 029 codes) while Fortran compiles, a CARD DECK view of the whole program, green-bar line-printer output, a Tektronix 4014 storage-tube plot style, and an "IT'S ALIVE!" sequence. Reduced-motion and contrast settings meet WCAG AA. |

| Punched card while compiling | The program as a card deck | Tektronix 4014 style |
|---|---|---|
| ![Punched card](docs/screenshots/card.png) | ![Card deck](docs/screenshots/card-deck.png) | ![Tektronix 4014](docs/screenshots/tek.png) |

## Quick start (Docker)

Needs Docker with Compose v2. On macOS, use Docker Desktop.

```sh
git clone <this repo> fortran-lab && cd fortran-lab
docker compose up --build
```

Open <http://localhost:8080>. Choose a program, press **▶ RUN**, then **RESURRECT AS PYTHON**.

The first Resurrect downloads Python and NumPy into your browser, about 6 s on a typical connection. After that it takes under a second.

## Development setup

Needs Node 24 (`.nvmrc`) and Docker.

```sh
nvm use                 # Node 24
npm install
npm run build:sandbox   # gfortran and Python sandbox images
npm run dev             # API on :3001, page on http://127.0.0.1:5173
```

| Command | What it does |
|---|---|
| `npm test` | All unit and integration tests (integration tests need Docker and the sandbox images) |
| `npm run test:unit` | Fast tests, no Docker |
| `npm run check:browser` | Drives headless Chrome against `npm run dev`: compile errors, 100k-row frame times, Resurrect, card deck, theme |
| `npm run check:prod` | Smoke test of the Docker build, including the Content-Security-Policy |
| `npm run convert -- presets/threebody.f90` | Convert a Fortran file to Python on the command line |
| `npm run sandbox:run -- presets/oscillator.f90` | Run a Fortran file in the sandbox by hand |

## Use the lab from Kiro (MCP)

`mcp/` is an MCP server that gives an AI assistant the lab's sandbox and converter as tools:

| Tool | What it does |
|---|---|
| `run_fortran` | Compile and run in the gfortran sandbox; returns status, columns, row count, first and last rows, compiler messages |
| `convert_fortran` | The rule-based converter; returns the Python, warnings, or the unsupported construct and its line |
| `resurrect_and_compare` | Run the Fortran, convert it, run the Python in the no-network Python sandbox, and compare the printouts |
| `list_presets`, `get_preset` | The example programs |

All tools are read-only. The `fortran-lab` Kiro agent starts the server automatically and auto-approves its tools:

```sh
kiro-cli chat --agent fortran-lab
> Run the oscillator preset with c = 4. Does it overshoot zero?
```

Other MCP hosts can start it with `sh mcp/run.sh` (stdio).

## Configuration

Copy `.env.example` to `.env`; both `npm run dev` and `docker compose` read it.

| Variable | Default | Meaning |
|---|---|---|
| `CONVERTER_PROVIDER` | `auto` | `auto`: built-in converter, AI only for unsupported constructs. `rules`: never use AI. `ollama` or `bedrock`: always use that provider. |
| `OLLAMA_MODEL` | (off) | Turns on the Ollama provider, for example `llama3.2:3b` (`ollama pull <model>` first). |
| `BEDROCK_MODEL_ID`, `AWS_REGION` | (off) | Turns on Amazon Bedrock (Converse API). Credentials come from your AWS profile or environment, never from files in this repo. It costs money per call. |
| `AI_CONVERSIONS_PER_HOUR` | `10` | AI conversions allowed per client per hour |
| `RUNS_PER_MINUTE` | `30` | Fortran runs allowed per client per minute |
| `LAB_PORT` | `8080` | Port for `docker compose` (bound to 127.0.0.1) |

## Security

Running untrusted Fortran is the core risk. Each run gets a new container started with `--network none --read-only --cap-drop ALL --security-opt no-new-privileges`, a non-root user, and memory, CPU, process and time limits. The source arrives on stdin and is never interpolated into a shell command. The [design](.kiro/specs/fortran-lab/design.md#security) has the full threat table.

- **Docker socket.** With `docker compose`, the lab container uses the host's Docker socket to start sandboxes. Anyone who controls the lab process controls the host, so run the lab only on a machine dedicated to it. By default it listens on 127.0.0.1 only. Docker Desktop's socket is root-only, so the lab container runs as root there. On Linux, set `LAB_USER=1000:<docker group id>`.
- **Converted Python** runs only in your browser, in a Web Worker, with imports limited to numpy, math, sys and time, and without `open`, `eval` or `exec`.
- **AI output** is never sent to the browser unchecked. It must parse, import only numpy, math or sys, and avoid eval, exec, open, dunder tricks, `sys.modules`, and file or process APIs.
- **The page** is served with a strict Content-Security-Policy: no inline scripts and no `eval`. Only `wasm-unsafe-eval` is allowed, for Pyodide, and the only outside connection is the Pyodide CDN for NumPy.
- **Rate limits** apply per client IP. `X-Forwarded-For` is ignored unless `TRUST_PROXY` is set.

## What the converter supports

Both source forms. Program units: main program, internal and external subroutines and functions, `RESULT`, `RECURSIVE`, `PURE`. Statements: `DO` (including labelled F77 loops, `DO WHILE`, `EXIT`, `CYCLE`), `IF`/`ELSE IF`, `PRINT`, `WRITE(*,…)`, `FORMAT`, `STOP`. Types: `INTEGER`, `REAL` (4 and 8), `DOUBLE PRECISION`, `LOGICAL`, `CHARACTER`. Arrays with any lower bound, sections, strides, whole-array arithmetic and constructors. About 90 intrinsics and implicit typing rules.

Not supported: `GOTO`, `COMMON`, modules, derived types, `ALLOCATABLE`, pointers, file I/O and `READ`, `SELECT CASE`, `COMPLEX` and quad precision. The converter reports the line and the construct for these and never returns partial code. With `auto`, an AI provider can take over.

Fortran semantics that Python lacks are reproduced by small helpers that are included only when used: integer division and `MOD` truncate toward zero, `NINT` rounds half away from zero, list-directed output uses gfortran's layout, and a FORMAT engine handles `A I F E ES EN D G L X T / kP SP` with repeat groups and reversion.

## Project layout

```
.kiro/          spec (requirements, design, tasks), steering, agent + hooks   → see KIRO_USAGE.md
client/         React + Vite page: editor, plots, Pyodide worker, theme
server/         Express API, Docker runner, converter (server/src/converters/fortran)
shared/         trace parser used by both server and browser
sandbox/        gfortran and Python sandbox images
presets/        FORTRAN 77 and Fortran 90 physics programs
mcp/            MCP server: the lab as tools for Kiro and other MCP hosts
scripts/        dev server, browser checks, CLI tools
test/           tests for the Kiro hooks
```

More detail: [ARCHITECTURE.md](ARCHITECTURE.md) · How it was built with Kiro: [KIRO_USAGE.md](KIRO_USAGE.md)

## License

[MIT](LICENSE)
