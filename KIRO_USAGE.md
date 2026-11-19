# How I used Kiro

I built this lab with **Kiro CLI 2.37.1** in the terminal over three days (Nov 16–18, 2026), mostly in one long conversation. I set the direction and made the decisions. Kiro researched, wrote the spec and the code, and tested its own work. Every requirement, design decision and task is in [`.kiro/`](.kiro/), and each commit maps to a task in the spec.

## At a glance

| Kiro feature | How I used it | Where |
|---|---|---|
| Spec-driven development | I had Kiro write requirements in EARS form (R1–R10), a design with correctness properties, and a task list that it kept up to date commit by commit | [`.kiro/specs/fortran-lab/`](.kiro/specs/fortran-lab/) |
| Steering | Project rules that apply in every session: stack, sandbox limits, no shell strings built from user input, secrets from the environment, `.kiro/` never ignored | [`.kiro/steering/project.md`](.kiro/steering/project.md) |
| Custom agent | A `fortran-lab` workspace agent with the spec as resources, read-only tools auto-approved, the hooks, and my MCP server | [`.kiro/agents/fortran-lab.json`](.kiro/agents/fortran-lab.json) |
| Agent hooks | `agentSpawn`, `userPromptSubmit`, `preToolUse`, `postToolUse` and `stop`, plus a git pre-commit hook | [`.kiro/hooks/`](.kiro/hooks/) |
| Property-based testing | fast-check properties for the parser, plotting, comparison, punched cards, rate limiter, hook rules and converter, plus a differential test against real gfortran | `*/test/*.test.js` |
| MCP | A custom **Fortran Lab MCP server** that gives Kiro a sandboxed Fortran compiler, the converter and an equivalence checker as tools | [`mcp/`](mcp/) |
| Built-in tools | Web search and fetch (the Kiroween rules and the Pyodide, Vite and MCP SDK docs), shell (Docker, gfortran, headless Chrome), and todo lists for multi-step tasks | – |

## 1. I started with research and a spec, not code

My first idea was vague: find a Fortran example and convert it to Python. Then I described what I really wanted: a 1970s "Vintage Supercomputer Lab" where you edit classic physics programs, a gfortran sandbox runs them, the browser plots the results, and a button resurrects the code as modern Python.

Before any code, I asked Kiro to **research the Kiroween rules first and then write the spec**. It read the Devpost page and rules (dates, categories, the `.kiro/` and license requirements, judging criteria) and built them into the spec. Requirement **R9** is literally the submission checklist, so it gets checked like any other feature.

- **[requirements.md](.kiro/specs/fortran-lab/requirements.md)**: user stories with testable acceptance criteria ("WHEN the user presses Run, THE Runner SHALL …"), such as R2.2's exact sandbox limits, R4.5's "100,000 rows without freezing the page for more than 100 ms per frame", and R5.7's "within a relative tolerance of 1e-6".
- **[design.md](.kiro/specs/fortran-lab/design.md)**: architecture, an API with stable error codes, a threat table, and six **correctness properties** written before the code.
- **[tasks.md](.kiro/specs/fortran-lab/tasks.md)**: task groups linked to requirements (`_R3.6_`). Each commit ticks off its tasks, so the spec shows where the project stands.

**The spec changed when the facts did.** Some examples from the git history:

- My Mac's Docker 20.10 ignores `mode=` on tmpfs mounts, so the sandbox user couldn't write. Kiro found this in a test run, changed the design to `uid=1000,gid=1000`, and switched to sending the source on **stdin**. That later made the Docker packaging work without bind mounts.
- Kiro replaced HTTP **408** for timeouts with **422** in the design, because browsers and proxies may retry a 408 automatically.
- I got confused when a free-form program failed with FORM set to fixed. I asked what fixed and free form are, and which Kiro recommended. That became **R1.5**, a form-mismatch hint, and task 4.3, a genuine FORTRAN 77 preset, which is now the default.
- The 3D plot (task 6.5) is marked **deferred** in the spec rather than silently dropped.
- When I asked for the punched-card reader, the Tektronix look, the card deck and the MCP server, each became tasks (10.4–10.8, 14) and, for MCP, requirement R10. The spec still describes what was actually built.

**Compared with vibe coding**, the spec helped in three ways. The tests had concrete numbers to aim at (1e-6, 100 ms, 64 KB). Security rules were decided once, in steering, instead of in every prompt. And when I changed direction (Node 24 instead of 17, moving the project folder, Tektronix "later", hooks before tasks 8 and 9), it was a small edit to the spec rather than a lost thread.

## 2. Steering

[`.kiro/steering/project.md`](.kiro/steering/project.md) is short on purpose. Each rule rules out a whole class of mistakes:

- *"Never build shell command strings from user input. Use `spawn` with an argument array."* The runner, the hooks, the Python checker and the MCP server all follow it, and a test rejects injection attempts in `form`.
- *"Sandbox containers always run with no network, a read-only root, memory/CPU/pids limits, and a timeout."* An integration test checks each limit inside a real container.
- *"Do not add `.kiro/` to `.gitignore`."* Ignoring it could disqualify the entry, so a hook enforces it too.

## 3. Hooks: I made Kiro check its own work

I asked for hooks before the AI and browser tasks (8 and 9), so they would check the riskier work as it was written. The `fortran-lab` agent ([config](.kiro/agents/fortran-lab.json)) runs these hooks. Their rules are in [`lib.mjs`](.kiro/hooks/lib.mjs), with 71 tests in [`test/hooks.test.js`](test/hooks.test.js).

| Hook | Trigger | What it does |
|---|---|---|
| `session-start.mjs` | `agentSpawn` | Gives Kiro the branch, recent commits, uncommitted files, Node and Docker readiness, the **next open spec tasks**, and any failing checks |
| `guard.mjs` | `preToolUse` (write, shell) | Blocks the call (exit 2) and tells Kiro to ask me first. It blocks ignoring `.kiro/`, credentials in files, force push, `reset --hard`, `clean -f`, `--no-verify`, `rm -rf` of `/`, `~` or the project, `docker prune`, and `git config --global` |
| `after-write.mjs` | `postToolUse` (write) | A changed Fortran preset gets a strict gfortran compile and a converter check. A changed JS file gets its related unit tests. `.gitignore` is checked against real `git check-ignore`. |
| `prompt-context.mjs` | `userPromptSubmit` | `postToolUse` output reaches only me, so failures are saved and **fed back to Kiro on my next prompt**, which closes the loop |
| `turn-end.mjs` | `stop` | Runs the unit suite at the end of a turn if code changed, and skips turns where nothing changed |
| `.githooks/pre-commit` | `git commit` | Scans staged changes for secrets, checks `.kiro/` is tracked, compiles changed presets, and runs the unit tests |

**What the hooks caught:**
- The pre-commit hook **blocked one of Kiro's own commits**, because the hook tests contained a literal private-key header as test data. The test now builds that string at run time.
- A property test of the gitignore matcher found that git never re-includes a file inside an ignored folder (`.kiro` followed by `!specs`), so the guard had been too lenient.
- Running the hooks by hand showed that a deleted file kept its old failure report, and that `git commit -m "… -n …"` was wrongly blocked. Both are fixed and tested.

## 4. Property-based and differential testing

The design's properties became fast-check tests. These are the defects they found, each with a regression test:

| Found by | Defect |
|---|---|
| Parser robustness property | A line holding only `,` produced an empty data row |
| Tick-generation property | **An infinite loop at extreme zoom** (1e9 to 1e9 + 1e-6) that would have frozen the browser tab |
| Gitignore property, checked against real git | Negation inside an ignored folder was handled wrongly |
| Converter safety property (3,000 random inputs) | Confirmed the converter only ever returns code or a clear error, never a crash |
| Hollerith property | Confirmed every card has 80 columns with at most 3 valid holes per column |

**Differential testing against real gfortran** is my strongest evidence that the converter is right. A generator builds random programs from the supported subset, including integer division with negative numbers, `MOD`/`MODULO`, `NINT` on halves, loops with negative steps and early `EXIT`, and formatted output. Then both gfortran and the converted Python run them. In a 1,200-program run across six seeds, **1,193 printouts were byte-identical**. The other 7 differed only in the 17th digit of a `sin`, `tanh` or `atan` result, because NumPy and glibc round the last bit differently. So the test compares numbers to within a few units in the last place.

Seven fixture programs (integer maths, arrays, procedures, classic F77, strings, control flow, and a 157-line FORMAT test) are compared with gfortran line by line. They found **three converter bugs**: `.NOT.` dropped next to parentheses, a type declaration for an external function treated as a variable, and the F77 form `CHARACTER TITLE*12`. They also caught a mistake in one of the fixtures: a 73-column FORTRAN 77 line, which the converter rightly refused, just as gfortran would. Unit tests found one more converter bug, `a(::2)`, and a cosmetic one: array shapes written as `5 + 6` instead of `11`. Kiro spotted the DO-variable-after-the-loop difference by reasoning before any test ran, and the fixtures and random programs now cover it.

## 5. I checked the results myself, and Kiro checked the UI

Early on I couldn't tell whether a list of numbers was correct, so I asked to see a graph. Kiro plotted the oscillator against the textbook solution and showed that the error shrinks tenfold when the time step does, which is the expected behaviour of that method. When the oscillator didn't settle at zero, I asked why, and learned that damped oscillation decays exponentially and never quite reaches zero.

For the web page, Kiro drove headless Chrome over the DevTools protocol, with no Puppeteer or Playwright ([`scripts/lib/cdp.mjs`](scripts/lib/cdp.mjs)), and read the screenshots it took. That caught problems tests alone would have missed:

- The FORTRAN/PYTHON tab bar stretched to a quarter of the pane because of a CSS rule.
- The converted Python opened on 330 lines of helpers. They're now folded into a `#region`.
- I said the Resurrect icon wasn't clear. The `⚰` character rendered as an urn in some fonts, so it's now an inline SVG with a plain label.
- I said the punched card only appeared for a very short time. It now stays until it has been punched and fed into the reader (about 1.5 s), and a browser check measures it.
- I asked whether the card could stay visible. Kiro recommended a full CARD DECK view over a small corner card, and I chose the deck.
- The production build's Content-Security-Policy was tested by deliberately injecting an inline script and an outside image, to confirm that violations are blocked and reported.

`npm run check:browser` has 36 checks and `npm run check:prod` has 7. They cover frame times (the worst frame was 33 ms with 100,000 rows) and Resurrect inside Pyodide (byte-identical, about 6 s the first time and 0.5 s after that).

## 6. MCP: I gave Kiro a Fortran compiler

I asked whether any MCP server could help this project. Rather than add a generic one, Kiro suggested turning the lab itself into tools, and I asked it to build that. During the build, Kiro had been running Fortran through ad-hoc shell commands. The [Fortran Lab MCP server](mcp/) gives any MCP host the same locked-down sandboxes the web app uses:

| Tool | Returns |
|---|---|
| `run_fortran` | Status, columns, row count, first and last rows, compiler messages with line numbers |
| `convert_fortran` | The Python (helpers summarised), warnings, or the unsupported construct and its line |
| `resurrect_and_compare` | Fortran run in the gfortran sandbox and Python in the no-network Python sandbox, then the per-column differences and a verdict |
| `list_presets`, `get_preset` | The example programs |

- **Written for a model to read:** every tool has input and output schemas, a description aimed at the model, and `readOnlyHint` so it can be auto-approved. Results are compact, so a 100,000-row run can't flood the context, and errors such as compile failures come back as data the model can act on.
- **Verified end to end:** in a fresh session, `kiro-cli chat --agent fortran-lab --no-interactive "…get_preset for oscillator77, then resurrect_and_compare…"` made Kiro start the server, call both tools without any shell commands, and answer "identical, with 401 rows".
- **Tested:** 16 tests through the SDK's in-memory transport, plus 5 that start the real server process with real Docker. Both presets come back byte-identical, an edited oscillator with critical damping never crosses zero, and an infinite loop is stopped by the sandbox timeout.

## 7. The decisions I made

Kiro asked before consequential steps, and these choices were mine:

- **Toolchain:** Kiro explained that Node 17 is end-of-life. I chose Node 24 LTS, with `nvm` keeping both versions. I moved the project to `~/Workspaces/Projects`. When `brew install git` turned out to need a source build on my Intel Mac, upgrading cmake and three other shared packages, I decided to keep Apple's git instead.
- **AI and cost:** I asked whether Bedrock is free. It isn't, so I chose a free rule-based converter first, with Ollama (local, free) and Bedrock (paid) as optional extras. Ollama was tested live with `llama3.2:3b`, and Bedrock only with a fake client, so nothing was spent.
- **Product:** a FORTRAN 77 preset as the default, the form-mismatch hint, the card deck, a clearer Resurrect icon, a longer punched-card animation, and an MCP server built into the lab.
- **Process:** hooks before the risky tasks, a handoff file so a later session can pick up, and finishing this project before trying the V3 engine on a new one.
- **Safety and publishing:** which email appears on public commits (I kept my Gmail), and documenting the Docker-socket trade-off in the README rather than hiding it.

## Numbers

- 17 commits, one or more per spec task. Every commit since the hooks were added has passed the pre-commit hook.
- 452 automated tests (387 unit, 65 integration), plus 36 browser checks, 7 production checks, and an end-to-end Kiro session using the MCP tools.
- All four presets give **byte-identical** output in gfortran, CPython 3.14 and Pyodide (WebAssembly).

## What did not go perfectly

- The first commit with hooks failed its own pre-commit check, because of the private-key test string. That was the hook doing its job.
- A small local model (`llama3.2:3b`) converts simple `GOTO` programs, but its Python output has different spacing, so AI results are labelled and compared rather than trusted.
- I didn't use Kiro IDE file-save hooks. The CLI's hooks fire on agent and tool events, and the git pre-commit hook covers edits I make outside Kiro.
