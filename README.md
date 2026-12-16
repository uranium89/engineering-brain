# Engineering Brain MCP

> A Zero-LLM MCP server that gives any coding agent the workflow discipline,
> codebase awareness, distributed-systems rigor and persistent architectural
> memory of a principal engineer.

[![CI](https://github.com/uranium89/engineering-brain/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/uranium89/engineering-brain/actions/workflows/ci.yml)

Engineering Brain never calls an LLM. It provides **cognitive scaffolding**
instead: a risk-tiered workflow state machine with hard gates, deterministic
static analysis, contract compatibility checks, capacity math, and a
three-tier knowledge store (built-in playbooks, global user brain, repo brain).

## Quickstart

```bash
# Run the MCP server (stdio) without installing anything
npx -y @engineering-brain/mcp serve

# Initialize a repository: .engineering-brain/ + agent instruction snippets
npx -y @engineering-brain/mcp init --repo . --system my-system --agents all
```

`init` is idempotent: it only touches the delimited
`<!-- engineering-brain:start --> ... <!-- engineering-brain:end -->` block in
`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/engineering-brain.mdc` and
`.github/copilot-instructions.md`, never your own instructions.

### MCP client configuration

```json
{
  "mcpServers": {
    "engineering-brain": {
      "command": "npx",
      "args": ["-y", "@engineering-brain/mcp", "serve"]
    }
  }
}
```

- **Claude Code / Claude Desktop**: add the JSON above to your MCP config.
- **Cursor**: Settings -> MCP -> add the same `mcpServers` entry.
- **Codex**: add the entry to your Codex MCP configuration.
- **Antigravity**: add the entry to its MCP server settings.

## Tools

`brain_triage`, `brain_topology`, `brain_boundary_check`, `brain_architect`,
`brain_capacity`, `brain_fmea_gate`, `brain_contract_check`, `brain_spec`,
`brain_verify_gate`, `brain_memory` and `brain_waiver` - plus MCP Resources
(`brain://workspace/*`, `brain://playbooks/*`) and Prompts
(`architect-system`, `plan-issues`, `review-distributed`).

## Other commands

```bash
engineering-brain link-repo <system-name> <repo-path...>  # multi-repo workspace
engineering-brain eval --offline [--json] [--out <dir>]    # deterministic benchmark
```

## Development

```bash
npm ci
npm run check   # typecheck + Biome (zero warnings) + full Vitest suite
npm run build   # emits dist/ (cli at dist/src/cli/index.js)
node dist/src/cli/index.js eval --offline   # deterministic benchmark scorecard
```

Architecture and design docs:

- [docs/architecture.md](docs/architecture.md)
- [docs/planning](docs/planning)
- [prompts/create-issue.md](prompts/create-issue.md)
- [SF.MD](SF.MD) - GitOps workflow and branch types

License: MIT.
