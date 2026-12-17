# syntax=docker/dockerfile:1
# Multi-stage build for the Engineering Brain MCP server.
# Builder compiles TypeScript and native better-sqlite3 bindings; the runtime
# stage ships only production dependencies and runs as non-root `node`.

FROM node:22-bookworm-slim AS builder
WORKDIR /app

# Toolchain for better-sqlite3 only when a prebuilt binary is unavailable.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY evals ./evals
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    ENGINEERING_BRAIN_HOME=/data/engineering-brain
WORKDIR /app

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

RUN mkdir -p /data/engineering-brain /workspace \
  && chown -R node:node /data/engineering-brain /workspace

USER node
WORKDIR /workspace
VOLUME ["/data/engineering-brain", "/workspace"]

ENTRYPOINT ["node", "/app/dist/src/cli/index.js"]
CMD ["serve"]
