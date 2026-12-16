import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type BrainRuntime,
  createBrainRuntime,
  createBrainServer,
} from "../../src/mcp/server.js";

let sandbox: string;
let runtime: BrainRuntime;
let client: Client;

function textOfContents(
  result: Awaited<ReturnType<Client["readResource"]>>,
): string {
  const first = result.contents[0];
  if (first === undefined || !("text" in first)) {
    throw new Error("expected text resource content");
  }
  return first.text;
}

function promptTextOf(
  result: Awaited<ReturnType<Client["getPrompt"]>>,
): string {
  return result.messages
    .map((message) =>
      message.content.type === "text" ? message.content.text : "",
    )
    .join("\n");
}

beforeEach(async () => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-resources-"));
  runtime = createBrainRuntime({
    repoRoot: sandbox,
    cacheDbPath: join(sandbox, ".cache", "index.sqlite"),
    globalRoot: join(sandbox, ".global"),
  });
  const server = createBrainServer(runtime.context);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "resources-test", version: "0.1.0" });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  runtime.close();
  rmSync(sandbox, { recursive: true, force: true });
});

describe("MCP resources", () => {
  it("lists workspace resources and the playbook template", async () => {
    const { resources } = await client.listResources();
    expect(resources.map((resource) => resource.uri)).toEqual(
      expect.arrayContaining([
        "brain://workspace/invariants",
        "brain://workspace/adrs",
        "brain://workspace/topology",
      ]),
    );
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(
      resourceTemplates.some((template) =>
        template.uriTemplate.includes("brain://playbooks/{slug}"),
      ),
    ).toBe(true);
  });

  it("reads active invariants and ADRs", async () => {
    const empty = JSON.parse(
      textOfContents(
        await client.readResource({ uri: "brain://workspace/invariants" }),
      ),
    ) as { invariants: unknown[] };
    expect(empty.invariants).toEqual([]);

    await runtime.context.memoryService.proposeDraft({
      tier: "repo",
      id: "inv-writer",
      kind: "invariant",
      title: "Single writer for ledger",
      body: "Only ledger-service writes the ledger table.",
      tags: ["ownership"],
    });
    await runtime.context.memoryService.promote("repo", "inv-writer", "vinh");
    await runtime.context.memoryService.proposeDraft({
      tier: "repo",
      id: "adr-outbox",
      kind: "adr",
      title: "Use the outbox",
      body: "Publish events through the outbox.",
    });
    await runtime.context.memoryService.promote("repo", "adr-outbox", "vinh");

    const invariants = JSON.parse(
      textOfContents(
        await client.readResource({ uri: "brain://workspace/invariants" }),
      ),
    ) as { invariants: Array<{ id: string }> };
    expect(invariants.invariants.map((entry) => entry.id)).toEqual([
      "inv-writer",
    ]);

    const adrs = JSON.parse(
      textOfContents(
        await client.readResource({ uri: "brain://workspace/adrs" }),
      ),
    ) as { adrs: Array<{ id: string }> };
    expect(adrs.adrs.map((entry) => entry.id)).toEqual(["adr-outbox"]);
  });

  it("reads full playbook markdown", async () => {
    const result = await client.readResource({
      uri: "brain://playbooks/transactional-outbox-inbox",
    });
    const text = textOfContents(result);
    expect(text).toContain("# Transactional Outbox & Inbox");
    expect(text).toContain("## Invariants");
    expect(text).toContain("## Trade-offs");
  });

  it("rejects unknown and traversal-like brain:// URIs", async () => {
    for (const uri of [
      "brain://workspace/secrets",
      "brain://workspace/../../etc/passwd",
      "brain://playbooks/does-not-exist",
      "brain://playbooks/../../etc/passwd",
      "brain://unknown/thing",
    ]) {
      await expect(client.readResource({ uri }), uri).rejects.toThrow();
    }
  });
});

describe("MCP prompts", () => {
  it("lists the three workflow prompts", async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((prompt) => prompt.name).sort()).toEqual([
      "architect-system",
      "plan-issues",
      "review-distributed",
    ]);
  });

  it("architect-system steers the exact gated tool sequence", async () => {
    const result = await client.getPrompt({
      name: "architect-system",
      arguments: { problem: "payment retries double-spend" },
    });
    const text = promptTextOf(result);
    const order = [
      "brain_triage",
      "brain_topology",
      "brain_architect",
      "brain_capacity",
      "brain_fmea_gate",
    ].map((tool) => text.indexOf(tool));
    for (const [index, position] of order.entries()) {
      expect(position, `tool ${index}`).toBeGreaterThanOrEqual(0);
      if (index > 0) {
        expect(position).toBeGreaterThan(order[index - 1] ?? 0);
      }
    }
    expect(text).toContain("payment retries double-spend");
  });

  it("plan-issues and review-distributed reference their gated tools", async () => {
    const planning = promptTextOf(
      await client.getPrompt({
        name: "plan-issues",
        arguments: { design: "outbox design" },
      }),
    );
    expect(planning).toContain("brain_spec");
    expect(planning).toContain("create-issue.md");

    const review = promptTextOf(
      await client.getPrompt({
        name: "review-distributed",
        arguments: { change: "PR 42" },
      }),
    );
    expect(review).toContain("brain_boundary_check");
    expect(review).toContain("brain_contract_check");
    expect(review).toContain("brain_verify_gate");
  });
});
