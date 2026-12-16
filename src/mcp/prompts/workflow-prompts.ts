import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/** Guided, gated workflow prompts exposed over MCP. */
export function registerWorkflowPrompts(server: McpServer): void {
  server.registerPrompt(
    "architect-system",
    {
      title: "Architect a distributed system",
      description:
        "Run the full gated design sequence: triage, topology, architecture, capacity, FMEA.",
      argsSchema: {
        problem: z
          .string()
          .describe("The distributed system problem to design"),
      },
    },
    ({ problem }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Design a solution for: ${problem}

Follow the gated sequence exactly, stopping if a gate returns BLOCKED:
1. brain_triage with the problem summary and the paths you expect to touch.
2. brain_topology (action=impact) for the blast radius of those paths.
3. brain_architect with the consistency model, single-writer ownership, rejected alternatives and trade-offs.
4. brain_capacity for peak QPS, pool saturation, fan-out p99 and queue lag.
5. brain_fmea_gate with concrete idempotency, retry, overload and ordering evidence.

Never skip a gate and never waive VERIFY. Report the final PASS/BLOCKED status with the evidence.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "plan-issues",
    {
      title: "Plan issues from a design",
      description:
        "Break an approved design into create-issue.md-compliant, dependency-ordered issues with brain_spec.",
      argsSchema: {
        design: z.string().describe("Approved design or ADR summary"),
      },
    },
    ({ design }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Turn this design into an issue plan: ${design}

Use brain_spec to produce create-issue.md-compliant specs:
- Milestone with a short summary, and an Epic goal.
- One issue per independently mergeable change, each with Goal, Read These Existing Files First, Architecture & Safety Rules, Step-by-Step plan and Tests.
- Real file paths only: the tool verifies them against the workspace index and annotates [CONFIRM PATH] / [NEW FILE].
- Declare dependsOn so the DAG is acyclic and every issue follows its blockers.
- Use the SF.MD branch types; any release issue is human-merged.

Return the dependency order and the generated spec path.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "review-distributed",
    {
      title: "Review a distributed change",
      description:
        "Review a change through the boundary, contract and final verification gates.",
      argsSchema: {
        change: z.string().describe("Change/PR to review"),
      },
    },
    ({ change }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Review this distributed change: ${change}

Run the gates in order:
1. brain_boundary_check - fix every layer/service/single-writer violation.
2. brain_contract_check - detect breaking proto/OpenAPI/AsyncAPI/SQL changes and follow the expand-and-contract plan.
3. brain_verify_gate - submit build/test evidence with zero skipped assertions and Tier 2 chaos coverage.

Summarize each gate's status, every violation with its suggested fix, and the final verification receipt.`,
          },
        },
      ],
    }),
  );
}
