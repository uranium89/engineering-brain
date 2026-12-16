import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FmeaSubmission } from "../../src/domain/distributed/fmea-rules.js";
import {
  advanceTo,
  canAdvanceTo,
  recordGateOutcome,
} from "../../src/domain/workflow/state-machine.js";
import { FmeaService } from "../../src/services/fmea-service.js";
import { SessionStore } from "../../src/services/session-store.js";
import { TriageService } from "../../src/services/triage-service.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";

let sandbox: string;
let repoRoot: string;
let store: SqliteCacheStore;
let sessionStore: SessionStore;
let triage: TriageService;
let service: FmeaService;

function submission(overrides: Partial<FmeaSubmission> = {}): FmeaSubmission {
  return {
    idempotency: {
      required: true,
      keySource: "Idempotency-Key header",
      dedupStore: "ledger.idempotency_keys",
      ttlSeconds: 86_400,
      replayBehavior: "Return the stored response",
    },
    retryPolicy: {
      maxAttempts: 5,
      backoffStrategy: "exponential with jitter",
      jitterEnabled: true,
      timeoutMs: 2_000,
      deadlinePropagation: true,
    },
    overloadProtection: {
      circuitBreaker: "opens after 50% failures",
      bulkheadOrConcurrencyCap: 20,
      queueBound: 100,
      backpressureAction: "429 and shed load",
    },
    consistencyAndOrdering: {
      dualWriteStrategy: "outbox",
      outOfOrderHandling: "sequence numbers",
      clockSkewOrFencingToken: "monotonic fencing token",
    },
    failureModes: [
      {
        component: "ledger-db",
        failureScenario: "failover during write",
        blastRadius: "one shard",
        detectionMetric: "failover counter",
        mitigation: "retry with idempotency key",
      },
    ],
    ...overrides,
  };
}

async function startTier2Session(): Promise<string> {
  const triaged = await triage.runTriage({
    summary: "Cross-service ledger redesign",
    touchedPaths: ["src/ledger.ts"],
    crossesServiceBoundary: true,
  });
  return triaged.sessionId;
}

async function prepareSessionAtFmea(): Promise<string> {
  const sessionId = await startTier2Session();
  let session = await sessionStore.load(sessionId);
  if (session === null) {
    throw new Error("missing session");
  }
  session = recordGateOutcome(session, {
    gate: "TOPOLOGY",
    status: "PASS",
    summary: "reviewed",
  });
  session = advanceTo(session, "ARCHITECT");
  session = recordGateOutcome(session, {
    gate: "ARCHITECT",
    status: "PASS",
    summary: "ADR accepted",
  });
  session = advanceTo(session, "FMEA");
  await sessionStore.save(session);
  return sessionId;
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-fmea-"));
  repoRoot = join(sandbox, "app");
  store = new SqliteCacheStore();
  store.open(join(sandbox, "cache", "index.sqlite"));
  sessionStore = new SessionStore(repoRoot);
  const memoryRepository = new MemoryRepository({
    repoRoot,
    globalRoot: join(sandbox, "global"),
    cacheStore: store,
  });
  triage = new TriageService(sessionStore, memoryRepository);
  service = new FmeaService({ sessionStore });
});

afterEach(() => {
  store.close();
  rmSync(sandbox, { recursive: true, force: true });
});

describe("FmeaService", () => {
  it("blocks when the ARCHITECT stage is incomplete", async () => {
    const sessionId = await startTier2Session();
    const response = await service.evaluate({
      sessionId,
      submission: submission(),
    });
    expect(response.status).toBe("BLOCKED");
    expect(response.failedChecks[0]?.check).toBe("architect_stage");
    expect(response.session).toBeUndefined();
  });

  it("advances FMEA -> SPEC only on a passing submission", async () => {
    const sessionId = await prepareSessionAtFmea();
    const response = await service.evaluate({
      sessionId,
      submission: submission(),
      riskContext: {
        touchesDatabase: true,
        touchesMessageBroker: true,
        mutatesMoneyOrLedger: true,
      },
    });
    expect(response.status).toBe("PASS");
    expect(response.session?.advanced).toBe(true);
    expect(response.session?.currentStage).toBe("SPEC");
    const persisted = await sessionStore.load(sessionId);
    expect(persisted?.currentStage).toBe("SPEC");
    expect(persisted?.gates.find((gate) => gate.gate === "FMEA")?.status).toBe(
      "PASS",
    );
  });

  it("records a BLOCKED gate and prevents SPEC/IMPLEMENT transitions", async () => {
    const sessionId = await prepareSessionAtFmea();
    const response = await service.evaluate({
      sessionId,
      submission: submission({
        retryPolicy: {
          maxAttempts: 100,
          backoffStrategy: "none",
          jitterEnabled: false,
          timeoutMs: 1_000,
          deadlinePropagation: false,
        },
      }),
    });
    expect(response.status).toBe("BLOCKED");
    expect(response.session?.advanced).toBe(false);
    expect(response.session?.currentStage).toBe("FMEA");
    expect(response.remediationPrompts.length).toBeGreaterThan(0);

    const persisted = await sessionStore.load(sessionId);
    if (persisted === null) {
      throw new Error("missing session");
    }
    expect(persisted.gates.find((gate) => gate.gate === "FMEA")?.status).toBe(
      "BLOCKED",
    );
    expect(canAdvanceTo(persisted, "SPEC").allowed).toBe(false);
    expect(canAdvanceTo(persisted, "IMPLEMENT").allowed).toBe(false);
  });

  it("rejects unknown sessions", async () => {
    await expect(
      service.evaluate({ sessionId: "ses-nope", submission: submission() }),
    ).rejects.toThrow("Unknown session");
  });
});
