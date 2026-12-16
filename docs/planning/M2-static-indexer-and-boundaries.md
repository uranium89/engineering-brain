# M2 - Polyglot Static Indexer, Multi-Repo Topology & Boundary Guardrails

## 1. Milestone

- **Name:** `M2 - Polyglot Static Indexer, Multi-Repo Topology & Boundary Guardrails`
- **Summary:** Ships an incremental, cross-platform `web-tree-sitter` WASM AST indexer covering Go, TypeScript/JS, Python, Rust, Java, and C#, alongside an infrastructure scanner and cross-repo system linker. Delivers `brain_topology` (downstream blast-radius analysis) and `brain_boundary_check` (architectural layer and cycle enforcement) so ordinary models stop breaking boundaries or missing cross-service impacts.

## 2. Epic

- **Epic ID:** #2 (`E2`)
- **Goal and Scope:** Replace guesswork about repository structure with deterministic static analysis across polyglot monorepos and multi-repo microservice systems, persisting symbol and dependency graphs in SQLite and exposing blast-radius and boundary-check MCP tools.
- **Child Issues (Dependency Order):**
  1. #12 (`I2.1`) — Build `web-tree-sitter` WASM grammar loader and incremental file-hash indexer
  2. #13 (`I2.2`) — Implement polyglot import and symbol extractors (Go, TS/JS, Python, Rust, Java, C#)
  3. #14 (`I2.3`) — Implement infra topology scanner and cross-repo workspace linker
  4. #15 (`I2.4`) — Implement `brain_topology` service and blast-radius tool
  5. #16 (`I2.5`) — Implement declarative boundary evaluator and `brain_boundary_check`

---

## 3. Issues

### Issue #12 (`I2.1`)

**Title:** Build web-tree-sitter WASM loader and incremental file-hash indexer

**Epic:** #2 (`E2`)

## Goal

Set up the `web-tree-sitter` WASM runtime and an incremental file walker/indexer that computes SHA-256 + `mtime_ms` deltas against `SqliteCacheStore` so large monorepos only re-parse modified files and never execute untrusted code.

## Read These Existing Files First

- `docs/architecture.md` (Section 3.2: Shared Incremental Cache; Section 6: Untrusted Repo Safety)
- `src/storage/path-guard.ts` `[CONFIRM PATH]`
- `src/storage/sqlite-store.ts` `[CONFIRM PATH]`
- `src/storage/file-lock.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** `src/analyzers/**` may import only from `src/domain/**` and `web-tree-sitter` / WASM assets. It receives file lists/contents or storage writer callbacks without importing `src/services/**` or `src/mcp/**`.
2. **Security rules:** Respect `.gitignore` and skip `node_modules`, `.git`, `dist`, `target`, `vendor`, and files > 1 MB (configurable cap) to prevent DoS on binary/generated blobs. Never follow symlinks escaping repo root (`assertPathInsideRoot`).
3. **Data-handling rules:** Acquire `withFileLock` around batch SQLite write transactions; clean up deleted files from `indexed_files`, `symbols`, and `edges` tables.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: WASM Grammar Loader (`src/analyzers`)

- Add `web-tree-sitter` and packaged WASM grammars (`tree-sitter-wasms` or pinned `.wasm` assets) to `package.json` `[CONFIRM PATH]`.
- Create `src/analyzers/grammar-loader.ts` `[CONFIRM PATH]` lazily initializing `Parser.init()` once per process and caching loaded `Language` instances by extension (`go`, `ts`, `tsx`, `js`, `py`, `rs`, `java`, `cs`).

### Step 2: Incremental Repo Indexer (`src/analyzers`)

- Create `src/analyzers/ast-indexer.ts` `[CONFIRM PATH]`.
- Export `IncrementalIndexer`:
  - `walkRepoFiles(repoRoot: string): Promise<string[]>` honoring `.gitignore` and ignore rules.
  - `indexRepository(repoId: string, repoRoot: string, store: SqliteCacheStore, extractors: ExtractorRegistry): Promise<IndexStats>`
  - Computes `mtime_ms` fast-check and `sha256` content check; skips unchanged files; removes stale DB rows for deleted files; runs extraction in bounded chunks.

### Final Step: Tests

- Create `tests/analyzers/ast-indexer.test.ts` `[CONFIRM PATH]` verifying:
  - First run indexes all fixture files; second run parses `0` files when unchanged.
  - Editing 1 file re-parses only that file; deleting 1 file prunes its `symbols` and `edges`.
  - Files exceeding size limit and symlinks outside repo root are skipped safely.

## Acceptance Criteria

- [ ] `GrammarLoader` initializes `web-tree-sitter` WASM without requiring a C++ compiler on the host.
- [ ] `IncrementalIndexer` achieves zero re-parses on unchanged runs and cleans up deleted file records.
- [ ] Path containment and `.gitignore` / large-file guards prevent traversal and generated-code bloat.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:analyzers`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M2 - Polyglot Static Indexer, Multi-Repo Topology & Boundary Guardrails`
- **Dependencies:** #7 (`I1.2`)

---

### Issue #13 (`I2.2`)

**Title:** Implement polyglot import and symbol extractors

**Epic:** #2 (`E2`)

## Goal

Implement language-specific Tree-sitter extractors for **Go, TypeScript/JS, Python, Rust, Java, and C#** that extract exported symbols, module/package declarations, and import/dependency edges into a unified domain graph model.

## Read These Existing Files First

- `docs/architecture.md` (Section 5: Polyglot Distributed Core)
- `src/domain/types.ts` `[CONFIRM PATH]`
- `src/analyzers/grammar-loader.ts` `[CONFIRM PATH]`
- `src/analyzers/ast-indexer.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Define the uniform `LanguageExtractor` interface and `ExtractedSymbol` / `ExtractedEdge` types in `src/domain/architecture/graph-types.ts` `[CONFIRM PATH]`; implement parsers in `src/analyzers/language-extractors/`.
2. **Security rules:** Parse source text purely in memory via Tree-sitter; never invoke `go list`, `tsc`, `cargo metadata`, or `dotnet` inside untrusted repositories.
3. **Data-handling rules:** Handle syntax errors in half-written files gracefully (Tree-sitter partial trees must never crash the indexer; record partial matches and flag `parseWarnings`).
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Unified Graph Types (`src/domain`)

- Create `src/domain/architecture/graph-types.ts` `[CONFIRM PATH]` defining `LanguageId`, `ExtractedSymbol` (`name`, `kind: "function" | "class" | "interface" | "struct" | "type" | "endpoint"`, `exported`, `line`, `signature`), `ExtractedEdge` (`fromFile`, `rawTarget`, `resolvedTarget?`, `edgeKind: "import" | "rpc_call" | "event_pub" | "event_sub"`), and `LanguageExtractor`.

### Step 2: Language Extractors (`src/analyzers/language-extractors`)

- Create `src/analyzers/language-extractors/typescript.ts` `[CONFIRM PATH]` (ESM `import`/`export`, CommonJS `require`, TS `interface`/`type`/`class`/`function`).
- Create `src/analyzers/language-extractors/go.ts` `[CONFIRM PATH]` (`package`, `import`, exported capitalized `func`/`type`/`struct`/`interface`).
- Create `src/analyzers/language-extractors/python.ts` `[CONFIRM PATH]` (`import`, `from ... import`, top-level `def`/`class`).
- Create `src/analyzers/language-extractors/rust.ts` `[CONFIRM PATH]` (`use`, `mod`, `pub fn`/`pub struct`/`pub trait`/`pub enum`).
- Create `src/analyzers/language-extractors/jvm-dotnet.ts` `[CONFIRM PATH]` handling Java (`package`, `import`, `public class/interface/record`) and C# (`namespace`, `using`, `public class/interface/record`).
- Create `src/analyzers/language-extractors/registry.ts` `[CONFIRM PATH]` mapping file extensions to extractors.

### Final Step: Tests

- Create `tests/analyzers/polyglot-extractors.test.ts` `[CONFIRM PATH]` with realistic code snippets for all 6 languages plus malformed/incomplete syntax recovery tests.

## Acceptance Criteria

- [ ] All 6 language groups (TS/JS, Go, Python, Rust, Java, C#) extract symbols and import edges into the shared domain format.
- [ ] Files with syntax errors yield partial extraction results and a warning instead of throwing exceptions.
- [ ] No external language compiler/CLI is spawned during extraction.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:analyzers`, `type:feat`, `priority:p1-must`, `size:l`, `copilot-ready`
- **Milestone:** `M2 - Polyglot Static Indexer, Multi-Repo Topology & Boundary Guardrails`
- **Dependencies:** #12 (`I2.1`)

---

### Issue #14 (`I2.3`)

**Title:** Implement infra topology scanner and cross-repo workspace linker

**Epic:** #2 (`E2`)

## Goal

Scan infrastructure manifests (`Dockerfile`, `docker-compose.yml`, Kubernetes/Helm YAML, and `.tf` Terraform files) to discover service names, exposed ports, queues/topics, and databases, and implement `link-repo` to unite multiple microservice repositories into one System Workspace.

## Read These Existing Files First

- `docs/architecture.md` (Section 3.2: Multi-Repo Linking)
- `src/storage/workspace-registry.ts` `[CONFIRM PATH]`
- `src/analyzers/ast-indexer.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Static manifest parsing lives in `src/analyzers/infra/`; workspace linking orchestration lives in `src/services/`; CLI subcommand in `src/cli/`.
2. **Security rules:** Never run `helm template` or `terraform plan` on user repos; parse YAML/HCL statically and ignore secret values (e.g., `env.value`, `secretKeyRef` values) — record only structural service/topic/resource names.
3. **Data-handling rules:** Handle multi-document YAML (`---`) and invalid template placeholders (`{{ ... }}` in Helm) safely without crashing.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Static Infra Scanner (`src/analyzers/infra`)

- Create `src/analyzers/infra/infra-scanner.ts` `[CONFIRM PATH]` exporting `scanInfraFiles(repoRoot: string, files: string[]): Promise<InfraTopologyFragment>`:
  - `Dockerfile`: base image, `EXPOSE` ports, `ENTRYPOINT`/`CMD` hints.
  - `docker-compose*.yml` & Kubernetes manifests (`Deployment`, `Service`, `Ingress`, `CronJob`, Kafka/Strimzi `KafkaTopic`): service names, ports, internal service URLs (`http://order-service:8080`).
  - Terraform (`*.tf`): regex/block extraction for `resource` / `module` declarations (databases, queues/topics, buckets, clusters).

### Step 2: Cross-Repo System Linker (`src/services`, `src/cli`)

- Create `src/services/repo-linker-service.ts` `[CONFIRM PATH]` adding `linkRepos(systemName: string, repoPaths: string[])` which validates all roots via `assertPathInsideRoot`, updates `WorkspaceRegistry`, and triggers indexing across linked repos into the shared System Workspace SQLite DB.
- Update `src/cli/index.ts` `[CONFIRM PATH]` adding `engineering-brain link-repo <system-name> <repo-path...>`.

### Final Step: Tests

- Create `tests/analyzers/infra-scanner.test.ts` `[CONFIRM PATH]` with sample Dockerfile, K8s Deployment+Service, Helm template with `{{ .Values }}`, and Terraform SNS/SQS/RDS blocks.
- Create `tests/services/repo-linker.test.ts` `[CONFIRM PATH]` testing two separate temp git repos linked into one System Workspace.

## Acceptance Criteria

- [ ] `scanInfraFiles` extracts services, ports, and infra resources from Dockerfile, K8s/Helm, Compose, and Terraform without executing external binaries.
- [ ] Sensitive env values/secrets are never persisted into topology output.
- [ ] `engineering-brain link-repo` binds multiple repositories into one shared `workspaceHash` index.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:analyzers`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M2 - Polyglot Static Indexer, Multi-Repo Topology & Boundary Guardrails`
- **Dependencies:** #8 (`I1.3`), #12 (`I2.1`)

---

### Issue #15 (`I2.4`)

**Title:** Implement brain_topology service and blast-radius tool

**Epic:** #2 (`E2`)

## Goal

Implement pure domain graph traversal (Tarjan strongly-connected components + BFS downstream/upstream blast radius) and the `brain_topology` MCP tool so any coding agent can query exact real file paths, callers, callees, and cross-service impact before editing code, advancing the `TOPOLOGY` workflow stage.

## Read These Existing Files First

- `docs/architecture.md` (Section 4: Architecture Boundary & Blast Radius)
- `src/domain/workflow/state-machine.ts` `[CONFIRM PATH]`
- `src/domain/architecture/graph-types.ts` `[CONFIRM PATH]`
- `src/storage/sqlite-store.ts` `[CONFIRM PATH]`
- `src/mcp/server.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Graph algorithms (BFS blast radius, cycle detection) live in `src/domain/architecture/blast-radius.ts` `[CONFIRM PATH]`; SQLite queries and incremental index refresh live in `src/services/topology-service.ts` `[CONFIRM PATH]`.
2. **Security rules:** Enforce workspace path containment on all `targetPaths` inputs; cap returned blast-radius nodes (e.g., max 100 items + summary counts) so massive monorepos do not overflow a small model's context window.
3. **Data-handling rules:** Auto-refresh stale/changed files incrementally before answering `brain_topology` so agents never make decisions on outdated graphs.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Pure Blast-Radius Graph Engine (`src/domain/architecture`)

- Create `src/domain/architecture/blast-radius.ts` `[CONFIRM PATH]`:
  - `computeBlastRadius(edges: GraphEdge[], seedNodes: string[], maxDepth?: number): BlastRadiusReport` returning direct dependents, transitive dependents, affected services/repos, and severity score.
  - `findDependencyCycles(edges: GraphEdge[]): string[][]` using Tarjan's SCC algorithm.

### Step 2: Topology Service & MCP Tool (`src/services`, `src/mcp`)

- Create `src/services/topology-service.ts` `[CONFIRM PATH]` combining SQLite `edges` + `symbols` + `.engineering-brain/topology.yaml` + `InfraTopologyFragment` to answer queries (`overview`, `impact`, `symbol_search`, `cycles`) and record `TOPOLOGY` gate completion on the active `WorkflowSession`.
- Create `src/mcp/tools/topology-tool.ts` `[CONFIRM PATH]` registering `brain_topology` on `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/domain/architecture/blast-radius.test.ts` `[CONFIRM PATH]` testing multi-hop cross-repo blast radius, depth caps, and cycle detection.
- Create `tests/services/topology-service.test.ts` `[CONFIRM PATH]` verifying incremental refresh + `brain_topology` session advancement.

## Acceptance Criteria

- [ ] `brain_topology` refreshes changed files incrementally, computes direct + transitive downstream blast radius across linked repos, and caps output size cleanly.
- [ ] `findDependencyCycles` accurately detects 2-node and N-node import/service cycles.
- [ ] Running `brain_topology` with a `sessionId` marks the `TOPOLOGY` stage completed in the session state machine.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:architecture`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M2 - Polyglot Static Indexer, Multi-Repo Topology & Boundary Guardrails`
- **Dependencies:** #10 (`I1.5`), #13 (`I2.2`), #14 (`I2.3`)

---

### Issue #16 (`I2.5`)

**Title:** Implement declarative boundary evaluator and brain_boundary_check

**Epic:** #2 (`E2`)

## Goal

Build a declarative architectural rule engine (supporting `forbid`, `allow_only`, `no_cycles`, and `single_writer` data-ownership rules defined in `.engineering-brain/config.yaml`) and expose `brain_boundary_check` so agents get instant, deterministic violations whenever code breaks layer or service isolation.

## Read These Existing Files First

- `docs/architecture.md` (Section 2: Strict Layer Boundary Rules; Section 4)
- `src/domain/memory-schemas.ts` `[CONFIRM PATH]`
- `src/domain/architecture/blast-radius.ts` `[CONFIRM PATH]`
- `src/mcp/server.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Pure rule evaluation lives in `src/domain/architecture/boundary-evaluator.ts` `[CONFIRM PATH]`; service wiring lives in `src/services/boundary-service.ts` `[CONFIRM PATH]`.
2. **Security rules:** Glob/pattern matching must use safe linear-time matching (avoid catastrophic ReDoS regexes on user-supplied patterns).
3. **Data-handling rules:** Every violation report must include `{ ruleId, severity, sourceFile, targetFile, explanation, suggestedFix }` so a weaker model knows exactly how to fix the architectural breach.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Declarative Boundary Rule Evaluator (`src/domain/architecture`)

- Create `src/domain/architecture/boundary-evaluator.ts` `[CONFIRM PATH]`:
  - Rule schema (`zod`):
    - `forbid`: `{ fromGlob, toGlob, reason }` (e.g., `src/domain/**` -> `src/storage/**`)
    - `allow_only`: `{ fromGlob, allowedToGlobs, reason }`
    - `no_cycles`: `{ scopeGlob }`
    - `single_writer`: `{ resourceName, ownerService, writePatterns }` (flags if a non-owner service writes to another service's owned DB table/topic).
  - Export `evaluateBoundaries(rules, edges, topology): BoundaryCheckResult`.

### Step 2: Boundary Service & MCP Tool (`src/services`, `src/mcp`)

- Create `src/services/boundary-service.ts` `[CONFIRM PATH]` loading rules from `config.yaml` + built-in default hygiene rules, refreshing changed files, running `evaluateBoundaries`, and recording `BOUNDARY_CONTRACT` boundary status on the `WorkflowSession`.
- Create `src/mcp/tools/boundary-tool.ts` `[CONFIRM PATH]` registering `brain_boundary_check` on `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/domain/architecture/boundary-evaluator.test.ts` `[CONFIRM PATH]` testing `forbid`, `allow_only`, `no_cycles`, and `single_writer` violations plus ReDoS-safe pattern validation.
- Create `tests/services/boundary-service.test.ts` `[CONFIRM PATH]` running `brain_boundary_check` against a fixture repo containing a deliberate layer violation and verifying `BLOCKED` status with remediation hints.

## Acceptance Criteria

- [ ] `evaluateBoundaries` supports `forbid`, `allow_only`, `no_cycles`, and `single_writer` rules with exact file-level violation reports.
- [ ] `brain_boundary_check` returns `PASS` or `BLOCKED` with actionable remediation steps and updates session state.
- [ ] Pattern matching is protected against ReDoS and path traversal.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:architecture`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M2 - Polyglot Static Indexer, Multi-Repo Topology & Boundary Guardrails`
- **Dependencies:** #10 (`I1.5`), #13 (`I2.2`)
