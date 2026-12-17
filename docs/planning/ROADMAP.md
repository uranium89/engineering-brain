# Engineering Brain MCP — Master Roadmap & Issue Dependency DAG

This roadmap organizes the build of **Engineering Brain MCP** into **5 Milestones**, **6 Epics**, and **25 GitHub-ready Issues**, formatted to comply with [prompts/create-issue.md](../../prompts/create-issue.md) and executable sequentially or in parallel waves using the GitOps workflow in [SF.MD](../../SF.MD).

> **GitHub Issue Mapping:** Issues `#1`–`#5` and `#49` are Epics (`E1`–`E6`), `#6`–`#26` are Child Issues (`I1.1`–`I4.4`), and `#50`–`#53` are Docker Deployment Issues (`I5.1`–`I5.4`) on `uranium89/engineering-brain`.

---

## Milestones & Epics Overview

### M1 - Core MCP Server, 3-Tier Memory & Risk-Tiered Triage

Ships a working `npx`-installable Zero-LLM TypeScript MCP server over `stdio`, backed by a path-safe SQLite FTS5 cache, a 3-tier Markdown/YAML knowledge store with `draft`/`active` promotion, a risk-tiered workflow state machine, the `brain_triage` / `brain_memory` / `brain_waiver` tools, and an `init` CLI command that configures any coding agent (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`, `copilot-instructions.md`).

- **Epic #1 (`E1`):** Foundation, Storage & Risk-Tiered Gatekeeper (#6 `I1.1` -> #11 `I1.6`)
- **Spec file:** [M1-core-mcp-and-triage.md](./M1-core-mcp-and-triage.md)

### M2 - Polyglot Static Indexer, Multi-Repo Topology & Boundary Guardrails

Ships an incremental `web-tree-sitter` WASM AST indexer covering Go, TypeScript/JS, Python, Rust, Java, and C#, an infrastructure scanner (Dockerfile, Kubernetes/Helm, Terraform), cross-repo system linking, and the `brain_topology` (blast radius) and `brain_boundary_check` tools.

- **Epic #2 (`E2`):** Static AST Engine, System Topology & Architecture Boundaries (#12 `I2.1` -> #16 `I2.5`)
- **Spec file:** [M2-static-indexer-and-boundaries.md](./M2-static-indexer-and-boundaries.md)

### M3 - Distributed Systems Rigor Engines & Spec/GitOps Pipeline

Ships the "Principal Distributed Systems Engineer" engines: `brain_architect` (ADRs + CAP/PACELC + playbooks), `brain_fmea_gate` (idempotency, retries, circuit breakers, backpressure, outbox/saga, fencing tokens), `brain_capacity` (QPS, storage, hot-shard, connection pool, queue lag, p99 fan-out), `brain_contract_check` (Protobuf, OpenAPI, AsyncAPI, SQL expand-and-contract), and `brain_spec` (Milestone/Epic/Issue generator + DAG validator + optional `gh` CLI bridge).

- **Epic #3 (`E3`):** Distributed Design, FMEA, Capacity & Contract Evolution (#17 `I3.1` -> #20 `I3.4`)
- **Epic #4 (`E4`):** Agent-Ready Issue Specifier & GitOps DAG Bridge (#21 `I3.5` -> #22 `I3.6`)
- **Spec file:** [M3-distributed-rigor-and-specs.md](./M3-distributed-rigor-and-specs.md)

### M4 - Verification Gate, Chaos Specifier, Prompts/Resources & Agent Eval Harness

Ships the adversarial `brain_verify_gate` (including Chaos/Fault-Injection/Load test specifications), MCP Resources and Prompts, an A/B Agent Benchmark Eval Harness proving uplift on ordinary models, and the full CI pipeline.

- **Epic #5 (`E5`):** Adversarial Verification, MCP Ergonomics & Benchmark Proof (#23 `I4.1` -> #26 `I4.4`)
- **Spec file:** [M4-verify-chaos-and-eval-harness.md](./M4-verify-chaos-and-eval-harness.md)

### M5 - Docker Deployment & Containerized MCP Distribution

Ships a hardened, non-root `node:22-bookworm-slim` multi-stage Docker image, `ENGINEERING_BRAIN_HOME` + graceful SQLite WAL shutdown, `init --runtime docker` snippets, `docker-compose.yml`, and hardened `stdio` MCP container smoke tests + GHCR release publishing in CI.

- **Epic #49 (`E6`):** Docker Deployment & Containerized MCP Distribution (#50 `I5.1` -> #53 `I5.4`)
- **Spec file:** [M5-docker-deployment.md](./M5-docker-deployment.md)

---

## Master Execution Plan & Dependency Graph (Per `SF.MD`)

| Order | ID           | Title                                                                | Type / Branch Prefix | Commit  | Dependencies  | Merge Rule       |
| ----- | ------------ | -------------------------------------------------------------------- | -------------------- | ------- | ------------- | ---------------- |
| 1     | #6 (`I1.1`)  | Bootstrap TypeScript project, Biome, Vitest, and layer-boundary gate | `build/`             | `build` | None          | Agent (after CI) |
| 2     | #7 (`I1.2`)  | Implement path-guard, file-lock, and SQLite FTS5 cache store         | `feat/`              | `feat`  | #6            | Agent (after CI) |
| 3     | #8 (`I1.3`)  | Implement 3-tier Markdown/YAML memory store and workspace registry   | `feat/`              | `feat`  | #7            | Agent (after CI) |
| 4     | #9 (`I1.4`)  | Implement pure domain risk classifier and workflow state machine     | `feat/`              | `feat`  | #6            | Agent (after CI) |
| 5     | #10 (`I1.5`) | Implement triage, memory, waiver services and MCP stdio server       | `feat/`              | `feat`  | #8, #9        | Agent (after CI) |
| 6     | #11 (`I1.6`) | Implement CLI init bootstrapper and agent instruction snippets       | `feat/`              | `feat`  | #10           | Agent (after CI) |
| 7     | #12 (`I2.1`) | Build web-tree-sitter WASM loader and incremental file-hash indexer  | `feat/`              | `feat`  | #7            | Agent (after CI) |
| 8     | #13 (`I2.2`) | Implement polyglot import and symbol extractors                      | `feat/`              | `feat`  | #12           | Agent (after CI) |
| 9     | #14 (`I2.3`) | Implement infra topology scanner and cross-repo workspace linker     | `feat/`              | `feat`  | #8, #12       | Agent (after CI) |
| 10    | #15 (`I2.4`) | Implement brain_topology service and blast-radius tool               | `feat/`              | `feat`  | #10, #13, #14 | Agent (after CI) |
| 11    | #16 (`I2.5`) | Implement declarative boundary evaluator and brain_boundary_check    | `feat/`              | `feat`  | #10, #13      | Agent (after CI) |
| 12    | #17 (`I3.1`) | Build distributed systems playbooks and brain_architect tool         | `feat/`              | `feat`  | #10, #15      | Agent (after CI) |
| 13    | #18 (`I3.2`) | Implement brain_fmea_gate distributed invariants hard gate           | `feat/`              | `feat`  | #10, #17      | Agent (after CI) |
| 14    | #19 (`I3.3`) | Implement deterministic brain_capacity and p99 calculator            | `feat/`              | `feat`  | #10           | Agent (after CI) |
| 15    | #20 (`I3.4`) | Implement contract parsers and brain_contract_check tool             | `feat/`              | `feat`  | #10, #15      | Agent (after CI) |
| 16    | #21 (`I3.5`) | Implement brain_spec issue generator and SF.MD DAG validator         | `feat/`              | `feat`  | #10, #15, #17 | Agent (after CI) |
| 17    | #22 (`I3.6`) | Implement optional gh CLI GitHub Issues and PR sync bridge           | `feat/`              | `feat`  | #21           | Agent (after CI) |
| 18    | #23 (`I4.1`) | Implement chaos test specifier and brain_verify_gate hard gate       | `feat/`              | `feat`  | #16, #18, #20 | Agent (after CI) |
| 19    | #24 (`I4.2`) | Expose MCP Resources and workflow Prompts                            | `feat/`              | `feat`  | #17, #21, #23 | Agent (after CI) |
| 20    | #25 (`I4.3`) | Build Agent Benchmark Eval Harness for distributed trap scenarios    | `test/`              | `test`  | #23, #24      | Agent (after CI) |
| 21    | #26 (`I4.4`) | Configure GitHub Actions CI pipeline and release verification        | `ci/`                | `ci`    | #6, #25       | Agent (after CI) |
| 22    | #50 (`I5.1`) | Support ENGINEERING_BRAIN_HOME and graceful SQLite shutdown          | `feat/`              | `feat`  | #7, #8, #10   | Agent (after CI) |
| 23    | #51 (`I5.2`) | Add multi-stage Dockerfile, .dockerignore, and non-root runtime      | `build/`             | `build` | #6, #50       | Agent (after CI) |
| 24    | #52 (`I5.3`) | Add Docker MCP config to CLI init and docker-compose setup           | `feat/`              | `feat`  | #11, #51      | Agent (after CI) |
| 25    | #53 (`I5.4`) | Add Docker build, hardening, and MCP stdio smoke tests to CI         | `ci/`                | `ci`    | #26, #51      | Agent (after CI) |

```mermaid
flowchart TD
  I1_1["I1.1 Bootstrap TS/Biome/Vitest"] --> I1_2["I1.2 PathGuard/Lock/SQLite"]
  I1_1 --> I1_4["I1.4 Risk & State Machine"]
  I1_2 --> I1_3["I1.3 3-Tier Memory Store"]
  I1_3 --> I1_5["I1.5 MCP Server & Triage/Memory/Waiver"]
  I1_4 --> I1_5
  I1_5 --> I1_6["I1.6 CLI init Bootstrapper"]

  I1_2 --> I2_1["I2.1 Tree-sitter Incremental Indexer"]
  I2_1 --> I2_2["I2.2 Polyglot Extractors"]
  I1_3 --> I2_3["I2.3 Infra Scanner & Repo Linker"]
  I2_1 --> I2_3
  I1_5 --> I2_4["I2.4 brain_topology & Blast Radius"]
  I2_2 --> I2_4
  I2_3 --> I2_4
  I1_5 --> I2_5["I2.5 brain_boundary_check"]
  I2_2 --> I2_5

  I2_4 --> I3_1["I3.1 Playbooks & brain_architect"]
  I3_1 --> I3_2["I3.2 brain_fmea_gate"]
  I1_5 --> I3_3["I3.3 brain_capacity"]
  I2_4 --> I3_4["I3.4 brain_contract_check"]
  I3_1 --> I3_5["I3.5 brain_spec & DAG"]
  I3_5 --> I3_6["I3.6 Optional gh Bridge"]

  I2_5 --> I4_1["I4.1 Chaos & brain_verify_gate"]
  I3_2 --> I4_1
  I3_4 --> I4_1
  I4_1 --> I4_2["I4.2 MCP Resources & Prompts"]
  I4_2 --> I4_3["I4.3 Agent Eval Harness"]
  I4_3 --> I4_4["I4.4 GitHub Actions CI"]

  I1_2 --> I5_1["I5.1 ENGINEERING_BRAIN_HOME & WAL Shutdown"]
  I1_3 --> I5_1
  I1_5 --> I5_1
  I1_1 --> I5_2["I5.2 Multi-Stage Dockerfile"]
  I5_1 --> I5_2
  I1_6 --> I5_3["I5.3 CLI init --runtime docker & Compose"]
  I5_2 --> I5_3
  I4_4 --> I5_4["I5.4 CI Docker Smoke & GHCR Publish"]
  I5_2 --> I5_4
```

---

## GitOps Execution Notes

1. Before starting `I1.1`, ensure branch protection / CI checks are understood; note `I4.4` adds the full GitHub Actions workflow, while `I1.1` defines local `npm run check` (`tsc`, `biome`, `vitest`).
2. Follow `<type>/<issue-number>-<short-slug>` branch naming from [SF.MD](../../SF.MD) (e.g., `build/1-bootstrap-ts-project`, `feat/2-sqlite-path-guard`).
3. Every PR must keep layer boundaries intact (`src/domain` free of I/O; `src/mcp` free of SQL/AST logic).
