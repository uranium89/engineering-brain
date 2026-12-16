# M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage

## 1. Milestone

- **Name:** `M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage`
- **Summary:** Ships a runnable, Zero-LLM TypeScript MCP server over `stdio` backed by a path-safe SQLite FTS5 cache and a 3-tier Markdown/YAML memory store with `draft`/`active` validation. Includes the risk-tiered workflow state machine (`brain_triage`, `brain_memory`, `brain_waiver`) and the CLI `init` bootstrapper that configures AI coding agents to consult the brain before modifying code.

## 2. Epic

- **Epic ID:** #1 (`E1`)
- **Goal and Scope:** Establish the foundational repository layout, layer-boundary enforcement, storage primitives, pure domain state machine, MCP `stdio` transport, and agent onboarding CLI so that any MCP-compatible coding agent can connect to `engineering-brain` and run risk-tiered triage and persistent memory operations.
- **Child Issues (Dependency Order):**
  1. #6 (`I1.1`) — Bootstrap TypeScript project, Biome lint/format, Vitest, and layer-boundary build gate
  2. #7 (`I1.2`) — Implement path-guard, file-lock, and SQLite FTS5 cache store
  3. #8 (`I1.3`) — Implement 3-tier Markdown/YAML memory store and workspace registry
  4. #9 (`I1.4`) — Implement pure domain risk classifier and workflow state machine
  5. #10 (`I1.5`) — Implement triage, memory, waiver services and MCP stdio server
  6. #11 (`I1.6`) — Implement CLI init bootstrapper and agent instruction snippets

---

## 3. Issues

### Issue #6 (`I1.1`)

**Title:** Bootstrap TypeScript project, Biome, Vitest, and layer-boundary gate

**Epic:** #1 (`E1`)

## Goal

Initialize the Node.js (>= 22) TypeScript package configuration, strict compiler settings, Biome linting/formatting, Vitest test runner, and an automated architectural boundary test so every subsequent issue builds on strict type safety, zero-warning checks, and enforced layer isolation.

## Read These Existing Files First

- `docs/architecture.md` (Section 2: layer boundary rules; Section 5: tech stack & packaging)
- `LICENSE` (MIT license metadata for `package.json`)
- `SF.MD` (Branch types and build-gate expectations)

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Create placeholder barrel files for `src/domain`, `src/knowledge`, `src/storage`, `src/analyzers`, `src/services`, `src/mcp`, and `src/cli`. `src/domain` must never import Node I/O, SQLite, or MCP SDK packages.
2. **Security rules:** Do not add any LLM SDK or outbound HTTP client dependencies (`openai`, `@anthropic-ai/sdk`, etc.) — this is a Zero-LLM MCP server.
3. **Data-handling rules:** Configure `.gitignore` to exclude `node_modules/`, `dist/`, coverage artifacts, and local `.engineering-brain/sessions/` ephemeral state.
4. **Build gates:** TypeScript `strict: true` and `noUncheckedIndexedAccess: true`; Biome configured with warnings treated as errors (`--error-on-warnings`); `npm run check` runs typecheck, lint/format check, and Vitest with 0 warnings.

## Step-by-Step Implementation Plan

### Step 1: Package & TypeScript Configuration (`root`)

- Create `package.json` `[CONFIRM PATH]` with `"name": "@engineering-brain/mcp"`, `"type": "module"`, `"bin": { "engineering-brain": "./dist/cli/index.js" }`, `"engines": { "node": ">=22.0.0" }`, runtime deps (`@modelcontextprotocol/sdk`, `zod`, `yaml`, `better-sqlite3`), and dev deps (`typescript`, `@types/node`, `@types/better-sqlite3`, `@biomejs/biome`, `vitest`).
- Add scripts: `build`, `typecheck`, `lint`, `format:check`, `test`, and `check` (chaining all gates).
- Create `tsconfig.json` `[CONFIRM PATH]` targeting `ES2023` / `NodeNext` with `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `outDir: "dist"`, `rootDir: "src"`.

### Step 2: Biome & Ignore Configuration (`root`)

- Create `biome.json` `[CONFIRM PATH]` enabling recommended lint rules, strict unused-variable/import errors, and consistent formatting.
- Create `.gitignore` `[CONFIRM PATH]` ignoring `node_modules/`, `dist/`, `coverage/`, `*.tsbuildinfo`, and `.engineering-brain/sessions/`.

### Step 3: Layer Skeleton & Domain Types (`src/domain`)

- Create `src/domain/types.ts` `[CONFIRM PATH]` defining foundational shared types: `RiskTier` (`0 | 1 | 2`), `WorkflowStage`, `MemoryTier` (`"builtin" | "global" | "repo"`), `MemoryStatus` (`"draft" | "active"`), and `GateResult`.
- Create minimal `index.ts` `[CONFIRM PATH]` entry stubs in `src/storage/`, `src/analyzers/`, `src/services/`, `src/mcp/`, and `src/cli/` so TypeScript compiles cleanly.

### Final Step: Tests

- Create `tests/architecture/layer-boundaries.test.ts` `[CONFIRM PATH]` that recursively scans imports in `src/` and fails if:
  - `src/domain/**` imports `node:fs`, `node:child_process`, `@modelcontextprotocol/sdk`, `better-sqlite3`, or any sibling layer.
  - `src/storage/**` or `src/analyzers/**` imports `src/services`, `src/mcp`, `src/cli`, or each other.
  - `src/services/**` imports `src/mcp` or `src/cli`.

## Acceptance Criteria

- [ ] `package.json`, `tsconfig.json`, `biome.json`, and `.gitignore` exist with Node >= 22 ESM and strict TypeScript settings.
- [ ] `src/domain/types.ts` exports `RiskTier`, `WorkflowStage`, `MemoryTier`, `MemoryStatus`, and `GateResult`.
- [ ] `tests/architecture/layer-boundaries.test.ts` detects simulated cross-layer import violations and passes on the clean repo.
- [ ] `npm run check` (`tsc --noEmit`, `biome check --error-on-warnings`, `vitest run`) passes with 0 errors and 0 warnings.

## Metadata

- **Labels:** `area:build`, `type:build`, `priority:p1-must`, `size:s`, `copilot-ready`
- **Milestone:** `M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage`
- **Dependencies:** None

---

### Issue #7 (`I1.2`)

**Title:** Implement path-guard, file-lock, and SQLite FTS5 cache store

**Epic:** #1 (`E1`)

## Goal

Build the Layer 1 storage foundation providing canonical path-containment validation (preventing directory traversal and symlink escapes), cross-process advisory file locking for concurrent `stdio` MCP instances, and a SQLite WAL + FTS5 incremental cache store.

## Read These Existing Files First

- `docs/architecture.md` (Section 3.2: Shared Incremental Cache; Section 6: Security & Reliability Guardrails)
- `src/domain/types.ts` `[CONFIRM PATH]` (Created in `I1.1`)

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Files in `src/storage/` may import only from `src/domain/` and Node built-ins / `better-sqlite3`. Must not import `src/analyzers/`, `src/services/`, `src/mcp/`, or `src/cli/`.
2. **Security rules:** `path-guard.ts` must resolve symlinks with `fs.realpathSync` (or ancestor resolution for non-existent write targets) and verify containment within authorized root directories before any disk read/write.
3. **Data-handling rules:** All SQL queries in `sqlite-store.ts` must use prepared statements with bound parameters; FTS5 search inputs must be escaped/sanitized against syntax injection; enable `PRAGMA journal_mode = WAL` and `PRAGMA busy_timeout = 5000`.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Path Containment Guard (`src/storage`)

- Create `src/storage/path-guard.ts` `[CONFIRM PATH]`.
- Export `assertPathInsideRoot(targetPath: string, allowedRoots: readonly string[]): string` returning the canonicalized absolute path or throwing `PathContainmentError`.
- Handle non-existent target files by resolving the nearest existing ancestor directory via `realpathSync` and re-attaching remaining path segments after validating no `..` traversal.

### Step 2: Cross-Process Advisory File Lock (`src/storage`)

- Create `src/storage/file-lock.ts` `[CONFIRM PATH]`.
- Export `withFileLock<T>(lockPath: string, timeoutMs: number, fn: () => Promise<T> | T): Promise<T>` using exclusive `O_CREAT | O_EXCL` lockfiles containing `{ pid, createdAt }`, stale-lock cleanup when age exceeds a safe TTL, and `finally` release.

### Step 3: SQLite FTS5 Cache Store (`src/storage`)

- Create `src/storage/sqlite-store.ts` `[CONFIRM PATH]`.
- Export class `SqliteCacheStore` managing `~/.engineering-brain/workspaces/<workspaceHash>/index.sqlite` (path overrideable for tests):
  - `open(dbPath: string): void`, `close(): void`
  - Schema migrations table + tables: `indexed_files(repo_id, file_path, sha256, mtime_ms, language, updated_at)`, `symbols(repo_id, file_path, name, kind, line, signature)`, `edges(from_repo, from_file, to_target, edge_kind)`, and FTS5 virtual table `memory_fts(id, tier, title, body, tags)`.
  - Methods: `upsertIndexedFile(...)`, `getIndexedFile(...)`, `upsertMemoryIndex(...)`, `searchMemory(query: string, limit?: number)`.

### Final Step: Tests

- Create `tests/storage/path-guard.test.ts` `[CONFIRM PATH]` testing `..` traversal rejection, symlink escape rejection, and valid non-existent nested file creation paths.
- Create `tests/storage/file-lock.test.ts` `[CONFIRM PATH]` testing mutual exclusion under concurrent async promises and stale lock recovery.
- Create `tests/storage/sqlite-store.test.ts` `[CONFIRM PATH]` testing WAL mode, parameterized upserts, and FTS5 search including punctuation/operator characters.

## Acceptance Criteria

- [ ] `assertPathInsideRoot` blocks relative `../` escapes and symlink targets pointing outside allowed workspace roots.
- [ ] `withFileLock` serializes concurrent writers cleanly and cleans up stale locks.
- [ ] `SqliteCacheStore` initializes schema idempotently in WAL mode and safely executes sanitized FTS5 searches.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:storage`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage`
- **Dependencies:** #6 (`I1.1`)

---

### Issue #8 (`I1.3`)

**Title:** Implement 3-tier Markdown/YAML memory store and workspace registry

**Epic:** #1 (`E1`)

## Goal

Implement the persistent 3-tier knowledge repository (Built-in read-only playbooks, Global User Brain `~/.engineering-brain/`, and Repo Brain `.engineering-brain/`) plus the Workspace Registry that tracks single-repo and multi-repo system configurations, enforcing `draft` -> `active` memory promotion rules.

## Read These Existing Files First

- `docs/architecture.md` (Section 3.1: Three-Tier Knowledge Model & Draft/Active Promotion Rule)
- `src/domain/types.ts` `[CONFIRM PATH]`
- `src/storage/path-guard.ts` `[CONFIRM PATH]` (important: all disk I/O must pass through `assertPathInsideRoot`)
- `src/storage/sqlite-store.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Lives in `src/storage/`; may depend on `src/domain/` and sibling `src/storage/` helpers. Must not import `src/services/`, `src/mcp/`, or `src/cli/`.
2. **Security rules:** Never store environment variables, credentials, or auth tokens inside `config.yaml` or memory entries. Reject entries whose file references escape workspace roots.
3. **Data-handling rules:** Every agent-proposed ADR or invariant/lesson-learned must be written with `status: draft`. Promotion to `active` requires explicit validation (non-empty rationale, no duplicate/conflicting ID, valid referenced repo paths).
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Memory Entry & Config Schemas (`src/domain`)

- Create `src/domain/memory-schemas.ts` `[CONFIRM PATH]` using `zod` schemas for:
  - `ProjectConfig` (`version`, `systemName`, `repos`, `riskOverrides`, `boundaryRules`)
  - `MemoryDocument` (`id`, `kind: "adr" | "invariant" | "lesson"`, `status: "draft" | "active"`, `tier`, `title`, `createdAt`, `referencedPaths`, `body`, `tags`)
  - `SessionReceipt` (workflow run state persisted per session).

### Step 2: 3-Tier Memory Repository (`src/storage`)

- Create `src/storage/memory-repo.ts` `[CONFIRM PATH]` exporting `MemoryRepository`:
  - `initRepoBrain(repoRoot: string, config: ProjectConfig): Promise<void>` creating `.engineering-brain/{config.yaml,topology.yaml,adrs/,invariants/,specs/,sessions/}`.
  - `writeDraftEntry(tier: "global" | "repo", doc: MemoryDocument): Promise<string>` (forces `status = "draft"`, formats YAML frontmatter + Markdown, indexes into `SqliteCacheStore` FTS5).
  - `promoteEntry(tier: "global" | "repo", id: string, approver: string): Promise<MemoryDocument>` (validates referenced paths exist inside repo/workspace, checks no conflicting active ID, updates frontmatter to `active`).
  - `listEntries(filter?: { tier?: MemoryTier; kind?: string; status?: MemoryStatus }): Promise<MemoryDocument[]>`.

### Step 3: Workspace Registry (`src/storage`)

- Create `src/storage/workspace-registry.ts` `[CONFIRM PATH]` managing `~/.engineering-brain/workspaces.json`:
  - `registerWorkspace(systemName: string, repoPaths: string[]): Promise<WorkspaceRecord>`
  - `resolveWorkspaceForPath(cwd: string): Promise<WorkspaceRecord | null>`
  - Computes deterministic `workspaceHash` (SHA-256 prefix of sorted canonical repo paths).

### Final Step: Tests

- Create `tests/storage/memory-repo.test.ts` `[CONFIRM PATH]` using temp directories to test `initRepoBrain`, forced `draft` creation, rejection of `promoteEntry` when `referencedPaths` contains nonexistent files, successful promotion, and FTS5 sync.
- Create `tests/storage/workspace-registry.test.ts` `[CONFIRM PATH]` verifying multi-repo registration and `resolveWorkspaceForPath` matching nested subdirectories.

## Acceptance Criteria

- [ ] `MemoryRepository` writes deterministic YAML-frontmatter Markdown files under `.engineering-brain/` and `~/.engineering-brain/` guarded by `assertPathInsideRoot`.
- [ ] Entries created via `writeDraftEntry` are always `draft` regardless of input; `promoteEntry` validates paths before switching to `active`.
- [ ] `WorkspaceRegistry` resolves any subdirectory inside a registered repo back to its `WorkspaceRecord` and `workspaceHash`.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:storage`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage`
- **Dependencies:** #7 (`I1.2`)

---

### Issue #9 (`I1.4`)

**Title:** Implement pure domain risk classifier and workflow state machine

**Epic:** #1 (`E1`)

## Goal

Build the pure domain cognitive-scaffolding engine that classifies every incoming engineering task into **Risk Tier 0, 1, or 2** and enforces valid stage transitions and mandatory hard gates so an ordinary model cannot jump straight to completion without clearing required checks.

## Read These Existing Files First

- `docs/architecture.md` (Section 1: Risk-Tiered Enforcement; Section 2: Layer 0 rules)
- `src/domain/types.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Zero Node built-ins (`node:fs`, etc.) or external I/O in `src/domain/workflow/**`. Pure functions + `zod` only.
2. **Security rules:** Waivers must require explicit `reason`, `scope`, and `expiresAfterStage` so bypassing a gate leaves a structured audit record and never disables verification permanently.
3. **Data-handling rules:** Unknown or ambiguous signals default upward to a higher Risk Tier (fail-safe escalation: default Tier 1 or Tier 2 when distributed keywords/contracts appear).
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Risk Classifier (`src/domain/workflow`)

- Create `src/domain/workflow/risk-classifier.ts` `[CONFIRM PATH]`.
- Export `classifyTaskRisk(input: TriageInput): RiskClassification`:
  - Inputs: `summary`, `touchedPaths: string[]`, `affectsContracts: boolean`, `affectsDatabaseSchema: boolean`, `affectsConcurrencyOrState: boolean`, `crossesServiceBoundary: boolean`, `affectsInfra: boolean`.
  - Tier 0 (Trivial): isolated docs/comments/tests/typos, `<= 2` local files, none of the distributed flags true.
  - Tier 1 (Service-Local): single service logic/refactor without contract, schema evolution, infra, or cross-service distributed state.
  - Tier 2 (Cross-Service / Distributed): any contract/schema/concurrency/cross-service/infra flag OR keywords matching distributed concerns (`kafka`, `outbox`, `saga`, `migration`, `proto`, `lock`, `shard`, `retry`, `idempoten*`, `payment`, `ledger`).
  - Returns `{ tier, reasons, requiredGates, nextStepInstruction }`.

### Step 2: Workflow State Machine (`src/domain/workflow`)

- Create `src/domain/workflow/state-machine.ts` `[CONFIRM PATH]`.
- Define ordered stages: `TRIAGE` -> `TOPOLOGY` -> `ARCHITECT` -> `FMEA` -> `SPEC` -> `IMPLEMENT` -> `BOUNDARY_CONTRACT` -> `VERIFY` -> `DONE`.
- Define required stages per `RiskTier`:
  - Tier 0: `TRIAGE` -> `IMPLEMENT` -> `VERIFY` -> `DONE`
  - Tier 1: `TRIAGE` -> `TOPOLOGY` -> `IMPLEMENT` -> `BOUNDARY_CONTRACT` -> `VERIFY` -> `DONE`
  - Tier 2: all stages mandatory unless an explicit `WaiverRecord` covers a specific non-verify gate.
- Export `createSessionState(...)`, `recordGateOutcome(...)`, `applyWaiver(...)`, and `canAdvanceTo(state, targetStage): TransitionCheckResult` returning `{ allowed: boolean, missingGates: string[], remediation: string }`.

### Final Step: Tests

- Create `tests/domain/workflow/risk-classifier.test.ts` `[CONFIRM PATH]` testing Tier 0, Tier 1, Tier 2 triggers, keyword escalation, and ambiguous-input fail-safe behavior.
- Create `tests/domain/workflow/state-machine.test.ts` `[CONFIRM PATH]` testing forbidden stage skips (e.g., Tier 2 jumping `TRIAGE` -> `VERIFY`), gate failure blocking, and scoped waiver unblocking.

## Acceptance Criteria

- [ ] `classifyTaskRisk` deterministically maps trivial, service-local, and distributed/cross-service inputs to Tiers 0, 1, and 2 with clear explanations.
- [ ] `canAdvanceTo` blocks skipping mandatory gates for Tier 1 and Tier 2 sessions and returns actionable remediation guidance.
- [ ] Waiver records are scoped to a single gate and recorded in session audit state.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:domain`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage`
- **Dependencies:** #6 (`I1.1`)

---

### Issue #10 (`I1.5`)

**Title:** Implement triage, memory, waiver services and MCP stdio server

**Epic:** #1 (`E1`)

## Goal

Wire Layer 2 application services (`triage-service`, `memory-service`, `waiver-service`) and the Layer 3 MCP `stdio` server exposing `brain_triage`, `brain_memory`, and `brain_waiver` so any MCP coding client can connect, start a workflow session, search/propose project memory, and manage waivers.

## Read These Existing Files First

- `docs/architecture.md` (Section 2: Layer 2 & Layer 3 boundaries; Section 5: MCP SDK)
- `src/domain/workflow/risk-classifier.ts` `[CONFIRM PATH]`
- `src/domain/workflow/state-machine.ts` `[CONFIRM PATH]`
- `src/storage/memory-repo.ts` `[CONFIRM PATH]`
- `src/storage/workspace-registry.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** `src/services/**` orchestrates `domain` and `storage`; `src/mcp/**` only validates MCP JSON payloads with `zod`, delegates to `src/services/**`, and formats MCP text/structured responses.
2. **Security rules:** Validate all workspace path inputs through `WorkspaceRegistry` + `assertPathInsideRoot`; never execute shell commands or expose stack traces with sensitive host paths beyond workspace roots.
3. **Data-handling rules:** Every tool returns compact, structured JSON + concise human-readable action steps optimized for ordinary/mid-tier models (no bloated raw dumps).
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Layer 2 Application Services (`src/services`)

- Create `src/services/session-store.ts` `[CONFIRM PATH]` persisting `WorkflowSession` JSON files under `.engineering-brain/sessions/<sessionId>.json` using `withFileLock` and `assertPathInsideRoot`.
- Create `src/services/triage-service.ts` `[CONFIRM PATH]` exporting `TriageService.runTriage(input)` returning `{ sessionId, riskTier, requiredGates, activeInvariantsSummary, nextToolToCall }`.
- Create `src/services/memory-service.ts` `[CONFIRM PATH]` exporting `MemoryService` (`search`, `proposeDraft`, `promote`, `list`).
- Create `src/services/waiver-service.ts` `[CONFIRM PATH]` exporting `WaiverService.grantWaiver(input)` validating non-empty reason (min 15 chars) and disallowing waivers on `VERIFY` when build/test failures exist.

### Step 2: MCP Tool Registrations & Stdio Server (`src/mcp`)

- Create `src/mcp/tools/triage-tool.ts` `[CONFIRM PATH]` registering `brain_triage`.
- Create `src/mcp/tools/memory-tool.ts` `[CONFIRM PATH]` registering `brain_memory` (`action: "search" | "propose" | "list" | "promote"`).
- Create `src/mcp/tools/waiver-tool.ts` `[CONFIRM PATH]` registering `brain_waiver`.
- Create `src/mcp/server.ts` `[CONFIRM PATH]` creating `McpServer` (`@modelcontextprotocol/sdk`), attaching tools, and starting `StdioServerTransport` without polluting `stdout` with logs (all diagnostic logs to `stderr`).

### Final Step: Tests

- Create `tests/mcp/server-smoke.test.ts` `[CONFIRM PATH]` using MCP SDK in-memory/client-server transport to invoke `listTools`, call `brain_triage` (verifying Tier 2 classification & session persistence), `brain_memory` (propose `draft` + FTS search), and `brain_waiver`.

## Acceptance Criteria

- [ ] `McpServer` starts cleanly over `stdio`, writes zero non-protocol output to `stdout`, and registers `brain_triage`, `brain_memory`, and `brain_waiver`.
- [ ] `brain_triage` creates a persistent session and surfaces relevant active invariants matching the task summary/paths.
- [ ] `brain_memory` creates `draft` entries only and finds indexed entries via SQLite FTS5.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:mcp`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage`
- **Dependencies:** #8 (`I1.3`), #9 (`I1.4`)

---

### Issue #11 (`I1.6`)

**Title:** Implement CLI init bootstrapper and agent instruction snippets

**Epic:** #1 (`E1`)

## Goal

Build the CLI entrypoint (`serve` and `init` commands) so developers can run the MCP server via `npx` and initialize `.engineering-brain/` plus non-destructive instruction snippets in `AGENTS.md`, `CLAUDE.md`, `.cursorrules`, and `.github/copilot-instructions.md` that compel any coding agent to call `brain_triage` first.

## Read These Existing Files First

- `docs/architecture.md` (Section 3.1 & Section 5)
- `src/mcp/server.ts` `[CONFIRM PATH]`
- `src/storage/memory-repo.ts` `[CONFIRM PATH]`
- `src/storage/workspace-registry.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** `src/cli/` is a thin Layer 3 adapter; it delegates repo initialization and registration to `src/services/` / `src/mcp/`.
2. **Security rules:** `init` must never overwrite existing user instructions in `AGENTS.md` or `CLAUDE.md` — it must idempotently insert/update only a delimited marker block (`<!-- engineering-brain:start --> ... <!-- engineering-brain:end -->`).
3. **Data-handling rules:** Detect project languages/contract files passively by file extension without executing any repo scripts. Print exact MCP client JSON snippet (`command: "npx"`, `args: ["-y", "@engineering-brain/mcp", "serve"]`) to terminal.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Agent Snippet Templates (`src/knowledge`)

- Create `src/knowledge/templates/agent-bootstrap.ts` `[CONFIRM PATH]` containing the concise, model-agnostic instruction block mandating `brain_triage` before edits, obeying `BLOCKED` gate outputs, and running `brain_verify_gate` before claiming completion.

### Step 2: Init Service & CLI Entrypoint (`src/services`, `src/cli`)

- Create `src/services/init-service.ts` `[CONFIRM PATH]` exporting `InitService.initializeRepo(options: { repoRoot: string; systemName?: string; agentTargets: AgentTarget[] })`:
  - Initializes `.engineering-brain/` and registers workspace in `WorkspaceRegistry`.
  - Idempotently injects/updates delimited instruction blocks into selected target files (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/engineering-brain.mdc`, `.github/copilot-instructions.md`).
- Create `src/cli/init-command.ts` `[CONFIRM PATH]` parsing CLI flags (`--repo`, `--system`, `--agents all|claude|cursor|copilot|agents-md`).
- Create `src/cli/index.ts` `[CONFIRM PATH]` with `#!/usr/bin/env node` dispatching `serve` (default), `init`, and `--help` / `--version`.

### Final Step: Tests

- Create `tests/cli/init-command.test.ts` `[CONFIRM PATH]` verifying `.engineering-brain/` creation, idempotent repeated runs (no duplicate blocks), and preservation of pre-existing custom instructions in `CLAUDE.md` and `AGENTS.md`.

## Acceptance Criteria

- [ ] `engineering-brain init` creates `.engineering-brain/`, registers the workspace, and prints the ready-to-paste MCP client configuration.
- [ ] Running `init` twice updates only the `<!-- engineering-brain:start/end -->` block without duplicating content or erasing existing instructions.
- [ ] `engineering-brain serve` launches the `stdio` MCP server cleanly.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:cli`, `type:feat`, `priority:p1-must`, `size:s`, `copilot-ready`
- **Milestone:** `M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage`
- **Dependencies:** #10 (`I1.5`)
