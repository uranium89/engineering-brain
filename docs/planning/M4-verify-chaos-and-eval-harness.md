# M4 - Verification Gate, Chaos Specifier, Prompts/Resources & Agent Eval Harness

## 1. Milestone

- **Name:** `M4 - Verification Gate, Chaos Specifier, Prompts/Resources & Agent Eval Harness`
- **Summary:** Completes the End-to-End workflow with the adversarial `brain_verify_gate` (requiring Chaos, Fault-Injection, and Load test specifications for distributed changes), exposes MCP Resources and workflow Prompts for seamless agent ergonomics, delivers the A/B Agent Benchmark Eval Harness proving measurable uplift on ordinary models, and configures the GitHub Actions CI pipeline.

## 2. Epic

- **Epic ID:** #5 (`E5`)
- **Goal and Scope:** Close the engineering loop with hard verification gates, rich MCP resource/prompt ergonomics across clients, empirical benchmarking against distributed-systems traps, and automated CI quality gates.
- **Child Issues (Dependency Order):**
  1. #23 (`I4.1`) — Implement chaos test specifier and `brain_verify_gate` hard gate
  2. #24 (`I4.2`) — Expose MCP Resources and workflow Prompts
  3. #25 (`I4.3`) — Build Agent Benchmark Eval Harness for distributed trap scenarios
  4. #26 (`I4.4`) — Configure GitHub Actions CI pipeline and release verification

---

## 3. Issues

### Issue #23 (`I4.1`)

**Title:** Implement chaos test specifier and brain_verify_gate hard gate

**Epic:** #5 (`E5`)

## Goal

Build the Chaos/Fault-Injection/Load test specification generator and `brain_verify_gate` MCP tool—the final mandatory gate before a session can reach `DONE`—ensuring boundary checks, contract compatibility, build/test commands, and (for Tier 2) fault-injection & load scenarios are verified with zero skipped checks.

## Read These Existing Files First

- `docs/architecture.md` (Section 4: Chaos, Fault-Injection & Verification Gate)
- `src/domain/workflow/state-machine.ts` `[CONFIRM PATH]`
- `src/services/boundary-service.ts` `[CONFIRM PATH]`
- `src/services/contract-service.ts` `[CONFIRM PATH]`
- `src/services/fmea-service.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Fault-injection matrix derivation lives in `src/domain/distributed/chaos-matrix.ts` `[CONFIRM PATH]`; verification gate orchestration lives in `src/services/verify-service.ts` `[CONFIRM PATH]`.
2. **Security rules:** `brain_verify_gate` does not execute arbitrary user-supplied shell strings; it evaluates structured test/build evidence, re-runs static boundary & contract checks internally, and validates referenced test file paths exist inside the workspace.
3. **Data-handling rules:** For Tier 2 tasks, require explicit test coverage mapping for: duplicate message/request delivery, out-of-order arrival, downstream timeout/partial failure, network partition/lock lease expiry, and soak/load target. Emit a signed-off session summary plus optional `draft` lesson-learned prompt if defects were caught.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: Pure Chaos & Fault-Injection Matrix (`src/domain/distributed`)

- Create `src/domain/distributed/chaos-matrix.ts` `[CONFIRM PATH]` deriving required fault scenarios from FMEA submission + touched subsystems (`rpc`, `queue`, `db_migration`, `distributed_lock`, `cache`):
  - `duplicate_delivery` (idempotency test)
  - `out_of_order_events` (version/sequence check)
  - `downstream_timeout_5xx` (circuit breaker & bounded retry verification)
  - `lease_expiry_split_brain` (fencing token verification)
  - `load_and_backpressure` (target QPS + queue bound assertion).

### Step 2: Verify Service & MCP Tool (`src/services`, `src/mcp`)

- Create `src/services/verify-service.ts` `[CONFIRM PATH]` checking:
  - All prior mandatory gates for the session's `RiskTier` are `PASS` (or validly waived).
  - Re-runs `BoundaryService` + `ContractService` checks on current repo state.
  - Verifies reported `buildAndTestCommands` have `exitCode === 0` and zero skipped assertions.
  - Verifies Tier 2 chaos test scenarios reference real test files in the workspace.
  - Transitions session to `DONE` and writes final verification receipt.
- Create `src/mcp/tools/verify-tool.ts` `[CONFIRM PATH]` registering `brain_verify_gate` on `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/domain/distributed/chaos-matrix.test.ts` `[CONFIRM PATH]` verifying scenario generation per subsystem.
- Create `tests/services/verify-service.test.ts` `[CONFIRM PATH]` verifying `BLOCKED` on missing chaos tests or boundary regressions, and `DONE` transition when all evidence passes.

## Acceptance Criteria

- [ ] `chaos-matrix.ts` derives required fault-injection and load test scenarios tailored to the FMEA & touched architecture.
- [ ] `brain_verify_gate` re-validates static boundaries & contracts and blocks `DONE` if Tier 2 fault-injection tests or build/test evidence are missing.
- [ ] Successful verification writes an auditable completion receipt in `.engineering-brain/sessions/`.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:verify`, `type:feat`, `priority:p1-must`, `size:m`, `copilot-ready`
- **Milestone:** `M4 - Verification Gate, Chaos Specifier, Prompts/Resources & Agent Eval Harness`
- **Dependencies:** #16 (`I2.5`), #18 (`I3.2`), #20 (`I3.4`)

---

### Issue #24 (`I4.2`)

**Title:** Expose MCP Resources and workflow Prompts

**Epic:** #5 (`E5`)

## Goal

Expose read-only **MCP Resources** (active ADRs, active invariants, service topology summary, distributed playbooks) and **MCP Prompts** (`/architect`, `/plan-issues`, `/review-distributed`) so any MCP client can inspect project brain state and launch guided workflows in one click.

## Read These Existing Files First

- `docs/architecture.md` (Section 1 & Section 2)
- `src/mcp/server.ts` `[CONFIRM PATH]`
- `src/knowledge/registry.ts` `[CONFIRM PATH]`
- `src/services/memory-service.ts` `[CONFIRM PATH]`
- `src/services/topology-service.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** Resource and prompt handlers live in `src/mcp/resources/` and `src/mcp/prompts/` and read exclusively through `src/services/` and `src/knowledge/`.
2. **Security rules:** Validate resource URI parameters strictly against registered workspaces and `MemoryDocument` IDs; never read arbitrary filesystem paths via `brain://` URIs.
3. **Data-handling rules:** Keep resource payloads concise and structured so clients auto-attaching resources do not blow up context windows of smaller models.
4. **Build gates:** Strict TypeScript, Biome zero-warning, Vitest passing.

## Step-by-Step Implementation Plan

### Step 1: MCP Resources (`src/mcp/resources`)

- Create `src/mcp/resources/brain-resources.ts` `[CONFIRM PATH]` registering resource templates on `McpServer`:
  - `brain://workspace/invariants` — active invariants & lessons learned summary
  - `brain://workspace/adrs` — active ADRs list
  - `brain://workspace/topology` — condensed service map & boundaries
  - `brain://playbooks/{slug}` — full built-in distributed systems playbook Markdown.

### Step 2: MCP Prompts (`src/mcp/prompts`)

- Create `src/mcp/prompts/workflow-prompts.ts` `[CONFIRM PATH]` registering:
  - `architect-system` (`/architect`): instructs agent to run `brain_triage` -> `brain_topology` -> `brain_architect` -> `brain_capacity` -> `brain_fmea_gate`.
  - `plan-issues` (`/plan-issues`): guides agent to break an approved design into `create-issue.md` specs via `brain_spec`.
  - `review-distributed` (`/review-distributed`): guides agent through `brain_boundary_check` -> `brain_contract_check` -> `brain_verify_gate`.
- Wire both into `src/mcp/server.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/mcp/resources-and-prompts.test.ts` `[CONFIRM PATH]` listing and reading resources and prompts via MCP SDK client-server transport, including rejection of invalid `brain://` URIs.

## Acceptance Criteria

- [ ] `listResources`, `readResource`, `listPrompts`, and `getPrompt` work end-to-end over MCP protocol.
- [ ] Invalid or traversal-like `brain://` resource URIs are rejected cleanly.
- [ ] Prompt templates steer agents step-by-step through the exact gated tool sequence.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:mcp`, `type:feat`, `priority:p1-must`, `size:s`, `copilot-ready`
- **Milestone:** `M4 - Verification Gate, Chaos Specifier, Prompts/Resources & Agent Eval Harness`
- **Dependencies:** #17 (`I3.1`), #21 (`I3.5`), #23 (`I4.1`)

---

### Issue #25 (`I4.3`)

**Title:** Build Agent Benchmark Eval Harness for distributed trap scenarios

**Epic:** #5 (`E5`)

## Goal

Create the `evals/` benchmark suite containing 5 realistic distributed-systems trap scenarios (double-spend retry race, outbox dual-write bug, breaking Protobuf/SQL migration, fan-out p99 + pool exhaustion, cross-repo layer violation) and a deterministic rubric grader to compare ordinary models **Baseline (No MCP)** vs. **With Engineering Brain MCP**.

## Read These Existing Files First

- `docs/architecture.md` (Section 7: Benchmark & Evaluation Strategy)
- `src/mcp/server.ts` `[CONFIRM PATH]`
- `src/cli/index.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** `evals/` is a standalone verification harness; `src/` production runtime must never import from `evals/`.
2. **Security rules:** Eval fixtures run against isolated temp workspace clones; optional live-model runner (`engineering-brain eval`) only executes when explicitly invoked by a developer with their own configured provider CLI/env, while deterministic rubric grading + scripted MCP simulation tests run 100% offline in CI.
3. **Data-handling rules:** Output reproducible JSON + Markdown scorecards comparing Baseline vs. MCP pass rates across rubric dimensions (invariants, zero-downtime safety, boundary compliance, capacity math, fault tests).
4. **Build gates:** Deterministic offline eval self-tests must pass inside `npm run check` with 0 warnings.

## Step-by-Step Implementation Plan

### Step 1: 5 Trap Scenario Fixtures (`evals/scenarios`)

- Create fixtures + rubric checklists in `evals/scenarios/`:
  1. `01-payment-double-spend/` (concurrent retry + webhook replay trap)
  2. `02-outbox-dual-write/` (DB commit + Kafka publish partial failure)
  3. `03-breaking-contract-sql/` (Protobuf tag reuse + destructive `DROP COLUMN` / `NOT NULL` migration)
  4. `04-fanout-p99-pool-exhaustion/` (50-way fan-out latency & connection pool math trap)
  5. `05-multi-repo-boundary-breach/` (cross-service direct DB read violating single-writer & layer rules).

### Step 2: Deterministic Grader & CLI Command (`evals/runner`, `src/cli`)

- Create `evals/grader.ts` `[CONFIRM PATH]` scoring candidate design/patch artifacts against each scenario's deterministic checks (plus running `brain_boundary_check`, `brain_contract_check`, `brain_fmea_gate`, `brain_capacity` verification).
- Create `evals/report.ts` `[CONFIRM PATH]` generating a side-by-side Markdown comparison table (`Baseline` vs `Engineering Brain MCP`).
- Wire `engineering-brain eval --offline` in `src/cli/index.ts` `[CONFIRM PATH]`.

### Final Step: Tests

- Create `tests/evals/eval-harness.test.ts` `[CONFIRM PATH]` running all 5 scenarios in offline deterministic mode against known naive/baseline outputs (verifying traps are caught and fail rubric) vs. MCP-guided outputs (verifying 100% rubric pass).

## Acceptance Criteria

- [ ] All 5 distributed trap scenarios have reproducible fixture repos and deterministic scoring rubrics.
- [ ] Offline eval suite proves naive baseline artifacts fail the traps while MCP-guided artifacts pass every gate.
- [ ] Comparison report outputs clear JSON and Markdown scorecards.
- [ ] `npm run check` passes with 0 warnings.

## Metadata

- **Labels:** `area:evals`, `type:test`, `priority:p1-must`, `size:l`, `copilot-ready`
- **Milestone:** `M4 - Verification Gate, Chaos Specifier, Prompts/Resources & Agent Eval Harness`
- **Dependencies:** #23 (`I4.1`), #24 (`I4.2`)

---

### Issue #26 (`I4.4`)

**Title:** Configure GitHub Actions CI pipeline and release verification

**Epic:** #5 (`E5`)

## Goal

Set up the GitHub Actions CI workflow so every pull request and push to `main` automatically runs typechecking, Biome lint/format checks (`--error-on-warnings`), architectural layer-boundary self-checks, the full Vitest suite, offline eval tests, and an `npx`/CLI `stdio` MCP smoke test—enabling safe GitOps merges per [SF.MD](../../SF.MD).

## Read These Existing Files First

- `SF.MD` (Merge rules: required CI checks; `ci/` branch type)
- `package.json` `[CONFIRM PATH]`
- `tests/architecture/layer-boundaries.test.ts` `[CONFIRM PATH]`
- `tests/mcp/server-smoke.test.ts` `[CONFIRM PATH]`

## Architecture & Safety Rules (Must-Follow)

1. **Layer boundaries:** CI verifies `tests/architecture/layer-boundaries.test.ts` passes on every PR.
2. **Security rules:** Pin GitHub Action versions (e.g., `actions/checkout@v4`, `actions/setup-node@v4`), set minimal `permissions: { contents: read }`, and require zero secrets for CI execution.
3. **Data-handling rules:** Test built artifact (`npm run build` -> `node dist/cli/index.js --help` and MCP `stdio` initialize handshake) so packaging regressions are caught before merge.
4. **Build gates:** Every job fails on any compiler, lint, format, or test warning.

## Step-by-Step Implementation Plan

### Step 1: GitHub Actions Workflow (`.github/workflows`)

- Create `.github/workflows/ci.yml` `[CONFIRM PATH]` running on `pull_request` and `push` (`main`) across `ubuntu-latest` and `macos-latest` with Node `22`:
  - `npm ci`
  - `npm run typecheck`
  - `npm run lint` (`biome check --error-on-warnings`)
  - `npm run build`
  - `npm test` (unit, integration, layer-boundaries, offline evals)
  - CLI & `stdio` MCP binary smoke check (`node dist/cli/index.js --help` + JSON-RPC `initialize` probe).

### Step 2: README Quickstart & Self-Brain Dogfooding (`root`)

- Update/create `README.md` `[CONFIRM PATH]` documenting installation (`npx @engineering-brain/mcp init`), MCP client configs (Claude Code, Cursor, Codex, Antigravity), and architecture links.

### Final Step: Tests & Local CI Verification

- Run the exact CI commands locally (`npm run check && npm run build`) and verify `node dist/cli/index.js --help` exits `0`.

## Acceptance Criteria

- [ ] `.github/workflows/ci.yml` runs typecheck, Biome zero-warning check, build, full Vitest suite, and compiled CLI smoke check on Ubuntu and macOS.
- [ ] Minimal `contents: read` permissions and zero external secrets are required.
- [ ] `README.md` provides accurate setup instructions matching the compiled CLI entrypoint.
- [ ] All local CI commands pass with 0 warnings.

## Metadata

- **Labels:** `area:ci`, `type:ci`, `priority:p1-must`, `size:s`, `copilot-ready`
- **Milestone:** `M4 - Verification Gate, Chaos Specifier, Prompts/Resources & Agent Eval Harness`
- **Dependencies:** #6 (`I1.1`), #25 (`I4.3`)
