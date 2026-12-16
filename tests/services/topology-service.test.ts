import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionStore } from "../../src/services/session-store.js";
import { TopologyService } from "../../src/services/topology-service.js";
import { TriageService } from "../../src/services/triage-service.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";
import { WorkspaceRegistry } from "../../src/storage/workspace-registry.js";

let sandbox: string;
let repoA: string;
let repoB: string;
let store: SqliteCacheStore;
let sessionStore: SessionStore;
let service: TopologyService;
let registry: WorkspaceRegistry;

function write(repo: string, relativePath: string, content: string): void {
  const absolute = join(repo, relativePath);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, content);
}

beforeEach(async () => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-topology-"));
  repoA = join(sandbox, "orders");
  repoB = join(sandbox, "ledger");
  mkdirSync(repoA, { recursive: true });
  mkdirSync(repoB, { recursive: true });

  write(
    repoA,
    "shared/util.ts",
    "export function util(): number { return 1; }\n",
  );
  write(repoA, "src/a.ts", 'import { util } from "../shared/util.js";\n');
  write(
    repoA,
    "src/c1.ts",
    'import { c2 } from "./c2.js";\nexport const c1 = c2;\n',
  );
  write(
    repoA,
    "src/c2.ts",
    'import { c1 } from "./c1.js";\nexport const c2 = c1;\n',
  );
  write(repoB, "src/b.ts", 'import { util } from "../../shared/util.js";\n');

  store = new SqliteCacheStore();
  store.open(join(sandbox, "cache", "index.sqlite"));
  sessionStore = new SessionStore(repoA);
  registry = new WorkspaceRegistry(join(sandbox, "registry.json"));
  await registry.registerWorkspace("payments", [repoA, repoB]);
  service = new TopologyService({
    repoRoot: repoA,
    store,
    sessionStore,
    workspaceRegistry: registry,
  });
});

afterEach(() => {
  store.close();
  rmSync(sandbox, { recursive: true, force: true });
});

describe("TopologyService", () => {
  it("overviews the workspace and refreshes incrementally", async () => {
    const first = await service.query({ action: "overview" });
    expect(first.workspace?.systemName).toBe("payments");
    expect(first.workspace?.repos).toHaveLength(2);
    expect(first.refreshed?.parsedFiles).toBeGreaterThan(0);
    expect(first.summary).toContain('Workspace "payments"');

    const second = await service.query({ action: "overview" });
    expect(second.refreshed?.parsedFiles).toBe(0);
  });

  it("computes cross-repo blast radius for target paths", async () => {
    const response = await service.query({
      action: "impact",
      targetPaths: ["shared/util.ts"],
      maxDepth: 5,
    });
    const report = response.blastRadius;
    expect(report).toBeDefined();
    expect(report?.affectedRepos).toHaveLength(2);
    expect(
      report?.directDependents.some((node) => node.endsWith("src/a.ts")),
    ).toBe(true);
    expect(
      report?.directDependents.some((node) => node.endsWith("src/b.ts")),
    ).toBe(true);
  });

  it("caps impact output", async () => {
    const response = await service.query({
      action: "impact",
      targetPaths: ["shared/util.ts"],
      maxNodes: 1,
    });
    expect(response.blastRadius?.transitiveDependents).toHaveLength(1);
    expect(response.blastRadius?.truncated).toBe(true);
  });

  it("rejects target paths outside the workspace", async () => {
    await expect(
      service.query({ action: "impact", targetPaths: ["/etc/passwd"] }),
    ).rejects.toThrow();
    await expect(service.query({ action: "impact" })).rejects.toThrow(
      "targetPaths",
    );
  });

  it("detects dependency cycles", async () => {
    const response = await service.query({ action: "cycles" });
    expect(response.cycles?.length).toBe(1);
    expect(response.cycles?.[0]).toHaveLength(2);
    expect(response.cycles?.[0]?.join(" ")).toContain("src/c1.ts");
  });

  it("searches symbols", async () => {
    const response = await service.query({
      action: "symbol_search",
      query: "util",
    });
    expect(response.symbols?.some((symbol) => symbol.name === "util")).toBe(
      true,
    );
    await expect(service.query({ action: "symbol_search" })).rejects.toThrow(
      "query",
    );
  });

  it("marks the TOPOLOGY gate complete and advances the session", async () => {
    const repository = new MemoryRepository({
      repoRoot: repoA,
      globalRoot: join(sandbox, "global"),
      cacheStore: store,
    });
    const triage = new TriageService(sessionStore, repository);
    const triaged = await triage.runTriage({
      summary: "Cross-service ledger change",
      touchedPaths: ["src/a.ts"],
      crossesServiceBoundary: true,
    });
    expect(triaged.riskTier).toBe(2);

    const response = await service.query({
      action: "overview",
      sessionId: triaged.sessionId,
    });
    expect(response.session?.advanced).toBe(true);
    expect(response.session?.currentStage).toBe("ARCHITECT");

    const persisted = await sessionStore.load(triaged.sessionId);
    expect(persisted?.currentStage).toBe("ARCHITECT");
    expect(
      persisted?.gates.find((gate) => gate.gate === "TOPOLOGY")?.status,
    ).toBe("PASS");
  });
});
