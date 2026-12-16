import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowSession } from "../../src/domain/workflow/state-machine.js";
import {
  type BrainRuntime,
  createBrainRuntime,
  createBrainServer,
} from "../../src/mcp/server.js";

let repoRoot: string;
let runtime: BrainRuntime;
let client: Client;

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  const text = content.find((item) => item.type === "text")?.text;
  if (text === undefined) {
    throw new Error("tool result had no text content");
  }
  return text;
}

function readSession(sessionId: string): WorkflowSession {
  const path = join(
    repoRoot,
    ".engineering-brain",
    "sessions",
    `${sessionId}.json`,
  );
  return JSON.parse(readFileSync(path, "utf8")) as WorkflowSession;
}

beforeEach(async () => {
  repoRoot = mkdtempSync(join(tmpdir(), "eb-mcp-"));
  runtime = createBrainRuntime({
    repoRoot,
    cacheDbPath: join(repoRoot, ".cache", "index.sqlite"),
    globalRoot: join(repoRoot, ".global"),
  });
  const server = createBrainServer(runtime.context);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test-client", version: "0.1.0" });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  runtime.close();
  rmSync(repoRoot, { recursive: true, force: true });
});

describe("brain MCP server", () => {
  it("registers the brain tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "brain_architect",
      "brain_boundary_check",
      "brain_capacity",
      "brain_contract_check",
      "brain_fmea_gate",
      "brain_memory",
      "brain_spec",
      "brain_topology",
      "brain_triage",
      "brain_verify_gate",
      "brain_waiver",
    ]);
  });

  it("classifies a Tier 2 task and persists the session", async () => {
    const result = await client.callTool({
      name: "brain_triage",
      arguments: {
        summary: "Fix kafka retry storm in ledger consumer",
        touchedPaths: ["src/ledger/consumer.ts"],
      },
    });
    expect(result.isError).toBeFalsy();
    const payload = JSON.parse(textOf(result)) as {
      sessionId: string;
      riskTier: number;
      requiredGates: string[];
      nextToolToCall: string;
      activeInvariantsSummary: string[];
    };
    expect(payload.riskTier).toBe(2);
    expect(payload.requiredGates).toHaveLength(9);
    expect(payload.nextToolToCall).toBe("brain_topology");
    expect(payload.activeInvariantsSummary).toEqual([]);

    const session = readSession(payload.sessionId);
    expect(session.currentStage).toBe("TOPOLOGY");
    expect(session.gates.find((gate) => gate.gate === "TRIAGE")?.status).toBe(
      "PASS",
    );
  });

  it("fast-tracks a Tier 0 task to IMPLEMENT", async () => {
    const result = await client.callTool({
      name: "brain_triage",
      arguments: {
        summary: "Fix typo in docs",
        touchedPaths: ["docs/architecture.md"],
      },
    });
    const payload = JSON.parse(textOf(result)) as {
      sessionId: string;
      riskTier: number;
      nextToolToCall: string;
    };
    expect(payload.riskTier).toBe(0);
    expect(payload.nextToolToCall).toBe("brain_verify_gate");
    expect(readSession(payload.sessionId).currentStage).toBe("IMPLEMENT");
  });

  it("surfaces matching active invariants", async () => {
    await runtime.context.memoryService.proposeDraft({
      tier: "repo",
      id: "inv-idem",
      kind: "invariant",
      title: "Idempotency before retries",
      body: "Store the idempotency key before retrying a payment.",
      tags: ["payments", "idempotency"],
    });
    await runtime.context.memoryService.promote("repo", "inv-idem", "vinh");
    const result = await client.callTool({
      name: "brain_triage",
      arguments: {
        summary: "Fix payment retry handling",
        touchedPaths: ["src/payments/retry.ts"],
      },
    });
    const payload = JSON.parse(textOf(result)) as {
      activeInvariantsSummary: string[];
    };
    expect(payload.activeInvariantsSummary).toEqual([
      "[inv-idem] Idempotency before retries",
    ]);
  });

  it("proposes drafts only and finds them via FTS search", async () => {
    const propose = await client.callTool({
      name: "brain_memory",
      arguments: {
        action: "propose",
        tier: "repo",
        entry: {
          id: "adr-1",
          kind: "adr",
          title: "Use transactional outbox",
          body: "Never dual-write database and Kafka in one transaction.",
          tags: ["messaging", "outbox"],
        },
      },
    });
    const proposed = JSON.parse(textOf(propose)) as {
      document: { status: string };
      filePath: string;
    };
    expect(proposed.document.status).toBe("draft");
    expect(existsSync(proposed.filePath)).toBe(true);

    const search = await client.callTool({
      name: "brain_memory",
      arguments: { action: "search", query: "outbox" },
    });
    const hits = JSON.parse(textOf(search)) as Array<{ id: string }>;
    expect(hits[0]?.id).toBe("adr-1");

    const list = await client.callTool({
      name: "brain_memory",
      arguments: { action: "list", tier: "repo", status: "draft" },
    });
    expect(JSON.parse(textOf(list))).toHaveLength(1);
  });

  it("requires an approver to promote and then marks the entry active", async () => {
    await client.callTool({
      name: "brain_memory",
      arguments: {
        action: "propose",
        tier: "repo",
        entry: {
          id: "les-1",
          kind: "lesson",
          title: "Retry storm",
          body: "Unbounded retries amplified an outage.",
        },
      },
    });
    const rejected = await client.callTool({
      name: "brain_memory",
      arguments: { action: "promote", tier: "repo", id: "les-1" },
    });
    expect(rejected.isError).toBe(true);

    const promoted = await client.callTool({
      name: "brain_memory",
      arguments: {
        action: "promote",
        tier: "repo",
        id: "les-1",
        approver: "vinh",
      },
    });
    expect((JSON.parse(textOf(promoted)) as { status: string }).status).toBe(
      "active",
    );
  });

  it("grants a scoped waiver and records it in the session", async () => {
    const triage = await client.callTool({
      name: "brain_triage",
      arguments: {
        summary: "Tune retry budget",
        touchedPaths: ["src/retry.ts"],
        crossesServiceBoundary: true,
      },
    });
    const { sessionId } = JSON.parse(textOf(triage)) as { sessionId: string };

    const waiver = await client.callTool({
      name: "brain_waiver",
      arguments: {
        sessionId,
        gate: "ARCHITECT",
        reason: "Design was already approved in ADR-12",
        scope: "session",
        expiresAfterStage: "SPEC",
        grantedBy: "vinh",
      },
    });
    expect(waiver.isError).toBeFalsy();
    const payload = JSON.parse(textOf(waiver)) as {
      waiver: { gate: string; reason: string };
    };
    expect(payload.waiver.gate).toBe("ARCHITECT");
    expect(readSession(sessionId).waivers).toHaveLength(1);

    const forbidden = await client.callTool({
      name: "brain_waiver",
      arguments: {
        sessionId,
        gate: "VERIFY",
        reason: "Tests are failing but I want to skip them",
        scope: "session",
        expiresAfterStage: "DONE",
        grantedBy: "vinh",
        buildTestFailures: true,
      },
    });
    expect(forbidden.isError).toBe(true);
    expect(textOf(forbidden)).toContain("Cannot waive VERIFY");
  });

  it("never writes to stdout while serving tool calls", async () => {
    const spy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    try {
      await client.callTool({
        name: "brain_triage",
        arguments: { summary: "typo", touchedPaths: ["docs/a.md"] },
      });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
