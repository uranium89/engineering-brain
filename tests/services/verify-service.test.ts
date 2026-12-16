import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceTo,
  recordGateOutcome,
  requiredStagesForTier,
} from "../../src/domain/workflow/state-machine.js";
import { BoundaryService } from "../../src/services/boundary-service.js";
import { ContractService } from "../../src/services/contract-service.js";
import { SessionStore } from "../../src/services/session-store.js";
import { TopologyService } from "../../src/services/topology-service.js";
import { TriageService } from "../../src/services/triage-service.js";
import {
  type VerifyInput,
  VerifyService,
} from "../../src/services/verify-service.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";
import { WorkspaceRegistry } from "../../src/storage/workspace-registry.js";

let sandbox: string;
let repoRoot: string;
let store: SqliteCacheStore;
let sessionStore: SessionStore;
let triage: TriageService;
let service: VerifyService;

function write(relativePath: string, content: string): void {
  const absolute = join(repoRoot, relativePath);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, content);
}

async function prepareSessionAtVerify(): Promise<string> {
  const triaged = await triage.runTriage({
    summary: "Cross-service release",
    touchedPaths: ["src/index.ts"],
    crossesServiceBoundary: true,
  });
  let session = await sessionStore.load(triaged.sessionId);
  if (session === null) {
    throw new Error("missing session");
  }
  for (const stage of requiredStagesForTier(2)) {
    if (stage === "DONE" || stage === "VERIFY") {
      break;
    }
    session = recordGateOutcome(session, {
      gate: stage,
      status: "PASS",
      summary: "prepared by test",
    });
  }
  session = advanceTo(session, "VERIFY");
  await sessionStore.save(session);
  return triaged.sessionId;
}

const CHAOS_FILE = "tests/chaos/queue.test.ts";

function baseInput(sessionId: string): VerifyInput {
  return {
    sessionId,
    buildAndTestCommands: [
      { command: "npm run check", exitCode: 0, skippedAssertions: 0 },
    ],
    touchedSubsystems: ["queue"],
    chaosTests: [
      {
        scenarioId: "duplicate_delivery",
        testFilePath: CHAOS_FILE,
        assertions: 4,
      },
      {
        scenarioId: "out_of_order_events",
        testFilePath: CHAOS_FILE,
        assertions: 3,
      },
      {
        scenarioId: "load_and_backpressure",
        testFilePath: CHAOS_FILE,
        assertions: 2,
      },
    ],
  };
}

beforeEach(async () => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-verify-"));
  repoRoot = join(sandbox, "app");
  mkdirSync(repoRoot, { recursive: true });
  write("src/index.ts", "export const app = 1;\n");
  write(CHAOS_FILE, "// chaos tests\n");
  store = new SqliteCacheStore();
  store.open(join(sandbox, "cache", "index.sqlite"));
  sessionStore = new SessionStore(repoRoot);
  const registry = new WorkspaceRegistry(join(sandbox, "registry.json"));
  await registry.registerWorkspace("app", [repoRoot]);
  const memoryRepository = new MemoryRepository({
    repoRoot,
    globalRoot: join(sandbox, "global"),
    cacheStore: store,
  });
  triage = new TriageService(sessionStore, memoryRepository);
  const topologyService = new TopologyService({
    repoRoot,
    store,
    sessionStore,
    workspaceRegistry: registry,
  });
  const boundaryService = new BoundaryService({
    repoRoot,
    store,
    sessionStore,
    workspaceRegistry: registry,
  });
  const contractService = new ContractService({
    repoRoot,
    sessionStore,
    topologyService,
  });
  service = new VerifyService({
    repoRoot,
    sessionStore,
    cacheStore: store,
    boundaryService,
    contractService,
  });
});

afterEach(() => {
  store.close();
  rmSync(sandbox, { recursive: true, force: true });
});

describe("VerifyService", () => {
  it("passes, transitions to DONE and writes a receipt when all evidence is sound", async () => {
    const sessionId = await prepareSessionAtVerify();
    const response = await service.verify(baseInput(sessionId));
    expect(response.status).toBe("PASS");
    expect(response.boundaryStatus).toBe("PASS");
    expect(response.contractStatus).toBe("SKIPPED");
    expect(response.session?.advanced).toBe(true);
    expect(response.session?.currentStage).toBe("DONE");
    expect(response.receiptPath).toBe(
      realpathSync(
        join(
          repoRoot,
          ".engineering-brain",
          "sessions",
          `${sessionId}-verify.json`,
        ),
      ),
    );
    expect(existsSync(response.receiptPath ?? "")).toBe(true);
    const receipt = JSON.parse(
      readFileSync(response.receiptPath ?? "", "utf8"),
    ) as { status: string; chaosMatrix: { scenarios: unknown[] } };
    expect(receipt.status).toBe("DONE");
    expect(receipt.chaosMatrix.scenarios).toHaveLength(3);
  });

  it("blocks on failing build/test evidence and never writes a receipt", async () => {
    const sessionId = await prepareSessionAtVerify();
    const input = baseInput(sessionId);
    input.buildAndTestCommands = [
      {
        command: "npm run check",
        exitCode: 2,
        outputSummary: "3 tests failed",
      },
    ];
    const response = await service.verify(input);
    expect(response.status).toBe("BLOCKED");
    expect(response.receiptPath).toBeUndefined();
    expect(response.draftLessonPrompt).toContain("Draft lesson learned");
    expect(response.session?.currentStage).toBe("VERIFY");
    const persisted = await sessionStore.load(sessionId);
    expect(
      persisted?.gates.find((gate) => gate.gate === "VERIFY")?.status,
    ).toBe("BLOCKED");
  });

  it("blocks on skipped assertions", async () => {
    const sessionId = await prepareSessionAtVerify();
    const input = baseInput(sessionId);
    input.buildAndTestCommands = [
      { command: "npm test", exitCode: 0, skippedAssertions: 2 },
    ];
    const response = await service.verify(input);
    expect(response.status).toBe("BLOCKED");
    expect(
      response.failedChecks.some((check) =>
        check.check.startsWith("skipped_assertions"),
      ),
    ).toBe(true);
  });

  it("blocks a Tier 2 session with missing chaos coverage", async () => {
    const sessionId = await prepareSessionAtVerify();
    const input = baseInput(sessionId);
    input.chaosTests = input.chaosTests?.slice(0, 1);
    const response = await service.verify(input);
    expect(response.status).toBe("BLOCKED");
    const checks = response.failedChecks.map((check) => check.check);
    expect(checks).toContain("chaos:out_of_order_events");
    expect(checks).toContain("chaos:load_and_backpressure");
  });

  it("blocks chaos evidence pointing at missing test files", async () => {
    const sessionId = await prepareSessionAtVerify();
    const input = baseInput(sessionId);
    input.chaosTests = (input.chaosTests ?? []).map((test) => ({
      ...test,
      testFilePath: "tests/chaos/missing.test.ts",
    }));
    const response = await service.verify(input);
    expect(response.status).toBe("BLOCKED");
    expect(
      response.failedChecks.filter((check) =>
        check.detail.includes("does not exist"),
      ),
    ).toHaveLength(3);
  });

  it("blocks when earlier mandatory gates are missing", async () => {
    const triaged = await triage.runTriage({
      summary: "Cross-service release",
      touchedPaths: ["src/index.ts"],
      crossesServiceBoundary: true,
    });
    const response = await service.verify(baseInput(triaged.sessionId));
    expect(response.status).toBe("BLOCKED");
    expect(response.failedChecks[0]?.check).toBe("prior_gates");
  });

  it("rejects unknown sessions", async () => {
    await expect(service.verify(baseInput("ses-nope"))).rejects.toThrow(
      "Unknown session",
    );
  });
});
