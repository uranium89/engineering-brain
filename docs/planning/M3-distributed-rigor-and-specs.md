# M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline

## 1. Milestone

- **Name:** `M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline`
- **Summary:** Ships the core "Principal Distributed Systems Engineer" decision engines: `brain_architect` (playbooks + ADR + CAP/PACELC), `brain_fmea_gate` (hard gate on distributed invariants), `brain_capacity` (deterministic scale & p99 fan-out math), `brain_contract_check` (zero-downtime Protobuf/OpenAPI/AsyncAPI/SQL compatibility), and `brain_spec` (Milestone/Epic/Issue generator aligned with `prompts/create-issue.md` and `SF.MD`, plus optional `gh` CLI sync).

## 2. Epics

### Epic E3: Distributed Design, FMEA, Capacity & Contract Evolution

- **Epic ID:** #3 (`E3`)
- **Goal and Scope:** Equip ordinary coding models with structured distributed-systems playbooks, mandatory failure-mode gates, deterministic capacity/tail-latency modeling, and zero-downtime contract evolution checks.
- **Child Issues (Dependency Order):**
  1. #17 (`I3.1`) — Build distributed systems playbooks and `brain_architect` tool
  2. #18 (`I3.2`) — Implement `brain_fmea_gate` distributed invariants hard gate
  3. #19 (`I3.3`) — Implement deterministic `brain_capacity` and p99 calculator
  4. #20 (`I3.4`) — Implement contract parsers and `brain_contract_check` tool

### Epic E4: Agent-Ready Issue Specifier & GitOps DAG Bridge

- **Epic ID:** #4 (`E4`)
- **Goal and Scope:** Operationalize [prompts/create-issue.md](../../prompts/create-issue.md) and [SF.MD](../../SF.MD) inside the MCP so complex distributed designs break down into unambiguous, dependency-ordered, agent-ready issues with optional GitHub sync.
- **Child Issues (Dependency Order):**
  1. #21 (`I3.5`) — Implement `brain_spec` issue generator and `SF.MD` DAG validator
  2. #22 (`I3.6`) — Implement optional `gh` CLI GitHub Issues and PR sync bridge

---

## 3. Issues

### Issue #17 (`I3.1`)

**Title:** Build distributed systems playbooks and brain_architect tool

**Epic:** #3 (`E3`)

## Goal

Create the curated built-in Distributed Systems Playbook library (`src/knowledge/playbooks/`) and implement `brain_architect`, which guides ordinary models through trade-off analysis (CAP/PACELC, single-writer data ownership, Saga vs. 2PC, Outbox, Sharding, Rate Limiting) and emits structured ADR drafts into `.engineering-brain/adrs/`.

## Read These Existing Files First

- `docs/architecture.md` (Section 3.1: Tier 1 Built-in Playbooks; Section 4)
- `src/domain/workflow/state-machine.ts` `[CONFIRM PATH]`
- `src/storage/memory-repo.ts` `[CONFIRM PATH]`
- `src/services/topology-service.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Playbook catalog data and deterministic pattern selector live in `src/knowledge/` and `src/domain/`; ADR draft persistence goes through `MemoryRepository` in `src/services/architect-service.ts` `[CONFIRM PATH]`.
2. **Security rules:** Enforce `status: draft` on all agent-created ADRs; validate all `affectedPaths` against real indexed workspace files.
3. **Data-handling rules:** `brain_architect` must reject vague or hand-wavy inputs (e.g., empty `rejectedAlternatives`, missing `consistencyModel` or `dataOwnership` for Tier 2 tasks) and return targeted clarifying prompts.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Built-in Distributed Systems Playbooks (`src/knowledge/playbooks`)

- Create `src/knowledge/playbooks/catalog.ts` `[CONFIRM PATH]` and structured playbook definitions covering:
  - `transactional-outbox-inbox` (dual-write elimination, relay vs. CDC)
  - `saga-orchestration-vs-choreography` (compensations, forward recovery)
  - `idempotent-consumer-and-ledger` (idempotency keys, optimistic locking, double-spend prevention)
  - `partitioning-and-hot-shards` (consistent hashing, shard splitting, monotonic keys trap)
  - `distributed-locks-and-fencing` (Redlock pitfalls, monotonic fencing tokens, lease expiry)
  - `zero-downtime-expand-contract` (dual-read/write schema & API rollout).
- Create `src/knowledge/registry.ts` `[CONFIRM PATH]` supporting deterministic tag/keyword matching.

### Step 2: Architect Service & MCP Tool (`src/services`, `src/mcp`)

- Create `src/services/architect-service.ts` `[CONFIRM PATH]` validating `ArchitectInput` (`problemStatement`, `consistencyChoice: "CP" | "AP" | "PACELC-PC/EC" | ...`, `singleWriterOwners`, `selectedPatterns`, `rejectedAlternatives`, `tradeoffs`), attaching relevant playbooks, writing a `draft` ADR, and advancing the `ARCHITECT` stage.
- Create `src/mcp/tools/architect-tool.ts` `[CONFIRM PATH]` registering `brain_architect` on `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/services/architect-service.test.ts` `[CONFIRM PATH]` testing playbook lookup, rejection of incomplete trade-off arguments, draft ADR creation, and `ARCHITECT` stage advancement.

## Acceptance Criteria

- [ ] All 6 core distributed systems playbooks are queryable deterministically by problem domain/tags.
- [ ] `brain_architect` rejects Tier 2 designs missing rejected alternatives, consistency choice, or single-writer ownership.
- [ ] Passing `brain_architect` creates a `draft` ADR in `.engineering-brain/adrs/` and advances `ARCHITECT` in the session.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:distributed`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline`
- **Dependencies:** #10 (`I1.5`), #15 (`I2.4`)

---

### Issue #18 (`I3.2`)

**Title:** Implement brain_fmea_gate distributed invariants hard gate

**Epic:** #3 (`E3`)

## Goal

Build the Failure Modes and Effects Analysis (FMEA) rule engine and `brain_fmea_gate` MCP tool that acts as a **Hard Gate** for Tier 2 distributed tasks—blocking progression unless the model explicitly provides concrete, structurally sound defenses for idempotency, bounded retries/jitter, circuit breakers, backpressure, concurrency/fencing, and partial failures.

## Read These Existing Files First

- `docs/architecture.md` (Section 4: Failure Modes & Distributed Invariants Gate)
- `src/domain/workflow/state-machine.ts` `[CONFIRM PATH]`
- `src/services/architect-service.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Pure FMEA evaluation rules live in `src/domain/distributed/fmea-rules.ts` `[CONFIRM PATH]`; session wiring lives in `src/services/fmea-service.ts` `[CONFIRM PATH]`.
2. **Security rules:** Never allow empty placeholder strings (`"N/A"`, `"TODO"`, `"handled later"`) to satisfy a required distributed invariant without an explicit `applicable: false` justification validated against task flags.
3. **Data-handling rules:** Detect classic distributed anti-patterns deterministically (e.g., unbounded retries without backoff/jitter, non-idempotent POST/payment mutator without idempotency key, distributed lock without fencing token, dual DB+Queue write without Outbox/CDC).
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Pure FMEA Invariant Rule Engine (`src/domain/distributed`)

- Create `src/domain/distributed/fmea-rules.ts` `[CONFIRM PATH]`.
- Define `FmeaSubmissionSchema` (`zod`) requiring structured fields for:
  - `idempotency`: `{ required, keySource, dedupStore, ttlSeconds, replayBehavior }`
  - `retryPolicy`: `{ maxAttempts, backoffStrategy, jitterEnabled, timeoutMs, deadlinePropagation }`
  - `overloadProtection`: `{ circuitBreaker, bulkheadOrConcurrencyCap, queueBound, backpressureAction }`
  - `consistencyAndOrdering`: `{ dualWriteStrategy: "outbox" | "cdc" | "saga" | "single_store", outOfOrderHandling, clockSkewOrFencingToken }`
  - `failureModes`: array of `{ component, failureScenario, blastRadius, detectionMetric, mitigation }`.
- Export `evaluateFmea(submission, riskContext): FmeaGateVerdict` detecting anti-patterns (e.g., `maxAttempts > 10` or `jitterEnabled === false` -> fail; `dualWriteStrategy` missing when both DB & broker touched -> fail) and returning `{ status: "PASS" | "BLOCKED", failedChecks, remediationPrompts }`.

### Step 2: FMEA Service & MCP Tool (`src/services`, `src/mcp`)

- Create `src/services/fmea-service.ts` `[CONFIRM PATH]` verifying `ARCHITECT` stage is complete, evaluating `FmeaSubmission`, recording evidence on the `WorkflowSession`, and advancing `FMEA` only on `PASS`.
- Create `src/mcp/tools/fmea-tool.ts` `[CONFIRM PATH]` registering `brain_fmea_gate` on `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/domain/distributed/fmea-rules.test.ts` `[CONFIRM PATH]` testing:
  - Dual-write without outbox/CDC rejected.
  - Retry storm risk (missing jitter or unbounded retries) rejected.
  - Placeholder `"TODO"` / `"N/A"` rejected when invariant applies.
  - Complete, sound payment-ledger FMEA submission passes.
- Create `tests/services/fmea-service.test.ts` `[CONFIRM PATH]` testing session state enforcement (`TRIAGE` -> `ARCHITECT` -> `FMEA`).

## Acceptance Criteria

- [ ] `evaluateFmea` deterministically catches dual-write, retry-storm, missing-idempotency, and placeholder-evasion anti-patterns.
- [ ] `brain_fmea_gate` blocks `SPEC` and `IMPLEMENT` transitions for Tier 2 tasks until FMEA returns `PASS`.
- [ ] Output provides clear, actionable remediation instructions tailored for ordinary coding models.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:distributed`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline`
- **Dependencies:** #10 (`I1.5`), #17 (`I3.1`)

---

### Issue #19 (`I3.3`)

**Title:** Implement deterministic brain_capacity and p99 calculator

**Epic:** #3 (`E3`)

## Goal

Build a pure deterministic mathematical engine and `brain_capacity` MCP tool so models never guess back-of-the-envelope numbers—computing peak QPS, ingress/egress bandwidth, storage growth with replication, hot-shard skew, Little's Law connection-pool saturation, queue lag under outages, and $p_{99}$ fan-out tail latency amplification.

## Read These Existing Files First

- `docs/architecture.md` (Section 4: Scale, Capacity & Tail-Latency Calculator)
- `src/domain/types.ts` `[CONFIRM PATH]`
- `src/mcp/server.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** All formulas live as pure functions in `src/domain/distributed/capacity-math.ts` `[CONFIRM PATH]` with zero I/O.
2. **Security rules:** Guard against `NaN`, `Infinity`, division-by-zero, and negative inputs via strict `zod` bounds.
3. **Data-handling rules:** Surface explicit threshold warnings (`CONNECTION_POOL_EXHAUSTION`, `TAIL_LATENCY_AMPLIFICATION`, `HOT_PARTITION_SKEW`, `QUEUE_RUNAWAY_LAG`) with exact numbers and mitigation recommendations.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Pure Capacity & Tail-Latency Math (`src/domain/distributed`)

- Create `src/domain/distributed/capacity-math.ts` `[CONFIRM PATH]` exporting:
  - `calculateWorkloadCapacity(input)`:
    - Peak QPS = `avgQps * burstFactor`
    - Bandwidth (MB/s) = `peakQps * avgPayloadBytes / (1024 * 1024)`
    - Annual storage (TB) = `writesPerSec * 31_536_000 * recordBytes * replicationFactor / 1e12`
    - Little's Law concurrency = `peakQps * (avgLatencyMs / 1000)` vs `totalConnectionPoolSlots`
    - Hot-shard max QPS = `(peakQps * hotKeyShare) + ((peakQps * (1 - hotKeyShare)) / shardCount)`
  - `calculateFanoutTailLatency(perCallLatencyP99Ms, fanoutWidth, perCallSlowProbability)` using $1 - (1 - p)^N$ probability of hitting at least one slow downstream call in parallel fan-out, plus hedged-request impact note.
  - `calculateQueueOutageLag(produceRatePerSec, consumeRatePerSec, outageMinutes)` computing backlog size and recovery time (`backlog / (consumeRate - produceRate)`).

### Step 2: Capacity Service & MCP Tool (`src/services`, `src/mcp`)

- Create `src/services/capacity-service.ts` `[CONFIRM PATH]` wrapping the pure math engine and optionally storing a capacity note in the active session.
- Create `src/mcp/tools/capacity-tool.ts` `[CONFIRM PATH]` registering `brain_capacity` on `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/domain/distributed/capacity-math.test.ts` `[CONFIRM PATH]` verifying exact math outputs, Little's Law pool exhaustion warnings, fan-out probability amplification ($1 - 0.99^{50} \approx 39.5\%$), and queue infinite-recovery warning when `consumeRate <= produceRate`.

## Acceptance Criteria

- [ ] `capacity-math.ts` accurately computes QPS/bandwidth/storage, Little's Law pool saturation, hot-shard QPS, fan-out tail probability, and queue outage recovery time.
- [ ] Invalid/zero/negative parameters are rejected cleanly by `zod` schemas without `NaN`/`Infinity`.
- [ ] `brain_capacity` emits concrete warning codes and mitigation advice when thresholds are breached.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:distributed`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline`
- **Dependencies:** #10 (`I1.5`)

---

### Issue #20 (`I3.4`)

**Title:** Implement contract parsers and brain_contract_check tool

**Epic:** #3 (`E3`)

## Goal

Build deterministic schema/contract parsers for **Protobuf (`.proto`), OpenAPI (YAML/JSON), AsyncAPI / JSON Schema, and SQL DDL/migrations**, plus a zero-downtime compatibility evaluator and `brain_contract_check` MCP tool that blocks breaking wire/schema changes and prescribes Expand-and-Contract rollouts.

## Read These Existing Files First

- `docs/architecture.md` (Section 4: Contract & Zero-Downtime Evolution)
- `src/domain/contracts/types.ts` `[CONFIRM PATH]` (to be created here)
- `src/services/topology-service.ts` `[CONFIRM PATH]`
- `src/mcp/server.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Pure compatibility rules live in `src/domain/contracts/compat-checker.ts` `[CONFIRM PATH]`; file/git-diff contract parsing lives in `src/analyzers/contracts/`; orchestration in `src/services/contract-service.ts` `[CONFIRM PATH]`.
2. **Security rules:** Do not resolve remote `$ref` URLs over the network in OpenAPI/AsyncAPI specs (SSRF prevention — allow local file `$ref` inside workspace root via `assertPathInsideRoot` only).
3. **Data-handling rules:** Detect both wire-breaking changes and zero-downtime deployment hazards (e.g., rolling-upgrade incompatibility between vN and vN+1 pods).
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Normalized Contract Model & Compatibility Checker (`src/domain/contracts`)

- Create `src/domain/contracts/types.ts` `[CONFIRM PATH]` and `src/domain/contracts/compat-checker.ts` `[CONFIRM PATH]`:
  - Protobuf checks: deleted field number without `reserved`, field type change, package/service/RPC rename, required/optional wire break.
  - OpenAPI checks: removed endpoint/method, newly added `required` request field, removed response field, narrowed enum values.
  - AsyncAPI / JSON Schema checks: backward/forward compatibility for event payloads.
  - SQL DDL / Migration hazards: `DROP TABLE`, `DROP COLUMN`, `RENAME COLUMN`, `ALTER COLUMN TYPE`, `ADD COLUMN ... NOT NULL` without default, non-concurrent index creation on large tables -> returns hazard + **Expand-and-Contract** phased steps.

### Step 2: Contract Parsers (`src/analyzers/contracts`)

- Create `src/analyzers/contracts/proto-parser.ts` `[CONFIRM PATH]`.
- Create `src/analyzers/contracts/openapi-parser.ts` `[CONFIRM PATH]`.
- Create `src/analyzers/contracts/asyncapi-parser.ts` `[CONFIRM PATH]`.
- Create `src/analyzers/contracts/sql-parser.ts` `[CONFIRM PATH]`.

### Step 3: Contract Service & MCP Tool (`src/services`, `src/mcp`)

- Create `src/services/contract-service.ts` `[CONFIRM PATH]` comparing `before` vs `after` contract files (or git `HEAD` vs working tree via safe `execFile("git", ["show", ...])` / raw strings), combining cross-repo consumer impact from `TopologyService`, and updating `BOUNDARY_CONTRACT` session state.
- Create `src/mcp/tools/contract-tool.ts` `[CONFIRM PATH]` registering `brain_contract_check` on `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/domain/contracts/compat-checker.test.ts` `[CONFIRM PATH]` testing breaking vs non-breaking changes across Protobuf, OpenAPI, AsyncAPI, and SQL DDL.
- Create `tests/analyzers/contracts/contract-parsers.test.ts` `[CONFIRM PATH]` verifying local `$ref` safety (remote HTTP `$ref` blocked) and accurate AST/schema parsing.

## Acceptance Criteria

- [ ] `brain_contract_check` detects breaking changes in `.proto`, OpenAPI, AsyncAPI/JSON Schema, and SQL migrations.
- [ ] Destructive SQL changes automatically output a step-by-step Expand-and-Contract rollout plan.
- [ ] Remote `$ref` URLs are rejected without making outbound HTTP calls.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:contracts`, `type:feat`, `priority:p1-must`, `size:l`, `copilot-ready`
- **Milestone:** `M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline`
- **Dependencies:** #10 (`I1.5`), #15 (`I2.4`)

---

### Issue #21 (`I3.5`)

**Title:** Implement brain_spec issue generator and SF.MD DAG validator

**Epic:** #4 (`E4`)

## Goal

Implement the Milestone/Epic/Issue specification engine matching the exact template of [prompts/create-issue.md](../../prompts/create-issue.md) and the GitOps dependency rules of [SF.MD](../../SF.MD), exposing `brain_spec` so any design turns into verifiable, dependency-ordered, agent-ready issues grounded in real indexed file paths.

## Read These Existing Files First

- `prompts/create-issue.md` (Exact Milestone, Epic, and Issue template + output rules)
- `SF.MD` (Branch types table, dependency order, and GitOps execution rules)
- `src/domain/architecture/blast-radius.ts` `[CONFIRM PATH]`
- `src/services/topology-service.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Issue template rendering and DAG cycle/topological validation live in `src/domain/spec/`; real file-path verification against the indexed repo lives in `src/services/spec-service.ts` `[CONFIRM PATH]`.
2. **Security rules:** Output spec files strictly inside `.engineering-brain/specs/` via `assertPathInsideRoot`.
3. **Data-handling rules:** Automatically cross-check every file path in `Read These Existing Files First` and `Step-by-Step Implementation Plan` against the workspace index: existing files are verified; non-existent new files are flagged `[CONFIRM PATH]` or `[NEW FILE]`, eliminating hallucinated paths. Enforce `SF.MD` branch prefixes (`feat/`, `bug/`, `hotfix/`, `ci/`, `build/`, `infra/`, `refactor/`, `perf/`, `test/`, `docs/`, `chore/`, `release/`).
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Pure Spec Renderer & DAG Validator (`src/domain/spec`)

- Create `src/domain/spec/dag-validator.ts` `[CONFIRM PATH]` verifying issue dependency graphs are acyclic (`topologicalSort`) and assigning `SF.MD` branch prefixes, commit types, and merge permissions (`Agent (after CI)` vs `HUMAN APPROVAL ONLY` for `release/`).
- Create `src/domain/spec/issue-renderer.ts` `[CONFIRM PATH]` rendering deterministic GitHub-flavored Markdown conforming strictly to [prompts/create-issue.md](../../prompts/create-issue.md).

### Step 2: Spec Service & MCP Tool (`src/services`, `src/mcp`)

- Create `src/services/spec-service.ts` `[CONFIRM PATH]` validating FMEA gate status (for Tier 2), verifying cited file paths against `SqliteCacheStore`, running `dag-validator`, persisting specs into `.engineering-brain/specs/<slug>.md`, and advancing the `SPEC` stage.
- Create `src/mcp/tools/spec-tool.ts` `[CONFIRM PATH]` registering `brain_spec` on `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/domain/spec/dag-validator.test.ts` `[CONFIRM PATH]` testing cycle rejection, topological ordering, and `release/` human-approval enforcement.
- Create `tests/services/spec-service.test.ts` `[CONFIRM PATH]` testing real-path verification vs `[CONFIRM PATH]` annotation and rendered Markdown structure matching `create-issue.md`.

## Acceptance Criteria

- [ ] `brain_spec` outputs Milestone, Epic, and dependency-ordered Issues matching every section required by `prompts/create-issue.md`.
- [ ] Circular dependencies between issues are rejected with the exact cycle path.
- [ ] Cited existing file paths are verified against the real repository index before writing specs.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:spec`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline`
- **Dependencies:** #10 (`I1.5`), #15 (`I2.4`), #17 (`I3.1`)

---

### Issue #22 (`I3.6`)

**Title:** Implement optional gh CLI GitHub Issues and PR sync bridge

**Epic:** #4 (`E4`)

## Goal

Build an optional, strictly sandboxed `gh` CLI adapter (`src/services/gh-bridge.ts`) allowing `brain_spec` and `brain_triage` to import open GitHub issues/PR status or publish generated Milestones/Epics/Issues to GitHub when the user explicitly opts in, without making network/GitHub a hard dependency.

## Read These Existing Files First

- `SF.MD` (Step 1: `gh issue list`, Step 2: PR & CI checks)
- `docs/architecture.md` (Section 6: Command Execution Hygiene)
- `src/services/spec-service.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** `gh-bridge.ts` lives in `src/services/`; domain logic in `src/domain/` remains 100% unaware of `gh`.
2. **Security rules:** Invoke `gh` exclusively via `node:child_process` `execFile("gh", args, { shell: false, cwd: repoRoot })`. Never construct shell command strings, never pass untrusted raw markdown via CLI flags where `--body-file` (temp file inside workspace or stdin) can be used, and allowlist subcommands (`issue`, `label`, `api` read-only or milestone creation, `pr`).
3. **Data-handling rules:** Disabled by default (`syncToGithub: false`); if `gh` is missing or unauthenticated, return a clear structured non-fatal message (`GH_NOT_AVAILABLE`) without breaking local `.engineering-brain/specs/` generation.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Safe `gh` CLI Bridge (`src/services`)

- Create `src/services/gh-bridge.ts` `[CONFIRM PATH]` exporting `GhBridge` (accepting an injectable command runner for unit testing):
  - `checkAvailability(repoRoot: string): Promise<GhStatus>`
  - `listOpenIssues(repoRoot: string): Promise<GhIssueSummary[]>`
  - `createIssueFromSpec(repoRoot: string, issue: RenderedIssue): Promise<{ number: number; url: string }>` (uses stdin `--body-file -` to avoid command-line length/escaping issues).
  - `getPrChecksStatus(repoRoot: string, prNumber: number): Promise<PrChecksSummary>`.

### Step 2: Wire Optional Sync into `brain_spec` (`src/services`, `src/mcp`)

- Update `src/services/spec-service.ts` `[CONFIRM PATH]` and `src/mcp/tools/spec-tool.ts` `[CONFIRM PATH]` to accept optional `publishToGithub?: boolean` (default `false`) and `importFromGithub?: boolean`.

### Final Step: Tests

- Create `tests/services/gh-bridge.test.ts` `[CONFIRM PATH]` using a mocked `execFile` runner verifying `shell: false`, `--body-file -` stdin usage, argument allowlisting, and graceful fallback when `gh` is unavailable or unauthenticated.

## Acceptance Criteria

- [ ] `GhBridge` executes `gh` strictly with `shell: false`, validated arguments, and stdin body passing.
- [ ] Local `brain_spec` workflows continue working normally when `gh` is absent or offline.
- [ ] Unit tests verify issue listing, issue creation, and graceful error handling via mocked runner.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:gitops`, `type:feat`, `priority:p2-should`, `size:s`, `copilot-ready`
- **Milestone:** `M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline`
- **Dependencies:** #21 (`I3.5`)
