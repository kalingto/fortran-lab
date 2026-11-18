#!/bin/sh
# Starts the Fortran Lab MCP server with the project's Node version (.nvmrc), for Kiro's mcpServers.
ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 1
cd "$ROOT" || exit 1
if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' 2>/dev/null; then
  NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  export NVM_DIR
  for f in "$NVM_DIR/nvm.sh" "$(brew --prefix nvm 2>/dev/null)/nvm.sh"; do
    if [ -s "$f" ]; then
      . "$f" >/dev/null 2>&1 && nvm use --silent >/dev/null 2>&1 && break
    fi
  done
fi
exec node "$ROOT/mcp/src/server.js"
