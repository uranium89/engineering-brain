import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceTo,
  recordGateOutcome,
  requiredStagesForTier,
} from "../../src/domain/workflow/state-machine.js";
import { BoundaryService } from "../../src/services/boundary-service.js";
import { SessionStore } from "../../src/services/session-store.js";
import { TriageService } from "../../src/services/triage-service.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";
import { WorkspaceRegistry } from "../../src/storage/workspace-registry.js";

let sandbox: string;
let repoRoot: string;
let store: SqliteCacheStore;
let sessionStore: SessionStore;
let service: BoundaryService;
let registry: WorkspaceRegistry;

function write(relativePath: string, content: string): void {
  const absolute = join(repoRoot, relativePath);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, content);
}

async function startSessionAtBoundaryStage(): Promise<string> {
  const repository = new MemoryRepository({
    repoRoot,
    globalRoot: join(sandbox, "global"),
    cacheStore: store,
  });
  const triage = new TriageService(sessionStore, repository);
  const triaged = await triage.runTriage({
    summary: "Cross-service ledger change",
    touchedPaths: ["src/ui/view.ts"],
    crossesServiceBoundary: true,
  });
  let session = await sessionStore.load(triaged.sessionId);
  if (session === null) {
    throw new Error("session missing");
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
  session = advanceTo(session, "BOUNDARY_CONTRACT");
  await sessionStore.save(session);
  return triaged.sessionId;
}

beforeEach(async () => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-boundary-"));
  repoRoot = join(sandbox, "app");
  mkdirSync(repoRoot, { recursive: true });
  write("src/storage/db.ts", "export const db = {};\n");
  write("src/ui/view.ts", 'import { db } from "../storage/db.js";\n');
  store = new SqliteCacheStore();
  store.open(join(sandbox, "cache", "index.sqlite"));
  sessionStore = new SessionStore(repoRoot);
  registry = new WorkspaceRegistry(join(sandbox, "registry.json"));
  await registry.registerWorkspace("app", [repoRoot]);
  const repository = new MemoryRepository({
    repoRoot,
    globalRoot: join(sandbox, "global"),
    cacheStore: store,
  });
  await repository.initRepoBrain(repoRoot, {
    version: 1,
    systemName: "app",
    repos: [{ name: "app", path: repoRoot }],
    riskOverrides: {},
    boundaryRules: [
      {
        type: "forbid",
        id: "no-ui-storage",
        fromGlob: "src/ui/**",
        toGlob: "src/storage/**",
        reason: "UI must not talk to storage directly",
      },
      { type: "unknown-rule-type" },
    ],
  });
  service = new BoundaryService({
    repoRoot,
    store,
    sessionStore,
    workspaceRegistry: registry,
  });
});

afterEach(() => {
  store.close();
  rmSync(sandbox, { recursive: true, force: true });
});

describe("BoundaryService", () => {
  it("returns BLOCKED with remediation and records the gate", async () => {
    write("src/domain/bad.ts", 'import { db } from "../storage/db.js";\n');
    const sessionId = await startSessionAtBoundaryStage();
    const response = await service.check({ sessionId });

    expect(response.status).toBe("BLOCKED");
    expect(response.violations.length).toBeGreaterThanOrEqual(2);
    expect(
      response.violations.some(
        (violation) => violation.ruleId === "no-ui-storage",
      ),
    ).toBe(true);
    expect(
      response.violations.some((violation) =>
        violation.ruleId.startsWith("builtin:domain-purity"),
      ),
    ).toBe(true);
    expect(response.session?.status).toBe("BLOCKED");
    expect(response.session?.currentStage).toBe("BOUNDARY_CONTRACT");
    expect(response.session?.advanced).toBe(false);
    expect(response.summary).toContain("BLOCKED");
  });

  it("returns PASS and advances the session once the violation is fixed", async () => {
    const sessionId = await startSessionAtBoundaryStage();
    const blocked = await service.check({ sessionId });
    expect(blocked.status).toBe("BLOCKED");

    write("src/ui/view.ts", "export const view = 1;\n");
    const passed = await service.check({ sessionId });
    expect(passed.status).toBe("PASS");
    expect(passed.violations).toEqual([]);
    expect(passed.session?.status).toBe("PASS");
    expect(passed.session?.advanced).toBe(true);
    expect(passed.session?.currentStage).toBe("VERIFY");

    const persisted = await sessionStore.load(sessionId);
    expect(
      persisted?.gates.find((gate) => gate.gate === "BOUNDARY_CONTRACT")
        ?.status,
    ).toBe("PASS");
  });

  it("works without a session and reports the refresh stats", async () => {
    const first = await service.check();
    expect(first.status).toBe("BLOCKED");
    expect(first.refreshed?.parsedFiles).toBeGreaterThan(0);
    expect(first.session).toBeUndefined();
    const second = await service.check();
    expect(second.refreshed?.parsedFiles).toBe(0);
  });

  it("rejects unknown sessions", async () => {
    await expect(
      service.check({ sessionId: "ses-does-not-exist" }),
    ).rejects.toThrow("Unknown session");
  });
});
