# Session handoff

Written at the end of the first Kiro CLI session (Kiro CLI 2.37.1, Nov 16–17, 2026), so the next session can pick up without the chat history. The spec in `.kiro/specs/fortran-lab/` is the source of truth; this file holds what the spec does not: open decisions, environment facts and lessons learned.

## Status

Done (each task has its own commit; see `git log`):
- Tasks 1–11 and 12.1–12.2: sandbox, runner, presets (incl. a genuine FORTRAN 77 preset), API, React lab, converter, AI providers, Pyodide Resurrect with comparison, 1970s theme, card deck, hooks, Docker packaging, README, ARCHITECTURE.md, KIRO_USAGE.md.
- Tests: 371 unit + 60 integration (`npm test`), 36 browser checks (`npm run check:browser`), 7 production checks (`npm run check:prod`).

Done since: **Task 14, the Fortran Lab MCP server** (`mcp/`, SDK v2.4.0), verified end to end in Kiro.

Open:
- Task 12.3: public URL (blocked on the user's hosting decision).
- Task 13: video, blog/social posts, Devpost submission. Deadline **Dec 4, 2026, 2:00 PM PT**.
- Task 6.5 (3D plot) deferred; stretch goals S1–S3.

## Decisions waiting for the user

1. **Commit email.** All commits are authored `Ka Ling To <kalingto@gmail.com>`. It becomes public on push. The user can keep it, or the history can be rewritten to their GitHub noreply address before the first push (easy before, messy after).
2. **GitHub repo.** The user creates an empty public repo (no README, license or .gitignore) and signs in on the Mac (`gh auth login` or a token in Keychain). Never ask for credentials in chat. After pushing, check that "MIT" shows in the repo's About section.
3. **Public URL, without paying.** Options presented:
   - A. Google Cloud always-free e2-micro (1 vCPU, 1 GB, US regions, ~1 GB/month free egress): the full app; needs a card at sign-up; set a $1 budget alert.
   - C. GitHub Pages static site: no card; Resurrect works in the browser (the converter must be moved into the client), Fortran only via saved outputs or `docker compose up` locally.
   - Rejected: Oracle always-free (idle instances are reclaimed after 7 days; quota halved in 2026), Hugging Face Docker Spaces (now need a paid plan), Mac + tunnel (must stay on for the 6-week judging period).
4. **KIRO_USAGE.md voice.** Offered: rewrite it in the user's first person, or add a first-person intro and keep the rest as evidence.
5. The Official Rules page fetch was truncated; the user asked whether the rules require hand-written or AI code. Nothing found either way; offered to fetch the rest of the rules and check.

## Fortran Lab MCP server (task 14, done; original plan kept for reference)

Goal: expose the lab as MCP tools so Kiro (or any MCP client) can run and verify Fortran, and so KIRO_USAGE.md can show MCP adding a real capability (it currently says "MCP: not used").

- Node, official MCP SDK (`@modelcontextprotocol/sdk`; check the current version and docs first), stdio transport, in `mcp/server.js`.
- Tools (read-only, no file writes): `run_fortran(source, form)`, `convert_fortran(source, form)`, `resurrect_and_compare(source, form)`, `list_presets()`, `get_preset(id)`.
- Reuse `server/src/runner.js`, `server/src/converters/fortran`, `client/src/compare.js`, `shared` (parseTrace), `presets/`. For the comparison, run the Python in the `fortran-lab-python` container (no network), as `server/test/helpers/batch.js` does, not on the host.
- Keep output small for the model: status, columns, row count, first and last rows, per-column differences, verdict; never the whole printout.
- Same limits as the API (64 KB source, 10 s, sandbox flags); one run at a time.
- Register in `.kiro/agents/fortran-lab.json` under `mcpServers`; tools can be auto-approved because they are read-only.
- Tests: tools called in-process through the SDK's in-memory transport (good program, compile error, unsupported construct, oversized input); one Docker integration test (three-body comes back byte-identical); a manual check in Kiro (`/tools`, then "run the oscillator with c = 4: does it overshoot?").
- Update requirements (new R10), design, tasks, README and KIRO_USAGE.md.

## Environment (user's Mac)

- Intel x86_64 macOS 26.6. Homebrew no longer ships bottles for Intel, so `brew install` builds from source and may upgrade shared packages; avoid it (Apple git 2.39.5 is used).
- Node via nvm (Homebrew nvm 0.39.0): v24.22.3 for this project (`.nvmrc` = 24), v17.2.0 and v14 for older projects. In tool shells: `export NVM_DIR=~/.nvm; source "$(brew --prefix nvm)/nvm.sh"; nvm use`.
- Docker Desktop, engine 20.10.17, Compose v2.6.1. Images: `fortran-lab-sandbox`, `fortran-lab-python`, `fortran-lab` (`npm run build:sandbox` or `docker compose build`).
- Ollama 0.40.16 on 127.0.0.1:11434 with `llama3.2:3b`; `.env` (git-ignored) sets `OLLAMA_MODEL=llama3.2:3b`.
- AWS CLI 2.5.5 is too old for Bedrock commands; the user's credentials work (IAM user in account 238073492548). Bedrock was never called (it costs money); ask first.
- Git identity is set for this repo only. `core.hooksPath` is `.githooks` (pre-commit runs secret scan, `.kiro` tracked check, preset compile, unit tests).
- The user often runs their own `npm run dev` (ports 3001 and 5173). Check with `lsof -iTCP:3001 -iTCP:5173 -sTCP:LISTEN` before starting servers, and never kill processes you did not start.

## Working agreements

- Follow the spec; tick `tasks.md` when a task is done; commit locally after each task. Never push, deploy, delete, spend money or change global settings without asking.
- Verify with tests and real runs, not assumptions. Report failures honestly, including test bugs.
- The hooks only run with the `fortran-lab` agent: `kiro-cli chat --agent fortran-lab` (or `/agent swap fortran-lab`). For the V3 engine, the docs describe `kiro-cli agent upgrade .kiro/agents` (keeps a `.bak`); a dry run reported "would upgrade fortran-lab.json, 0 errors". Run `kiro-cli agent validate --path .kiro/agents/fortran-lab.json` afterwards and check `/hooks`.

## Lessons learned (pitfalls)

- Monaco 0.57 reads input through Chrome's EditContext, so CDP key events cannot type into it; browser checks set text through the dev-only `window.__labEditor` (stripped from production builds). Monaco renders spaces as `\u00a0` in `.view-line` text.
- Docker 20.10 ignores tmpfs `mode=`; use `uid=1000,gid=1000`. The Docker Desktop socket is root-only (`LAB_USER` in compose).
- Docker Compose passes unset optional variables as empty strings; `server/src/index.js` treats empty as unset (regression test in `server/test/startup.test.js`).
- macOS has no `timeout` command.
- gfortran -O2 on x86-64 does not fuse multiply-adds, which is why NumPy output is byte-identical; on ARM (for example an Oracle or Graviton host) expect last-bit differences unless the sandbox adds `-ffp-contract=off`.
- NumPy's sin/tanh/atan can differ from glibc in the last bit; the differential test allows a few ulps.
- MCP TypeScript SDK: v2 is the current generation (`@modelcontextprotocol/server`/`client` 2.4.0; `registerTool`, `serveStdio`, Zod 4 via `zod/v4`); `@modelcontextprotocol/sdk` 1.x is the legacy line.
- `npm audit` (dev only) reports picomatch ReDoS GHSA-fc5q-39xc-vjpf affecting every version (no fix released as of Nov 17, 2026); it is in Vite/Vitest/static-copy tooling with our own glob patterns, and `npm audit --omit=dev` is clean. Re-check before submitting.
- vite-plugin-static-copy 4 keeps directory structure and ignores exclude globs for absolute paths; list files explicitly with `rename: { stripBase: true }`.
