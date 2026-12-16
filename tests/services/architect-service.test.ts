import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceTo,
  recordGateOutcome,
} from "../../src/domain/workflow/state-machine.js";
import { listPlaybooks, matchPlaybooks } from "../../src/knowledge/registry.js";
import { ArchitectService } from "../../src/services/architect-service.js";
import { SessionStore } from "../../src/services/session-store.js";
import { TriageService } from "../../src/services/triage-service.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";

let sandbox: string;
let repoRoot: string;
let store: SqliteCacheStore;
let sessionStore: SessionStore;
let memoryRepository: MemoryRepository;
let service: ArchitectService;

beforeEach(async () => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-architect-"));
  repoRoot = join(sandbox, "app");
  store = new SqliteCacheStore();
  store.open(join(sandbox, "cache", "index.sqlite"));
  store.upsertIndexedFile({
    repoId: "app-12345678",
    filePath: "src/ledger.ts",
    sha256: "hash",
    mtimeMs: 1,
    language: "typescript",
  });
  sessionStore = new SessionStore(repoRoot);
  memoryRepository = new MemoryRepository({
    repoRoot,
    globalRoot: join(sandbox, "global"),
    cacheStore: store,
  });
  await memoryRepository.initRepoBrain(repoRoot, {
    version: 1,
    systemName: "app",
    repos: [{ name: "app", path: repoRoot }],
    riskOverrides: {},
    boundaryRules: [],
  });
  service = new ArchitectService({
    repoRoot,
    memoryRepository,
    sessionStore,
    cacheStore: store,
  });
});

afterEach(() => {
  store.close();
  rmSync(sandbox, { recursive: true, force: true });
});

describe("playbook registry", () => {
  it("exposes all six core playbooks", () => {
    expect(listPlaybooks()).toHaveLength(6);
  });

  it("matches deterministically by domain keywords", () => {
    const cases: Array<[string, string]> = [
      ["dual write outbox kafka relay", "transactional-outbox-inbox"],
      ["saga compensation orchestration", "saga-orchestration-vs-choreography"],
      [
        "idempotency double spend ledger payment",
        "idempotent-consumer-and-ledger",
      ],
      ["shard hot partition skew", "partitioning-and-hot-shards"],
      ["distributed lock lease fencing token", "distributed-locks-and-fencing"],
      [
        "zero downtime migration expand contract",
        "zero-downtime-expand-contract",
      ],
    ];
    for (const [query, expected] of cases) {
      expect(matchPlaybooks(query)[0]?.id, query).toBe(expected);
      expect(matchPlaybooks(query)).toEqual(matchPlaybooks(query));
    }
  });
});

describe("ArchitectService", () => {
  it("rejects vague problem statements with targeted questions", async () => {
    const response = await service.architect({ problemStatement: "" });
    expect(response.status).toBe("NEEDS_INPUT");
    expect(response.adr).toBeUndefined();
    expect(response.clarifyingQuestions.join(" ")).toContain(
      "Describe the problem",
    );
    expect(response.clarifyingQuestions.join(" ")).toContain(
      "consistency model",
    );
  });

  it("rejects Tier 2 designs missing rejected alternatives or ownership", async () => {
    const response = await service.architect({
      problemStatement: "Redesign the payments ledger for concurrent retries",
      consistencyChoice: "CP",
      riskTier: 2,
    });
    expect(response.status).toBe("NEEDS_INPUT");
    const joined = response.clarifyingQuestions.join(" ");
    expect(joined).toContain("rejected alternatives");
    expect(joined).toContain("single-writer ownership");
  });

  it("validates affected paths against the indexed workspace", async () => {
    const response = await service.architect({
      problemStatement: "Add a cache in front of the ledger reads",
      consistencyChoice: "AP",
      affectedPaths: ["src/missing.ts"],
    });
    expect(response.status).toBe("NEEDS_INPUT");
    expect(response.clarifyingQuestions.join(" ")).toContain(
      "not an indexed workspace file",
    );

    const valid = await service.architect({
      problemStatement: "Add a cache in front of the ledger reads",
      consistencyChoice: "AP",
      affectedPaths: ["src/ledger.ts"],
    });
    expect(valid.status).toBe("PASS");
  });

  it("writes a draft ADR for a complete Tier 1 design", async () => {
    const response = await service.architect({
      problemStatement: "Add a read-through cache for ledger balances",
      consistencyChoice: "AP",
      selectedPatterns: ["idempotency"],
      rejectedAlternatives: ["No cache"],
    });
    expect(response.status).toBe("PASS");
    expect(response.playbooks.length).toBeGreaterThan(0);
    expect(response.adr?.status).toBe("draft");
    expect(response.session).toBeUndefined();
    const adrPath = response.adr?.filePath ?? "";
    expect(existsSync(adrPath)).toBe(true);
    const content = readFileSync(adrPath, "utf8");
    expect(content).toContain("status: draft");
    expect(content).toContain("## Rejected alternatives");
    expect(content).toContain("## Playbook invariants to enforce");
  });

  it("advances the ARCHITECT stage for a complete Tier 2 design", async () => {
    const triage = new TriageService(sessionStore, memoryRepository);
    const triaged = await triage.runTriage({
      summary: "Cross-service ledger redesign",
      touchedPaths: ["src/ledger.ts"],
      crossesServiceBoundary: true,
    });
    let session = await sessionStore.load(triaged.sessionId);
    if (session === null) {
      throw new Error("session missing");
    }
    session = recordGateOutcome(session, {
      gate: "TOPOLOGY",
      status: "PASS",
      summary: "reviewed",
    });
    session = advanceTo(session, "ARCHITECT");
    await sessionStore.save(session);

    const response = await service.architect({
      sessionId: triaged.sessionId,
      problemStatement: "Redesign the ledger to avoid double spend on retries",
      consistencyChoice: "CP (PACELC: PC)",
      singleWriterOwners: [{ resource: "ledger", owner: "ledger-service" }],
      selectedPatterns: ["outbox"],
      rejectedAlternatives: ["2PC across services", "Optimistic writes only"],
      tradeoffs: ["Higher latency for linearizable ledger writes"],
      affectedPaths: ["src/ledger.ts"],
    });
    expect(response.status).toBe("PASS");
    expect(response.playbooks.map((playbook) => playbook.id)).toContain(
      "transactional-outbox-inbox",
    );
    expect(response.session?.status).toBe("PASS");
    expect(response.session?.advanced).toBe(true);
    expect(response.session?.currentStage).toBe("FMEA");

    const persisted = await sessionStore.load(triaged.sessionId);
    expect(persisted?.currentStage).toBe("FMEA");
    expect(
      persisted?.gates.find((gate) => gate.gate === "ARCHITECT")?.status,
    ).toBe("PASS");
  });

  it("rejects unknown sessions", async () => {
    await expect(
      service.architect({
        sessionId: "ses-nope",
        problemStatement: "Something valid enough",
        consistencyChoice: "CP",
      }),
    ).rejects.toThrow("Unknown session");
  });
});
