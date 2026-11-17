# Project steering: Vintage Supercomputer Lab

- Stack: Node.js (Express 5), React + Vite, Vitest, fast-check, Docker with gfortran. Node 24 LTS (see .nvmrc), ESM modules.
- Never build shell command strings from user input. Use `spawn` with an argument array.
- Sandbox containers always run with no network, a read-only root, memory/CPU/pids limits, and a timeout.
- Secrets come from environment variables. Never log or return them.
- All numeric output goes through the shared `parseTrace` module.
- The default converter provider is `rules`. AI providers are optional.
- UI theme: green phosphor, scanlines, line-printer motifs, Halloween touches. Always honor `prefers-reduced-motion`.
- Do not add `.kiro/` to `.gitignore`.
