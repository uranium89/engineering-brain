# Engineering Brain MCP — System Architecture

> **Status:** Approved Design Blueprint  
> **License:** MIT  
> **Primary Goal:** Provide a deterministic, Zero-LLM Model Context Protocol (MCP) server that equips any ordinary coding model (Claude, GPT, Gemini, local models) with the workflow discipline, codebase awareness, distributed-systems rigor, and persistent architectural memory of a Principal Distributed Systems Engineer.

---

## 1. Core Philosophy & Design Constraints

1. **Zero-LLM Core:** The MCP server never invokes an external LLM or hidden model proxy. Intelligence uplift comes from **cognitive scaffolding** (a risk-tiered state machine with hard gates), **deterministic static & contract analysis**, **mathematical capacity modeling**, and **curated distributed-systems playbooks**.
2. **Compact Tool Surface (~11 Tools):** Ordinary models degrade when exposed to 40+ granular tools. Tools are grouped by engineering phase (`brain_triage`, `brain_topology`, `brain_architect`, `brain_capacity`, `brain_fmea_gate`, `brain_spec`, `brain_boundary_check`, `brain_contract_check`, `brain_verify_gate`, `brain_memory`, `brain_waiver`) plus MCP Resources and Prompts.
3. **Risk-Tiered Enforcement:**
   - **Tier 0 (Trivial):** Typo, copy change, isolated doc/test tweak -> Fast-track through triage and verification without heavy distributed gates.
   - **Tier 1 (Service-Local):** Single-service feature or refactor -> Requires topology check, architecture boundary check, and unit/integration verification.
   - **Tier 2 (Cross-Service / Distributed):** Shared contracts, DB migrations, messaging/events, concurrency/state, infra topology -> Enforces all Hard Gates (Topology/Blast Radius, ADR/Architecture, FMEA & Invariants, Capacity Check, Contract Compatibility, Chaos/Fault-Injection & Verify Gate).
4. **GitOps & Spec Native:** Built directly on the conventions established in [prompts/create-issue.md](../prompts/create-issue.md) (detailed, agent-ready Milestone/Epic/Issue specifications) and [SF.MD](../SF.MD) (dependency-ordered GitOps execution).

---

## 2. High-Level System Architecture

```text
+-------------------------------------------------------------------+
|  Any MCP Coding Client (Claude Code, Cursor, Codex, Antigravity)  |
+---------------------------------+---------------------------------+
                                  | MCP over stdio (JSON-RPC)
                                  v
+-------------------------------------------------------------------+
|  Layer 3: MCP & CLI Transport Adapters (src/mcp/, src/cli/)       |
|   - 11 Facade Tools, MCP Resources, MCP Prompts                   |
|   - CLI: serve, init, index, link-repo, verify, eval              |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|  Layer 2: Application Services (src/services/)                    |
|   - Triage, Topology, Architect, FMEA, Capacity, Spec,            |
|     Boundary, Contract, Verify, Memory, Waiver, Optional ghBridge |
+----------------+--------------------------------+-----------------+
                 |                                |
                 v                                v
+--------------------------------+  +-------------------------------+
| Layer 1A: Storage (src/storage)|  | Layer 1B: Analyzers           |
|  - SQLite + FTS5 Cache         |  | (src/analyzers/)              |
|  - Multi-process File Locks    |  |  - web-tree-sitter (WASM)     |
|  - 3-Tier Markdown/YAML Store  |  |  - Polyglot Extractors        |
|  - Path Traversal Guard        |  |  - Proto/OpenAPI/AsyncAPI/SQL |
|  - Multi-Repo Registry         |  |  - Dockerfile/K8s/Terraform   |
+----------------+---------------+  +---------------+---------------+
                 |                                  |
                 +----------------+-----------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|  Layer 0: Pure Domain & Knowledge (src/domain/, src/knowledge/)   |
|   - Risk Classifier & Workflow State Machine                      |
|   - FMEA & Distributed Invariant Rule Engine                      |
|   - Capacity & p99 Fan-Out Math                                   |
|   - Boundary Evaluator & Blast-Radius Graph Algorithms            |
|   - Contract Compatibility Diff Rules & Spec DAG Validator        |
|   - Built-in Distributed Systems Playbooks & Templates            |
+-------------------------------------------------------------------+
```

### Strict Layer Boundary Rules

These boundaries are enforced both by convention and by an automated self-check test in CI:

1. `src/domain/**` and `src/knowledge/**` are pure TypeScript + `zod`. They MUST NOT import `node:fs`, `node:child_process`, `@modelcontextprotocol/sdk`, `better-sqlite3`, `web-tree-sitter`, or any module from `src/storage`, `src/analyzers`, `src/services`, `src/mcp`, or `src/cli`.
2. `src/storage/**` and `src/analyzers/**` MAY depend on `src/domain/**`, MUST NOT depend on `src/services/**`, `src/mcp/**`, `src/cli/**`, or cross-import each other directly.
3. `src/services/**` orchestrates `src/domain`, `src/knowledge`, `src/storage`, and `src/analyzers`. It MUST NOT import `src/mcp/**` or `src/cli/**`.
4. `src/mcp/**` and `src/cli/**` are thin adapters. They MUST NOT run raw SQL, directly read/write `.engineering-brain/` bypassing `src/services`, or invoke AST parsers directly.

---

## 3. Storage, 3-Tier Brain & Multi-Repo Topology

### 3.1 Three-Tier Knowledge Model (Anti-Pollution Design)

To prevent weaker models from corrupting long-term engineering memory with hallucinated or wrong rules:

1. **Tier 1 — Built-in Playbooks (Read-Only):** Bundled in `src/knowledge/` (CAP/PACELC, Saga/Outbox, Idempotency, Fencing Tokens, Backpressure, Expand-and-Contract DB Migrations, Jepsen Fault Checklists).
2. **Tier 2 — Global User Brain (`~/.engineering-brain/`):** Cross-project architectural standards, preferred stack idioms, and promoted personal postmortems.
3. **Tier 3 — Repo Project Brain (`<repo>/.engineering-brain/`):** Git-versioned Markdown/YAML files committed as Single Source of Truth:
   - `config.yaml`: Project metadata, risk overrides, language/contract roots, boundary rules.
   - `topology.yaml`: Bounded contexts, services, data ownership (single-writer tables/topics), external dependencies.
   - `adrs/`: Architecture Decision Records (`draft` or `active`).
   - `invariants/`: Hard system invariants & postmortem lessons (`draft` or `active`).
   - `specs/`: Generated Milestones, Epics, Issues, and dependency DAGs.
   - `sessions/`: Ephemeral or PR-scoped workflow gate receipts (gitignored by default unless opted in).

**Draft/Active Promotion Rule:** Agents calling `brain_memory` to propose an ADR or lesson learned always create entries in `status: draft`. Promotion to `active` requires deterministic consistency validation (no conflict with existing active invariants, valid referenced file paths) AND either human approval via CLI/Git PR or explicit review confirmation.

### 3.2 Shared Incremental Cache & Multi-Repo System Workspaces

- **Cache Location:** `~/.engineering-brain/workspaces/<workspace-hash>/index.sqlite` (SQLite with WAL mode + FTS5 + advisory file lock so multiple `stdio` MCP instances across IDE tabs share one index safely).
- **Incremental Indexing:** Tracks `file_path`, `sha256`, `mtime_ms`, `language`, extracted symbols, imports, and contract endpoints. Only changed files are re-parsed via `web-tree-sitter`.
- **Multi-Repo Linking:** `engineering-brain link-repo <system-name> <repo-path>` binds multiple microservice repositories into a unified **System Workspace** so `brain_topology` and `brain_contract_check` can compute cross-repo downstream blast radius (e.g., changing a `.proto` message or Kafka event in Repo A flags affected consumers in Repos B and C).

---

## 4. Distributed Systems Rigor Engines (v1 Pillars)

1. **Failure Modes & Distributed Invariants Gate (`brain_fmea_gate`):**
   Evaluates structured evidence submitted by the agent against distributed failure checklists:
   - Idempotency strategy (key source, deduplication store, TTL, replay semantics).
   - Retry & timeout budget (bounded retries, exponential backoff + jitter, deadline propagation).
   - Overload & isolation (circuit breakers, bulkheads, bounded queues, backpressure/429/drop policy).
   - State & consistency (CAP/PACELC choice, single-writer ownership, transactional outbox/inbox, saga compensation, fencing tokens for distributed locks).
   - Returns **PASS** or **BLOCKED** with exact missing invariants and remediation prompts.
2. **Architecture Boundary & Blast Radius (`brain_topology`, `brain_boundary_check`):**
   - Declarative layer/service rules (`forbid`, `allow_only`, `no_cycles`, `single_writer`).
   - Graph traversal (BFS/DFS + Tarjan SCC) over extracted imports, RPC/HTTP calls, and event topics to report transitive blast radius before edits begin.
3. **Contract & Zero-Downtime Evolution (`brain_contract_check`):**
   - **Protobuf:** Detects removed/renumbered field tags, wire-type changes, `oneof`/package breaks.
   - **OpenAPI:** Detects removed endpoints/methods, new required request fields, removed response fields, narrowed enums.
   - **AsyncAPI / JSON Schema:** Detects producer/consumer schema incompatibility (backward/forward rules).
   - **SQL DDL / Migrations:** Flags destructive zero-downtime hazards (`DROP COLUMN`, `ALTER COLUMN TYPE`, `NOT NULL` without default/backfill, unindexed `LOCK TABLE` operations) and prescribes **Expand-and-Contract** steps.
4. **Scale, Capacity & Tail-Latency Calculator (`brain_capacity`):**
   - Pure deterministic math engine computing peak QPS (with burst multiplier), payload bandwidth, annual storage + replication factor, hot-partition skew risk, DB connection pool saturation (Little's Law), consumer lag growth under outage, and fan-out tail latency amplification ($1 - (1 - p)^N$).
5. **Chaos, Fault-Injection & Verification Gate (`brain_verify_gate`):**
   - Tier 2 tasks cannot reach `DONE` without documented verification commands passing AND fault-injection test specs covering duplicate delivery, out-of-order events, partial failure/timeout, and partition/failover behavior.

---

## 5. Tech Stack & Packaging

- **Language:** TypeScript 5.x (`strict: true`, `noUncheckedIndexedAccess: true`), targeting Node.js >= 22 LTS.
- **MCP SDK:** `@modelcontextprotocol/sdk` (`stdio` transport primary).
- **AST Parsing:** `web-tree-sitter` (WASM grammars for Go, TypeScript/JS, Python, Rust, Java, C# — zero native C++ toolchain required on user machines).
- **Storage:** `better-sqlite3` (or `node:sqlite` on Node 22+; finalized in M1-I1/I2 with clean wrapper) + `yaml` + `zod`.
- **Lint/Format/Test:** `@biomejs/biome` (lint + format with warnings as errors) and `vitest`.
- **Distribution:** Published as an npm CLI binary runnable via `npx -y @engineering-brain/mcp` (or local workspace link).

---

## 6. Security & Reliability Guardrails

- **Untrusted Repo Safety:** The MCP NEVER executes code, `npm scripts`, compilers, or hooks inside target repositories during indexing or analysis. Everything is static parsing.
- **Path Containment (`path-guard.ts`):** Canonicalizes symlinks (`fs.realpath`) and rejects any path escaping registered workspace roots or `~/.engineering-brain/`.
- **Command Execution Hygiene:** Only `gh-bridge.ts` (opt-in) invokes `gh` via `execFile` with `shell: false` and allowlisted subcommands (`issue`, `pr`, `label`, `milestone`). No arbitrary shell strings.
- **SQL Safety:** Strictly prepared statements with bound parameters; sanitized FTS5 query parser.

---

## 7. Benchmark & Evaluation Strategy

Success is measured empirically using `evals/` — an **Agent Benchmark Harness** containing realistic distributed-systems trap scenarios:

1. Payment ledger double-spend under retry + concurrent webhook race.
2. Transactional outbox dual-write bug across DB + Kafka.
3. Breaking Protobuf / SQL migration causing zero-downtime deployment failure.
4. Cross-service fan-out causing connection pool exhaustion and p99 explosion.
5. Hidden circular/layer boundary violation in a polyglot multi-repo workspace.

Each scenario scores an ordinary coding model **Baseline (No MCP)** vs **With Engineering Brain MCP** across: invariant coverage, architectural boundary compliance, zero-downtime safety, and test completeness.

---

## 8. Release Roadmap

| Milestone | Scope Summary                                                                                                                                                              | Planning Pack                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **M1**    | Core MCP Server, CLI `init` Bootstrapper, SQLite/3-Tier Memory, Risk-Tiered State Machine, `brain_triage` / `brain_memory` / `brain_waiver`                                | [M1-core-mcp-and-triage.md](./planning/M1-core-mcp-and-triage.md)                     |
| **M2**    | Polyglot `web-tree-sitter` AST Indexer, Multi-Repo System Topology, Blast Radius & Boundary Guardrails (`brain_topology`, `brain_boundary_check`)                          | [M2-static-indexer-and-boundaries.md](./planning/M2-static-indexer-and-boundaries.md) |
| **M3**    | Distributed Rigor (`brain_architect`, `brain_fmea_gate`, `brain_capacity`, `brain_contract_check`) + `brain_spec` (`create-issue.md` & `SF.MD` DAG) + optional `gh` bridge | [M3-distributed-rigor-and-specs.md](./planning/M3-distributed-rigor-and-specs.md)     |
| **M4**    | `brain_verify_gate` + Chaos Specifier, MCP Resources/Prompts, Agent Benchmark Eval Harness & CI Pipeline                                                                   | [M4-verify-chaos-and-eval-harness.md](./planning/M4-verify-chaos-and-eval-harness.md) |
| **M5**    | Hardened Non-Root Docker Image, `ENGINEERING_BRAIN_HOME` & Graceful WAL Shutdown, `init --runtime docker`, Compose & CI `stdio` Container Smoke Tests                      | [M5-docker-deployment.md](./planning/M5-docker-deployment.md)                         |
