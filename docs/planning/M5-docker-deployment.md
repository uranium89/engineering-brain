# M5 - Docker Deployment & Containerized MCP Distribution

## 1. Milestone

- **Name:** `M5 - Docker Deployment & Containerized MCP Distribution`
- **Summary:** Enables `engineering-brain` to be built, distributed, and executed reliably as a hardened, non-root Docker container for both local `stdio` MCP clients (`docker run -i --rm`) and multi-repo CI/eval environments. Ensures persistent SQLite WAL caching, host repository volume mounts, clean `SIGINT`/`SIGTERM` shutdown, and automated container smoke tests.

## 2. Epic

- **Epic ID:** #49 (`E6`)
- **Goal and Scope:** Package the TypeScript/Node.js MCP server (including `better-sqlite3` native bindings and `web-tree-sitter` WASM grammars) into a minimal multi-stage Docker image, support container-friendly home/workspace volume configuration and graceful shutdown, add Docker client config generation to `init`, and verify the container over `stdio` JSON-RPC in CI.
- **Child Issues (Dependency Order):**
  1. #50 (`I5.1`) — Support `ENGINEERING_BRAIN_HOME`, workspace path mapping, and graceful `stdio`/SQLite shutdown
  2. #51 (`I5.2`) — Add multi-stage `Dockerfile`, `.dockerignore`, and hardened non-root runtime
  3. #52 (`I5.3`) — Add Docker MCP config output to CLI `init` and `docker-compose.yml` multi-repo setup
  4. #53 (`I5.4`) — Add container build, security hardening, and `stdio` MCP smoke tests to CI

---

## 3. Issues

### Issue #50 (`I5.1`)

**Title:** Support ENGINEERING_BRAIN_HOME and graceful SQLite shutdown for containers

**Epic:** #49 (`E6`)

## Goal

Make runtime path resolution and process lifecycle container-ready by supporting an explicit `ENGINEERING_BRAIN_HOME` environment variable (instead of assuming `~/.engineering-brain`), optional `--workspace` / `ENGINEERING_BRAIN_WORKSPACES` overrides for mounted volumes, and deterministic `SIGINT`/`SIGTERM` shutdown that checkpoints and closes the SQLite cache cleanly when a container exits.

## Read These Existing Files First

- `docs/architecture.md` (Section 3.2: Shared Incremental Cache; Section 6: Path Containment)
- `docs/planning/M1-core-mcp-and-triage.md` (Issues `#7` `I1.2`, `#8` `I1.3`, `#10` `I1.5` for storage & MCP server layout)
- `src/storage/path-guard.ts` `[CONFIRM PATH]` (important: all allowed root paths must include the configured brain home)
- `src/storage/sqlite-store.ts` `[CONFIRM PATH]`
- `src/storage/workspace-registry.ts` `[CONFIRM PATH]`
- `src/mcp/server.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Environment variable parsing and signal hooks live in Layer 3 (`src/cli/` / `src/mcp/server.ts` `[CONFIRM PATH]`) and pass resolved config values down to Layer 1 (`src/storage/`). `src/domain/` remains pure with zero `process.env` reads.
2. **Security rules:** Validate `ENGINEERING_BRAIN_HOME` through `path.resolve` and reject relative paths or filesystem root (`/`). Keep `assertPathInsideRoot` containment strictly enforced across mounted workspace roots.
3. **Data-handling rules:** On `SIGTERM` or `SIGINT` (sent by `docker stop` or MCP client disconnect), flush WAL (`PRAGMA wal_checkpoint(TRUNCATE)`) and close `SqliteCacheStore` before exiting `0`. Write all lifecycle logs strictly to `stderr` so `stdout` stays clean for MCP JSON-RPC frames.
4. **Build gates:** TypeScript `strict: true`, Biome lint/format check (`--error-on-warnings`), and Vitest suite pass with 0 warnings.

## Step-by-Step Implementation Plan

### Step 1: Container-Aware Path Config (`src/storage`)

- Update `src/storage/workspace-registry.ts` `[CONFIRM PATH]` and `src/storage/memory-repo.ts` `[CONFIRM PATH]` to accept a `brainHomeDir` parameter (defaulting to `process.env.ENGINEERING_BRAIN_HOME` if set and valid, otherwise `path.join(os.homedir(), ".engineering-brain")`).
- Add helper `resolveBrainHomeDir(env?: NodeJS.ProcessEnv): string` that rejects empty strings, relative paths, or `/` with a clear validation error.

### Step 2: SQLite WAL Checkpoint & Graceful Shutdown (`src/storage`, `src/mcp`)

- Update `SqliteCacheStore.close()` in `src/storage/sqlite-store.ts` `[CONFIRM PATH]` to run `PRAGMA wal_checkpoint(TRUNCATE)` safely before closing the database handle (ignoring no-op errors if already closed).
- Update `src/mcp/server.ts` `[CONFIRM PATH]` to register `SIGINT`, `SIGTERM`, and `stdin` `end`/`close` handlers that invoke `server.close()` and `store.close()` once (idempotent guard) before `process.exit(0)`.

### Final Step: Tests

- Create `tests/storage/brain-home-config.test.ts` `[CONFIRM PATH]` verifying `ENGINEERING_BRAIN_HOME` override, fallback to `~/.engineering-brain`, and rejection of relative or `/` home paths.
- Update `tests/storage/sqlite-store.test.ts` `[CONFIRM PATH]` verifying `close()` executes WAL checkpoint cleanly without leaving uncheckpointed `-wal` data.

## Acceptance Criteria

- [ ] Setting `ENGINEERING_BRAIN_HOME=/data/brain` redirects Global Brain storage, `workspaces.json`, and `index.sqlite` to `/data/brain`.
- [ ] Invalid `ENGINEERING_BRAIN_HOME` values (relative paths or `/`) fail fast with an explicit error on `stderr`.
- [ ] `SIGINT`, `SIGTERM`, and `stdin` EOF cleanly checkpoint SQLite WAL and exit `0` with zero `stdout` noise.
- [ ] `npm run check` (`typecheck`, `biome`, `vitest`) passes with 0 warnings.

## Metadata

- **Labels:** `area:storage`, `type:feat`, `priority:p1-must`, `size:s`, `copilot-ready`
- **Milestone:** `M5 - Docker Deployment & Containerized MCP Distribution`
- **Dependencies:** `#7` (`I1.2`), `#8` (`I1.3`), `#10` (`I1.5`)

---

### Issue #51 (`I5.2`)

**Title:** Add multi-stage Dockerfile, .dockerignore, and non-root runtime

**Epic:** #49 (`E6`)

## Goal

Create a production-ready multi-stage `Dockerfile` and `.dockerignore` that compiles TypeScript and native `better-sqlite3` bindings in a builder stage, copies compiled `dist/` plus `web-tree-sitter` WASM grammars into a minimal non-root Node 22 runtime image, and configures `/workspace` and `/data/engineering-brain` mount points.

## Read These Existing Files First

- `docs/architecture.md` (Section 5: Tech Stack & Packaging)
- `docs/planning/M1-core-mcp-and-triage.md` (Issue `#6` `I1.1` package layout)
- `package.json` `[CONFIRM PATH]`
- `tsconfig.json` `[CONFIRM PATH]`
- `src/analyzers/grammar-loader.ts` `[CONFIRM PATH]` (important: verify how `.wasm` grammar paths resolve after `npm run build`)

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** No application code changes; build packaging must preserve compiled `dist/` structure and `src/knowledge/` / `.wasm` assets required at runtime.
2. **Security rules:** Run the final container as a non-root user (`node` UID/GID `1000`), exclude `.git/`, `.env*`, tests, and local `.engineering-brain/` caches via `.dockerignore`, and never bake API keys, GitHub tokens, or user secrets into image layers.
3. **Data-handling rules:** Set `ENV ENGINEERING_BRAIN_HOME=/data/engineering-brain`, `ENV NODE_ENV=production`, `WORKDIR /workspace`, and declare `VOLUME ["/data/engineering-brain", "/workspace"]` with writable `/data/engineering-brain` ownership for the `node` user. Use `node:22-bookworm-slim` (glibc) instead of Alpine to avoid musl build fragility for `better-sqlite3` native `.node` addons.
4. **Build gates:** `docker build` succeeds cleanly with zero build warnings; image starts `node /app/dist/cli/index.js --help` as non-root user `node`.

## Step-by-Step Implementation Plan

### Step 1: Docker Ignore File (`root`)

- Create `.dockerignore` `[CONFIRM PATH]` excluding `node_modules/`, `dist/`, `.git/`, `.github/`, `coverage/`, `tests/`, `evals/`, `.engineering-brain/`, `*.log`, and `.env*`.

### Step 2: Multi-Stage Dockerfile (`root`)

- Create `Dockerfile` `[CONFIRM PATH]`:
  - **Stage 1 (`builder`, `node:22-bookworm-slim`):** Install `python3`, `make`, `g++` (needed only if `better-sqlite3` compiles from source), copy `package.json` and `package-lock.json` `[CONFIRM PATH]`, run `npm ci`, copy `tsconfig.json` and `src/`, run `npm run build`, then `npm prune --omit=dev`.
  - **Stage 2 (`runtime`, `node:22-bookworm-slim`):** Copy `/app/package.json`, `/app/node_modules`, `/app/dist` (and verify `.wasm` files from `tree-sitter-wasms` / `web-tree-sitter` exist inside `node_modules` or `dist`).
  - Create `/data/engineering-brain` and `/workspace` owned by `node:node`.
  - Switch to `USER node`, set `ENV ENGINEERING_BRAIN_HOME=/data/engineering-brain` and `WORKDIR /workspace`.
  - Set `ENTRYPOINT ["node", "/app/dist/cli/index.js"]` and `CMD ["serve"]` (exec form so `SIGTERM` reaches Node directly as PID 1).

### Step 3: Asset Verification Script (`package.json`)

- Ensure `npm run build` copies any non-TS assets (e.g., Markdown playbooks or WASM files if stored under `src/`) into `dist/` so runtime resolution works identically inside `/app/dist` and local dev.

### Final Step: Tests

- Document and verify container smoke checks:
  - `docker build -t engineering-brain:local .`
  - `docker run --rm --user 1000:1000 engineering-brain:local --help` exits `0`.
  - `docker run --rm --entrypoint id engineering-brain:local` outputs `uid=1000(node) gid=1000(node)`.
  - `docker run -i --rm -v "$PWD:/workspace:ro" engineering-brain:local serve` responds cleanly to an MCP `initialize` JSON-RPC request on `stdin`/`stdout`.

## Acceptance Criteria

- [ ] `.dockerignore` prevents `.git`, `tests/`, `evals/`, secrets, and local caches from entering the build context.
- [ ] Multi-stage `Dockerfile` builds `engineering-brain` cleanly on `node:22-bookworm-slim` without dev dependencies or build compilers in the final runtime stage.
- [ ] Container runs as non-root `node` (`UID 1000`) with `ENTRYPOINT ["node", "/app/dist/cli/index.js"]` and `ENGINEERING_BRAIN_HOME=/data/engineering-brain`.
- [ ] `npm run check` passes locally with 0 warnings and Docker smoke commands pass.

## Metadata

- **Labels:** `area:build`, `type:build`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M5 - Docker Deployment & Containerized MCP Distribution`
- **Dependencies:** `#6` (`I1.1`), #50 (`I5.1`)

---

### Issue #52 (`I5.3`)

**Title:** Add Docker MCP config to CLI init and docker-compose setup

**Epic:** #49 (`E6`)

## Goal

Update the `init` CLI command to generate ready-to-paste Docker MCP client configurations (alongside `npx`), add a `docker-compose.yml` for multi-repo mounting and offline eval runs, and write clear Docker usage documentation covering volume mounts, `UID:GID` file permissions, and hardened `docker run` flags.

## Read These Existing Files First

- `docs/architecture.md` (Section 3.2: Multi-Repo Linking; Section 5: Packaging)
- `docs/planning/M1-core-mcp-and-triage.md` (Issue `#11` `I1.6` CLI init bootstrapper)
- `src/cli/init-command.ts` `[CONFIRM PATH]`
- `src/services/init-service.ts` `[CONFIRM PATH]`
- `Dockerfile` `[CONFIRM PATH]` (Created in `I5.2`)

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Config snippet formatting belongs in `src/cli/init-command.ts` `[CONFIRM PATH]` or `src/knowledge/templates/` — do not couple `src/domain/` to Docker CLI syntax.
2. **Security rules:** Generated Docker MCP snippets must include safe defaults: `-i --rm` (interactive `stdio`, no `-t` TTY flag which corrupts JSON-RPC), `--cap-drop=ALL`, `--security-opt=no-new-privileges`, and explicit read-write vs read-only mount documentation. Never pass `--privileged` or Docker socket (`/var/run/docker.sock`) mounts.
3. **Data-handling rules:** Document `--user "$(id -u):$(id -g)"` on Linux hosts so `.engineering-brain/` files written by the container match the host user's UID/GID.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Docker Snippet Generator (`src/cli`)

- Update `src/cli/init-command.ts` `[CONFIRM PATH]` to accept `--runtime npx|docker` (default `npx`; `docker` outputs the exact MCP client JSON block):
  - `command`: `"docker"`
  - `args`: `["run", "-i", "--rm", "--cap-drop=ALL", "--security-opt=no-new-privileges", "-v", "<repo>:/workspace", "-v", "engineering-brain-data:/data/engineering-brain", "ghcr.io/uranium89/engineering-brain:latest", "serve"]`

### Step 2: Docker Compose & Documentation (`root`, `docs`)

- Create `docker-compose.yml` `[CONFIRM PATH]` defining:
  - `mcp` service (for local build/test and multi-repo volume mount examples + named volume `brain_data:/data/engineering-brain`)
  - `eval` profile service running `eval --offline` against `/app/evals` or mounted fixtures.
- Create `docs/docker.md` `[CONFIRM PATH]` documenting:
  - Single-repo `stdio` MCP client setup (Claude Code, Cursor, Codex, Antigravity)
  - Multi-repo System Workspace setup (`-v /path/to/repo-a:/repos/repo-a -v /path/to/repo-b:/repos/repo-b`) and `link-repo` inside Docker
  - Linux UID/GID permissions (`--user $(id -u):$(id -g)`) and optional read-only root filesystem (`--read-only --tmpfs /tmp`).

### Final Step: Tests

- Update `tests/cli/init-command.test.ts` `[CONFIRM PATH]` verifying `--runtime docker` outputs valid JSON containing `"-i"`, `"--rm"`, `"--cap-drop=ALL"`, and omits `"-t"` (TTY flag).

## Acceptance Criteria

- [ ] `engineering-brain init --runtime docker` prints a valid, hardened MCP client JSON configuration using `docker run -i --rm` (never `-t`).
- [ ] `docker-compose.yml` validates cleanly with `docker compose config`.
- [ ] `docs/docker.md` documents single-repo, multi-repo `link-repo`, and Linux UID/GID permission handling.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:cli`, `type:feat`, `priority:p1-must`, `size:s`, `copilot-ready`
- **Milestone:** `M5 - Docker Deployment & Containerized MCP Distribution`
- **Dependencies:** `#11` (`I1.6`), #51 (`I5.2`)

---

### Issue #53 (`I5.4`)

**Title:** Add Docker build, hardening, and MCP stdio smoke tests to CI

**Epic:** #49 (`E6`)

## Goal

Extend the GitHub Actions CI pipeline to build the Docker image on pull requests, run container smoke tests (`--help`, non-root check, read-only rootfs `--read-only --tmpfs /tmp` with mounted volume, and a live `stdio` MCP `initialize` + `brain_triage` JSON-RPC roundtrip), and optionally publish tagged multi-arch (`linux/amd64`, `linux/arm64`) images to GitHub Container Registry (`ghcr.io`) on release tags.

## Read These Existing Files First

- `SF.MD` (Branch types & `release/` human approval gate)
- `docs/planning/M4-verify-chaos-and-eval-harness.md` (Issue `#26` `I4.4` base CI workflow)
- `.github/workflows/ci.yml` `[CONFIRM PATH]`
- `Dockerfile` `[CONFIRM PATH]`
- `docs/docker.md` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** CI workflow validates the built container as a black-box MCP server over `stdio`; it does not bypass `src/mcp/` or inject test code into the production image.
2. **Security rules:** Pin all GitHub Actions (`actions/checkout@v4`, `docker/setup-buildx-action@v3`, `docker/build-push-action@v6`, `docker/login-action@v3`). PR builds must NEVER push images (`push: false`) and require minimal `contents: read` permissions; registry push (`packages: write`) runs ONLY on `v*` tags or `workflow_dispatch` per `SF.MD` release rules.
3. **Data-handling rules:** Smoke test mounts a temporary workspace + `/data/engineering-brain` with `--read-only --tmpfs /tmp --cap-drop=ALL` to prove the container works under strict container hardening.
4. **Build gates:** CI fails if Docker build produces errors, container runs as root (`uid=0`), or `stdio` MCP `initialize` + `tools/list` + `brain_triage` fails.

## Step-by-Step Implementation Plan

### Step 1: PR Docker Build & Smoke Job (`.github/workflows`)

- Update `.github/workflows/ci.yml` `[CONFIRM PATH]` adding a `docker-smoke` job on `ubuntu-latest`:
  - Build local image with `docker/build-push-action@v6` (`load: true`, `push: false`).
  - Verify `docker run --rm --entrypoint id <image>` reports non-root (`uid=1000`).
  - Pipe MCP JSON-RPC `initialize` + `notifications/initialized` + `tools/list` + `brain_triage` into `docker run -i --rm --read-only --tmpfs /tmp --cap-drop=ALL --security-opt=no-new-privileges -v "$GITHUB_WORKSPACE:/workspace:ro" -v "$RUNNER_TEMP/brain-data:/data/engineering-brain" <image> serve` and assert valid JSON-RPC responses and exit code `0`.

### Step 2: Tagged Release Publish Workflow (`.github/workflows`)

- Create `.github/workflows/docker-publish.yml` `[CONFIRM PATH]` triggered on `push: tags: ['v*.*.*']`:
  - Multi-arch build (`linux/amd64,linux/arm64`) using QEMU + Buildx.
  - Authenticate to `ghcr.io` with `GITHUB_TOKEN` (`permissions: { contents: read, packages: write }`) and push versioned + `latest` tags.

### Final Step: Tests

- Run `npm run check` locally and verify the exact `docker run -i --rm --read-only ...` JSON-RPC pipe command passes against the built image.

## Acceptance Criteria

- [ ] Every PR builds the Docker image and passes the hardened (`--read-only`, `--cap-drop=ALL`, non-root) `stdio` MCP JSON-RPC smoke test.
- [ ] PR workflows require zero registry secrets and set `push: false`.
- [ ] `docker-publish.yml` builds multi-arch (`amd64`/`arm64`) images to `ghcr.io` only on release tags (`v*.*.*`).
- [ ] `npm run check` and local Docker smoke test commands pass with 0 warnings.

## Metadata

- **Labels:** `area:ci`, `type:ci`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M5 - Docker Deployment & Containerized MCP Distribution`
- **Dependencies:** `#26` (`I4.4`), #51 (`I5.2`)
