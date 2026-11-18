# Requirements: Vintage Supercomputer Lab (Fortran Resurrection)

Kiroween 2026 category: **Resurrection** (bring Fortran 77/90 back to life with a modern browser UI).

## Introduction

Users edit classic Fortran physics programs in the browser. A Node.js server compiles and runs the code in a locked-down gfortran Docker container and returns time-series or X/Y/Z data. A React frontend plots the data on an HTML5 Canvas. A "Resurrect" button converts the Fortran into modern Python (NumPy) that runs in the browser.

## Glossary

- **Lab**: the whole application.
- **Runner**: the Node.js service that executes Fortran in a Docker sandbox.
- **Sandbox**: one short-lived gfortran container started for one run.
- **Trace**: parsed numeric output, an ordered list of rows with named columns (e.g. `t,x,y,z`).
- **Converter**: the component that turns Fortran source into Python/NumPy source.
- **Preset**: a built-in example program (damped oscillator, projectile with drag, three-body orbit).

## Requirements

### R1. Fortran editing
**User story:** As a user, I want to edit Fortran source with highlighting so I can change physics parameters.

1. THE Lab SHALL provide a code editor with Fortran syntax highlighting.
2. THE Lab SHALL offer the three Presets and load the chosen Preset into the editor.
3. WHEN the user loads a Preset, THE Lab SHALL replace the editor content and clear any previous Trace.
4. THE Lab SHALL accept both fixed-form (F77) and free-form (F90) source.
5. WHEN the source layout clearly belongs to the other form than the one selected, THE Lab SHALL show a warning naming the line and reason, and offer to switch the form. THE Lab SHALL NOT change the source.

### R2. Sandboxed execution
**User story:** As a user, I want to run my Fortran safely so I get results without risk to the server.

1. WHEN the user presses Run, THE Runner SHALL compile the source with gfortran and execute it inside a new Sandbox.
2. THE Sandbox SHALL have no network access, a read-only root filesystem, a memory limit, a CPU limit, and a process-count limit.
3. THE Runner SHALL terminate a Sandbox that exceeds the wall-clock limit (default 10 s) and report a timeout error.
4. THE Runner SHALL cap captured stdout at a fixed size (default 5 MB) and report truncation.
5. THE Runner SHALL reject source larger than a fixed size (default 64 KB).
6. THE Runner SHALL remove each Sandbox after the run, whether it succeeded, failed, or timed out.
7. IF compilation fails, THEN THE Runner SHALL return the compiler messages with line numbers and no Trace.
8. THE Runner SHALL pass the source to the Sandbox without building shell commands from user input.

### R3. Output format and parsing
**User story:** As a user, I want clean data from my program so it can be plotted.

1. THE Runner SHALL parse stdout lines of whitespace- or comma-separated numbers into a Trace.
2. WHERE the first stdout line begins with `#`, THE Runner SHALL use its tokens as column names. OTHERWISE THE Runner SHALL name columns `c0, c1, ...`.
3. THE Runner SHALL ignore blank lines and lines starting with `!` or `#` after the header.
4. IF a data line has a different column count than the header, THEN THE Runner SHALL report the line number and skip the line.
5. THE Runner SHALL accept Fortran number forms `1.0D-3`, `1.0E+2`, `NaN`, and `Infinity`. NaN and Infinity values SHALL be reported as warnings and excluded from plotting.
6. FOR ALL valid Traces, formatting a Trace to text and parsing it again SHALL produce an equal Trace (round-trip property).

### R4. Visualization
**User story:** As a user, I want to see my simulation as a picture and an animation.

1. THE Lab SHALL plot a Trace on an HTML5 Canvas as a time series, as a 2D path (x vs y), or as a 3D path (x, y, z).
2. THE Lab SHALL animate the plot progressively along the time column, with play, pause, and speed controls.
3. WHEN the user selects columns for the axes, THE Lab SHALL redraw the plot.
4. THE Lab SHALL support pan and zoom in the 2D view and orbit rotation in the 3D view.
5. THE Lab SHALL render a Trace of 100,000 rows without freezing the page for more than 100 ms per frame.
6. IF the Trace has no usable rows, THEN THE Lab SHALL show an explanatory empty state.

### R5. Resurrection (conversion to Python/NumPy)
**User story:** As a user, I want my old Fortran turned into modern code that runs in my browser.

1. WHEN the user presses Resurrect, THE Converter SHALL produce Python source using NumPy from the current Fortran source.
2. THE Converter SHALL be selectable through a provider interface. Providers: `rules` (default, no network), `preset` (stored conversions), and optional `ollama` and `bedrock`.
3. THE `rules` provider SHALL translate `DO` loops, `IF/ELSE`, scalar and array arithmetic, `PARAMETER`, `REAL`, `INTEGER`, `DOUBLE PRECISION`, intrinsic math functions, and `PRINT *`/`WRITE(*,*)`.
4. IF the source contains an unsupported construct, THEN THE Converter SHALL report the construct and its line number and SHALL NOT return partial code as complete.
5. THE Lab SHALL run the converted Python in the browser with Pyodide and plot its output through the same Trace parser as R3.
6. THE Lab SHALL show a side-by-side comparison of Fortran and Python output for the same program, with the maximum absolute difference per column.
7. FOR each Preset, THE Python output SHALL match the Fortran output within a relative tolerance of 1e-6 (equivalence property).
8. WHERE a provider needs credentials, THE Lab SHALL read them from environment variables and SHALL NOT expose them to the browser.
9. THE Lab SHALL limit AI-provider calls per client to a configurable rate (default 10 per hour).

### R6. Presets
1. THE Lab SHALL include a damped harmonic oscillator (`t, x, v`).
2. THE Lab SHALL include projectile motion with quadratic air drag (`t, x, y`).
3. THE Lab SHALL include a three-body planar orbit using an RK4 integrator (`t, x1, y1, x2, y2, x3, y3`).
4. Each Preset SHALL compile without warnings under `gfortran -std=legacy` or `-std=f2018`, as stated in its header comment.

### R7. Theme (Costume Contest polish)
1. THE Lab SHALL use a 1970s lab look: green phosphor display, scanlines, line-printer and punch-card motifs, with Halloween touches.
2. THE Lab SHALL provide a reduced-motion setting that disables flicker and scanline animation, and SHALL honor `prefers-reduced-motion`.
3. THE Lab SHALL keep text contrast at WCAG AA or better.
4. WHEN a conversion finishes, THE Lab SHALL show a short "resurrection" animation that can be skipped.
5. THE Lab SHALL offer a Tektronix 4014 storage-tube plot style that distinguishes series by line pattern rather than colour.
6. WHILE Fortran is compiling, THE Lab SHALL show the program's first statement on an IBM 80-column card punched in IBM 029 code, which the user can skip.

### R8. Error handling and status
1. THE Lab SHALL show run status (compiling, running, done, failed, timed out) and elapsed time.
2. WHEN the Runner or Docker is unavailable, THE Lab SHALL show a clear message and SHALL NOT crash.
3. THE Runner SHALL return JSON errors with a stable `code` field.

### R9. Hackathon submission
1. THE repository SHALL be public on GitHub with a detectable open-source license file (MIT).
2. THE repository SHALL contain the `.kiro/` directory, and `.gitignore` SHALL NOT exclude it.
3. THE repository SHALL contain setup and run instructions and an `ARCHITECTURE.md`.
4. THE repository SHALL contain a `KIRO_USAGE.md` describing specs, steering, hooks, MCP, and property-based testing as used.
5. THE Lab SHALL be reachable at a public URL with a working Runner, or the README SHALL give a one-command local start (`docker compose up`).
6. THE project SHALL be built within the Submission Period (Oct 30 to Dec 4, 2026, 2:00 PM PT).

### R10. MCP server
**User story:** As a developer using an AI assistant (Kiro or another MCP host), I want the lab's sandbox and converter as tools, so the assistant can run and verify Fortran itself.

1. THE Lab SHALL provide an MCP server over stdio with the tools `run_fortran`, `convert_fortran`, `resurrect_and_compare`, `list_presets` and `get_preset`.
2. THE tools SHALL be read-only (no file writes) and SHALL declare this with MCP tool annotations.
3. `run_fortran` and `resurrect_and_compare` SHALL use the same sandboxes and limits as the API (R2); converted Python SHALL run in the no-network Python sandbox, never on the host.
4. THE tools SHALL return compact results (status, columns, row count, first and last rows, per-column differences), never the whole printout.
5. THE server SHALL write only protocol messages to stdout.
6. THE `fortran-lab` Kiro agent SHALL register the server and auto-approve its tools.

## Out of scope
- User accounts, saved programs, or sharing links.
- Rust/WebAssembly conversion (stretch goal, see tasks).
- Full Fortran language coverage (modules with derived types, `COMMON` blocks, file I/O).
