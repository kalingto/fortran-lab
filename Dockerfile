# fortran-lab: API server + built page in one image (Node 24 LTS).
# The Fortran and Python sandboxes are separate images (sandbox/), started per run
# through the host's Docker socket. See docker-compose.yml and README "Security".

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY shared shared
COPY client client
RUN npm run -w client build

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace=server --workspace=shared --no-audit --no-fund --ignore-scripts

FROM node:24-slim
# Docker CLI only (no daemon): the server talks to the host engine through the mounted socket
COPY --from=docker:27-cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 CLIENT_DIR=/app/client/dist
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY shared shared
COPY server/package.json server/
COPY server/src server/src
COPY presets presets
COPY --from=build /app/client/dist client/dist
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server/src/index.js"]
