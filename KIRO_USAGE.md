# How Kiro was used

This lab was built with **Kiro CLI 2.37.1** in the terminal, in one working session (Nov 16–17, 2026). Every requirement, design decision and task lives in [`.kiro/`](.kiro/), and each commit maps to a task in the spec.

## At a glance

| Kiro feature | How it was used | Where |
|---|---|---|
| Spec-driven development | Requirements in EARS form (R1–R9), design with correctness properties, a task list kept up to date commit by commit | [`.kiro/specs/fortran-lab/`](.kiro/specs/fortran-lab/) |
| Steering | Project rules applied in every session: stack, sandbox limits, no shell strings from user input, secrets from the environment, `.kiro/` never ignored | [`.kiro/steering/project.md`](.kiro/steering/project.md) |
| Custom agent | `fortran-lab` workspace agent: spec files as resources, read-only tools auto-approved, and all hooks | [`.kiro/agents/fortran-lab.json`](.kiro/agents/fortran-lab.json) |
| Agent hooks | `agentSpawn`, `userPromptSubmit`, `preToolUse`, `postToolUse`, `stop`, plus a git pre-commit hook | [`.kiro/hooks/`](.kiro/hooks/) |
| Property-based testing | fast-check properties for the parser, plotting, comparison, punched cards, rate limiter, hook rules and converter; a differential test against real gfortran | `*/test/*.test.js` |
| Built-in tools | Web search and fetch for the Kiroween rules and the Pyodide, Vite and MCP SDK docs; shell for Docker, gfortran and headless Chrome; todo lists for multi-step tasks | – |
| MCP | A custom **Fortran Lab MCP server** gives Kiro a sandboxed Fortran compiler, the converter and an equivalence checker as tools | [`mcp/`](mcp/) |

## 1. Spec first, then code

The session started with research, not code: Kiro read the Kiroween 2026 Devpost page and rules (dates, categories, the `.kiro/` and license requirements, judging criteria) and wrote the spec around them. **R9** turns the submission rules into requirements, so they are checked like any other feature.

- **[requirements.md](.kiro/specs/fortran-lab/requirements.md)**: user stories with EARS acceptance criteria ("WHEN the user presses Run, THE Runner SHALL …"). Criteria are specific enough to test, for example R2.2's exact sandbox limits, R4.5's "100,000 rows without freezing the page for more than 100 ms per frame", and R5.7's "within a relative tolerance of 1e-6".
- **[design.md](.kiro/specs/fortran-lab/design.md)**: architecture, API with stable error codes, a threat table, and six **correctness properties** written before the code (trace round trip, parser robustness, preset equivalence, converter safety, sandbox limits).
- **[tasks.md](.kiro/specs/fortran-lab/tasks.md)**: 13 task groups linked to requirements (`_R3.6_`). Each commit ticks its tasks, so the spec shows progress.

**The spec changed when evidence did.** A few examples, all visible in the git history:

- Docker 20.10 ignores `mode=` on tmpfs mounts, so the non-root sandbox user could not write. The design now says `uid=1000,gid=1000`, and the source is sent on **stdin**, so the runner also works when the server itself is in a container.
- HTTP **408** for timeouts was replaced by **422** in the design, because browsers and proxies may retry 408 automatically.
- The user was confused when free-form code failed under the fixed-form setting. That became **R1.5**, a form-mismatch hint, and task 4.3 added a genuine FORTRAN 77 preset.
- Task 6.5 (3D plot) was explicitly **deferred** in the spec, not silently dropped.
- Theme tasks 10.4–10.8 (card reader, Tektronix style, card deck, icon) were added as the user asked for them, so the spec still describes what was built.

**Compared with vibe coding**, the spec paid off in three places. The tests had numbers to aim at (1e-6, 100 ms, 64 KB). Security rules were decided once in steering instead of per prompt. And when the user changed direction (Node 24 instead of 17, moving the project folder, Tektronix "later"), the change was a one-line edit to the spec, not a lost thread.

## 2. Steering

[`.kiro/steering/project.md`](.kiro/steering/project.md) is short on purpose. Each rule prevented a class of mistakes:

- *"Never build shell command strings from user input. Use `spawn` with an argument array."* The runner, the hooks and the Python checker all follow it, and `buildDockerArgs` has a test that rejects injection attempts in `form`.
- *"Sandbox containers always run with no network, a read-only root, memory/CPU/pids limits, and a timeout."* An integration test checks each limit inside a real container.
- *"Do not add `.kiro/` to `.gitignore`."* Ignoring it would risk disqualification, so a hook now enforces it as well.

## 3. Hooks: the agent checks its own work

The `fortran-lab` agent ([config](.kiro/agents/fortran-lab.json)) runs these hooks. All the rules live in [`lib.mjs`](.kiro/hooks/lib.mjs) and have 71 tests in [`test/hooks.test.js`](test/hooks.test.js).

| Hook | Trigger | What it does |
|---|---|---|
| `session-start.mjs` | `agentSpawn` | Puts the branch, recent commits, uncommitted files, Node and Docker readiness, the **next open spec tasks** and failing checks into Kiro's context |
| `guard.mjs` | `preToolUse` (write, shell) | Exit 2 blocks the call and tells Kiro to ask the user first. It blocks ignoring `.kiro/`, credentials in files, force push, `reset --hard`, `clean -f`, `--no-verify`, `rm -rf` of `/`, `~` or the project, `docker prune`, and `git config --global` |
| `after-write.mjs` | `postToolUse` (write) | A changed Fortran preset gets a strict gfortran compile and a converter check. A changed JS file gets its related unit tests. `.gitignore` is checked against real `git check-ignore`. |
| `prompt-context.mjs` | `userPromptSubmit` | `postToolUse` output reaches only the user, so failures are saved and **fed back to Kiro on the next prompt**, closing the loop |
| `turn-end.mjs` | `stop` | Runs the unit suite at the end of a turn if code changed, using a fingerprint to skip unchanged turns |
| `.githooks/pre-commit` | `git commit` | Secret scan of staged changes, `.kiro/` tracked, changed presets compile, unit tests |

**What the hooks caught:**
- The pre-commit hook **blocked one of Kiro's own commits**: the hook tests contained a literal private-key header as test data. The test now assembles that string at run time.
- A property test of the gitignore matcher found that git never re-includes a file inside an ignored directory (`.kiro` followed by `!specs`). The guard had been too permissive.
- Running the hooks by hand showed that a deleted file kept its old failure report, and that `git commit -m "… -n …"` was wrongly blocked. Both are fixed and tested.

## 4. Property-based and differential testing

The design's properties became fast-check tests. These are the defects they found, each fixed with a regression test next to the property:

| Found by | Defect |
|---|---|
| Parser robustness property | A line holding only `,` produced an empty data row |
| Tick-generation property | **An infinite loop at extreme zoom** (1e9 to 1e9 + 1e-6) that would have frozen the browser tab |
| Gitignore property, checked against real git | Negation inside an ignored directory was handled wrongly |
| Converter safety property (3,000 random inputs) | Confirmed the converter only ever returns code or a `ConvertError`, never a crash |
| Hollerith property | Every card has 80 columns with at most 3 valid holes per column |

**Differential testing against real gfortran** is the strongest evidence that the converter is right. A generator builds random programs from the supported subset (integer division with negative numbers, `MOD`/`MODULO`, `NINT` on halves, loops with negative steps and early `EXIT`, formatted output), and both gfortran and the converted Python run them. In a 1,200-program run across six seeds, **1,193 printouts were byte-identical**. The other 7 differed only in the 17th digit of a libm `sin`, `tanh` or `atan` result (NumPy and glibc round the last bit differently), so the test compares numbers to within a few units in the last place.

Seven fixture programs (integer maths, arrays, procedures, classic F77, strings, control flow, and a 157-line FORMAT test) are compared with gfortran line for line. They found **three converter bugs**: `.NOT.` being dropped next to parentheses, a type declaration for an external function treated as a variable, and the F77 form `CHARACTER TITLE*12`. They also caught a mistake in a fixture itself: a 73-column FORTRAN 77 line, which the converter rightly refused, as gfortran would. Unit tests found two more converter bugs (`a(::2)` and unfolded array shapes). The DO-variable-after-the-loop difference was spotted by reasoning before any test ran, and is now covered by fixtures and the random programs.

## 5. Verifying the UI without extra tools

Kiro drove headless Chrome over the DevTools protocol, with no Puppeteer or Playwright ([`scripts/lib/cdp.mjs`](scripts/lib/cdp.mjs)), and read the screenshots it took. This found problems that tests on their own would have missed:

- The FORTRAN/PYTHON tab bar stretched to a quarter of the pane, because a CSS rule hit it.
- The converted Python opened on 330 lines of helpers, so they are now folded into a `#region`.
- The `⚰` icon rendered as an urn in some fonts. The user flagged it, and it is now an inline SVG.
- The punched card vanished after 0.5 s. The user flagged it too, and the card now stays until it has been punched and fed (about 1.5 s), with a browser check that measures it.
- The production build's Content-Security-Policy was checked by deliberately injecting an inline script and an outside image, to confirm violations are blocked and reported.

`npm run check:browser` has 36 checks and `npm run check:prod` has 7, including frame times (worst frame 33 ms with 100,000 rows) and Resurrect inside Pyodide (byte-identical, about 6 s cold and 0.5 s warm).

## 6. MCP: giving Kiro a Fortran compiler

During the build, Kiro ran Fortran through ad-hoc shell commands. The [Fortran Lab MCP server](mcp/) turns the lab itself into tools any MCP host can call, using the same locked-down sandboxes as the web app:

| Tool | Returns |
|---|---|
| `run_fortran` | Status, columns, row count, first and last rows, compiler messages with line numbers |
| `convert_fortran` | The Python (helpers summarised), warnings, or the unsupported construct and its line |
| `resurrect_and_compare` | Fortran in the gfortran sandbox and Python in the no-network Python sandbox, then the per-column differences and a verdict |
| `list_presets`, `get_preset` | The example programs |

- **Designed for a model as the reader:** every tool has input and output schemas, a description written for the model, and `readOnlyHint` so it can be auto-approved. Results are compact, so a 100,000-row run cannot flood the context, and errors such as compile failures come back as data the model can act on.
- **Verified end to end:** `kiro-cli chat --agent fortran-lab --no-interactive "…get_preset for oscillator77, then resurrect_and_compare…"` made Kiro start the server, call both tools without any shell commands, and answer "identical, with 401 rows".
- **Tested:** 16 tests through the SDK's in-memory transport, plus 5 that start the real stdio process with real Docker: both presets come back byte-identical, an edited oscillator with critical damping never crosses zero, and an infinite loop is stopped by the sandbox timeout.

## 7. Human in the loop

Kiro asked before consequential steps, and the user steered at many of them:

- **Toolchain:** Node 24 LTS instead of the end-of-life Node 17, with `nvm` keeping both. Kiro did not upgrade Homebrew git, because doing so would have upgraded cmake and three other shared packages on an Intel Mac.
- **AI:** a rule-based converter first, with Ollama (local, free) or Bedrock (paid) as optional providers. Bedrock costs were explained before anything was called. Bedrock was tested with a fake client only, and Ollama was tested live with `llama3.2:3b`.
- **Product:** the FORTRAN 77 preset as the default, the form-mismatch hint, the card deck instead of a corner card, a clearer Resurrect icon, and a longer punched-card animation.
- **Safety:** before any push, the user decides which email appears in public commits, and the Docker-socket trade-off is documented rather than hidden.

## Numbers

- 17 commits, one or more per spec task. Every commit since the hooks were added has passed the pre-commit hook.
- 452 automated tests (387 unit, 65 integration), plus 36 browser checks, 7 production checks, and an end-to-end Kiro session using the MCP tools.
- All four presets give **byte-identical** output in gfortran, CPython 3.14 and Pyodide (WebAssembly).

## What did not go perfectly

- The first commit with hooks failed its own pre-commit check, because of the private-key test string. That was the hook doing its job.
- A small local model (`llama3.2:3b`) converts simple `GOTO` programs but produces Python with different spacing, so AI results are labelled and compared rather than trusted.
- Kiro IDE file-save hooks were not used. The CLI's hooks fire on agent and tool events, and the git pre-commit hook covers edits made outside Kiro.
