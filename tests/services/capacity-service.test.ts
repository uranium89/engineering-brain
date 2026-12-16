import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CapacityService } from "../../src/services/capacity-service.js";
import { SessionStore } from "../../src/services/session-store.js";
import { TriageService } from "../../src/services/triage-service.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";

let sandbox: string;
let repoRoot: string;
let store: SqliteCacheStore;
let sessionStore: SessionStore;
let service: CapacityService;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-capacity-"));
  repoRoot = join(sandbox, "app");
  store = new SqliteCacheStore();
  store.open(join(sandbox, "cache", "index.sqlite"));
  sessionStore = new SessionStore(repoRoot);
  service = new CapacityService({ sessionStore });
});

afterEach(() => {
  store.close();
  rmSync(sandbox, { recursive: true, force: true });
});

const workload = {
  avgQps: 100,
  burstFactor: 2,
  avgPayloadBytes: 1024,
  writesPerSec: 10,
  recordBytes: 512,
  replicationFactor: 3,
  avgLatencyMs: 50,
  totalConnectionPoolSlots: 5,
  hotKeyShare: 0.8,
  shardCount: 4,
};

describe("CapacityService", () => {
  it("requires at least one input section", async () => {
    await expect(service.calculate({})).rejects.toThrow(
      "at least one of workload, fanout or queue",
    );
  });

  it("combines sections and aggregates warning codes", async () => {
    const response = await service.calculate({
      workload,
      fanout: {
        perCallLatencyP99Ms: 500,
        fanoutWidth: 50,
        perCallSlowProbability: 0.01,
      },
      queue: {
        produceRatePerSec: 1000,
        consumeRatePerSec: 500,
        outageMinutes: 5,
      },
    });
    const codes = response.warnings.map((warning) => warning.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "CONNECTION_POOL_EXHAUSTION",
        "HOT_PARTITION_SKEW",
        "TAIL_LATENCY_AMPLIFICATION",
        "QUEUE_RUNAWAY_LAG",
      ]),
    );
    expect(response.summary).toContain("warning");
    expect(response.workload?.peakQps).toBe(200);
    expect(response.fanout?.slowCallProbability).toBeCloseTo(0.394993, 5);
    expect(response.queue?.recoverySeconds).toBeNull();
  });

  it("stores a capacity note on an existing session", async () => {
    const repository = new MemoryRepository({
      repoRoot,
      globalRoot: join(sandbox, "global"),
      cacheStore: store,
    });
    const triage = new TriageService(sessionStore, repository);
    const triaged = await triage.runTriage({
      summary: "Tune the ledger pool",
      touchedPaths: ["src/ledger.ts"],
    });
    const response = await service.calculate({
      workload,
      sessionId: triaged.sessionId,
    });
    expect(response.session?.sessionId).toBe(triaged.sessionId);
    const persisted = await sessionStore.load(triaged.sessionId);
    expect(persisted?.notes).toHaveLength(1);
    expect(persisted?.notes?.[0]?.kind).toBe("capacity");
    expect(persisted?.notes?.[0]?.message).toContain("peak 200 QPS");
  });

  it("rejects unknown sessions", async () => {
    await expect(
      service.calculate({ workload, sessionId: "ses-nope" }),
    ).rejects.toThrow("Unknown session");
  });
});
