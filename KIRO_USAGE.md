# How I used Kiro

**Project:** Vintage Supercomputer Lab · **Category:** Resurrection · **Tool:** Kiro CLI 2.37.1 · **Period:** Nov 16–18, 2026

I used Kiro as the engineering team for this project. I defined the product, set the constraints and made the key decisions. Kiro researched the rules, wrote the specification, implemented each task, and verified its own work through tests, hooks and browser automation. All requirements, design decisions and tasks are in [`.kiro/`](.kiro/), and every commit maps to a task in the spec.

## Summary

| Kiro capability | Use in this project | Evidence |
|---|---|---|
| Spec-driven development | Requirements R1–R10 in EARS form, a design with six correctness properties, a task list maintained commit by commit | [`.kiro/specs/fortran-lab/`](.kiro/specs/fortran-lab/) |
| Steering | Project-wide rules for the stack, sandbox isolation, command construction, secrets and submission compliance | [`.kiro/steering/project.md`](.kiro/steering/project.md) |
| Custom agent | `fortran-lab` agent with the spec as context, auto-approved read-only tools, hooks and an MCP server | [`.kiro/agents/fortran-lab.json`](.kiro/agents/fortran-lab.json) |
| Agent hooks | Five lifecycle hooks plus a git pre-commit hook that enforce safety and run tests automatically | [`.kiro/hooks/`](.kiro/hooks/) |
| MCP | A custom server that exposes the lab's sandbox, converter and equivalence check as tools | [`mcp/`](mcp/) |
| Property-based testing | fast-check properties across eight modules, and a differential test against real gfortran | `*/test/*.test.js` |
| Built-in tools | Web research (Kiroween rules; Pyodide, Vite and MCP SDK documentation), shell (Docker, gfortran, headless Chrome), task tracking | – |

## 1. Specification first

I began by directing Kiro to research the Kiroween 2026 rules before writing any code. Kiro read the Devpost page and official rules, then built the specification around them. Requirement **R9** encodes the submission rules: public repository, open-source license, a committed `.kiro/` directory, and documentation. The result is that compliance is verified like any other feature.

- **[Requirements](.kiro/specs/fortran-lab/requirements.md)** use EARS acceptance criteria with measurable targets, for example: sandbox limits (R2.2), "100,000 rows without freezing the page for more than 100 ms per frame" (R4.5), and "within a relative tolerance of 1e-6" (R5.7).
- **[Design](.kiro/specs/fortran-lab/design.md)** defines the architecture, an API with stable error codes, a threat model, and six correctness properties written before implementation.
- **[Tasks](.kiro/specs/fortran-lab/tasks.md)** link each item to its requirements. Each commit marks its tasks complete, so the spec always reflects the state of the code.

**The specification was kept accurate as evidence emerged.** Examples:
- Testing showed that Docker 20.10 ignores tmpfs `mode=`. The design was changed to `uid=1000,gid=1000`, and source code was moved to stdin, which later made containerised deployment work without bind mounts.
- Timeouts return HTTP 422 rather than 408, because clients may retry a 408 automatically.
- A usability issue with fixed-form and free-form source became requirement **R1.5** (a form-mismatch hint) and a genuine FORTRAN 77 preset.
- Features added during the project (punched-card reader, Tektronix 4014 style, card deck, MCP server) were added to the spec as tasks 10.4–10.8 and 14 and requirement R10 before they were built. The 3D plot (task 6.5) is recorded as deferred.

**Compared with unstructured prompting**, the spec gave every test a concrete target, settled security rules once rather than per prompt, and made changes of direction, such as the Node version, scope additions and task order, small and traceable edits.

## 2. Steering

The [steering file](.kiro/steering/project.md) is deliberately short. Each rule eliminates a class of defects:
- **Command construction:** process launches must use `spawn` with an argument array, never a shell string. The runner, hooks, AI-output checker and MCP server comply, and a test rejects injection attempts.
- **Sandbox isolation:** no network, read-only root, memory, CPU and process limits, and a timeout. An integration test verifies each limit inside a real container.
- **Submission compliance:** `.kiro/` must never be ignored by git. A hook also enforces this.

## 3. Hooks

I had the hooks put in place before the AI-provider and browser-runtime work, so the higher-risk tasks were checked as they were written. The rules live in one module ([`lib.mjs`](.kiro/hooks/lib.mjs)) with 71 tests.

| Hook | Trigger | Function |
|---|---|---|
| `session-start.mjs` | `agentSpawn` | Loads project status, the next open spec tasks and any failing checks into Kiro's context |
| `guard.mjs` | `preToolUse` | Blocks unsafe actions and requires user approval: ignoring `.kiro/`, credentials in files, force push, `reset --hard`, `--no-verify`, destructive `rm -rf`, `docker prune`, global git configuration |
| `after-write.mjs` | `postToolUse` | Compiles changed Fortran presets strictly with gfortran and checks they convert; runs related unit tests for changed code; checks `.gitignore` with `git check-ignore` |
| `prompt-context.mjs` | `userPromptSubmit` | Returns unresolved failures to Kiro on the next prompt, because `postToolUse` output reaches only the user |
| `turn-end.mjs` | `stop` | Runs the unit suite when code changed during the turn |
| `pre-commit` | `git commit` | Secret scan, `.kiro/` tracked, changed presets compile, unit tests pass |

**Results:**
- The pre-commit hook blocked a commit whose test data contained a private-key header.
- A property test of the gitignore matcher, checked against real git, found incorrect handling of negation inside ignored directories.
- Manual exercise of the hooks found two further defects: stale failure records for deleted files, and a false positive on commit messages. All three are fixed, with regression tests.

## 4. Verification

**Property-based testing** found these defects, each now covered by a regression test:

| Property | Defect found |
|---|---|
| Parser robustness | A separator-only line produced an empty data row |
| Axis tick generation | An infinite loop at extreme zoom that would freeze the browser |
| Gitignore matching (against real git) | Negation inside an ignored directory |
| Converter safety (3,000 random inputs) | None: confirmed the converter returns code or a structured error, never a crash |

**Differential testing against gfortran** validates the Fortran-to-Python converter. Random programs from the supported subset run through both gfortran and the converted Python. Across 1,200 programs and six seeds, **1,193 printouts were byte-identical**. The other seven differed only in the final digit of a `sin`, `tanh` or `atan` result, because of last-bit rounding differences between NumPy and glibc.

**Fixture programs** compared with gfortran line by line (integer arithmetic, arrays, procedures, FORTRAN 77, strings, control flow, and a 157-line FORMAT test) found three converter defects: `.NOT.` dropped beside parentheses, external-function declarations treated as variables, and `CHARACTER NAME*n`. Unit tests found one more, `a(::2)`.

**Browser automation:** Kiro drove headless Chrome over the DevTools protocol and reviewed its own screenshots. This found layout and usability defects that unit tests could not:
- A tab bar that stretched to a quarter of the pane.
- 330 lines of generated helpers shown before the program. They are now folded.
- An icon character that rendered inconsistently across fonts.
- A punched-card animation too brief to see.

It also verified the production Content-Security-Policy by injecting an inline script and an outside image and confirming both were blocked. In total there are 36 browser checks and 7 production checks.

## 5. MCP integration

The [Fortran Lab MCP server](mcp/) exposes the lab's capabilities as tools for Kiro and other MCP hosts. It uses the same isolated sandboxes as the web application:

| Tool | Result |
|---|---|
| `run_fortran` | Status, columns, row count, sample rows, compiler messages with line numbers |
| `convert_fortran` | Python source and warnings, or the unsupported construct and its line |
| `resurrect_and_compare` | Fortran and Python run in separate sandboxes, compared column by column, with a verdict |
| `list_presets`, `get_preset` | The example programs |

- **Design:**
  - Every tool has input and output schemas, a description written for the model, and a read-only annotation that allows auto-approval.
  - Results are compact, so large runs cannot exhaust the model's context.
  - Errors are returned as structured data the model can act on.
- **Verification:**
  - 16 tests through the SDK's in-memory transport.
  - 5 tests against the real server process and real Docker: both presets byte-identical, an edited model behaving as physics predicts, and a runaway loop stopped by the timeout.
  - An end-to-end Kiro session, in which Kiro started the server, called `get_preset` and `resurrect_and_compare` without shell commands, and reported "identical, 401 rows".

## 6. Key decisions

| Decision | Rationale |
|---|---|
| Node 24 LTS, with `nvm` keeping older versions | Node 17 is end-of-life; existing projects keep working |
| Keep the system git rather than upgrade with Homebrew | On an Intel Mac, Homebrew would build from source and upgrade shared packages, including cmake |
| A rule-based converter as the default, AI as an optional fallback | Deterministic, free, offline, and verifiably correct. AI output is labelled and checked before it reaches the browser |
| Ollama (local) tested live; Bedrock only with a fake client | Avoids any charges while keeping a cloud option available |
| A FORTRAN 77 preset as the default | Shows the genuine punched-card layout the project resurrects |
| A full card-deck view rather than a decorative card | It shows the whole program in its original medium and explains the fixed-form column rules |
| Hooks before the higher-risk tasks | Automated checks were in place before the AI and browser-runtime code was written |
| A custom MCP server rather than a generic one | It adds a capability Kiro did not have: running and verifying Fortran in a sandbox |
| Docker-socket trade-off documented in the README | Being open about the deployment security model |

## Results

- **19 commits**, each tied to spec tasks. All commits since the hooks were introduced passed the pre-commit checks.
- **452 automated tests** (387 unit, 65 integration), plus 36 browser checks and 7 production checks.
- **Byte-identical output** for all four presets across gfortran, CPython 3.14 and Pyodide (WebAssembly).

## Limitations

- Small local models (tested with `llama3.2:3b`) can convert simple unsupported programs, but not with exact output formatting. AI results are therefore labelled and compared rather than trusted.
- Kiro IDE file-save hooks were not used. The CLI hooks act on agent and tool events, and the git pre-commit hook covers edits made outside Kiro.
