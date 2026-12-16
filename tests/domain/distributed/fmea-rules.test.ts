import { describe, expect, it } from "vitest";
import {
  evaluateFmea,
  type FmeaSubmission,
  fmeaSubmissionSchema,
  isPlaceholder,
} from "../../../src/domain/distributed/fmea-rules.js";

function validSubmission(
  overrides: Partial<FmeaSubmission> = {},
): FmeaSubmission {
  return {
    idempotency: {
      required: true,
      keySource: "Idempotency-Key header from the payment client",
      dedupStore: "ledger.idempotency_keys unique index",
      ttlSeconds: 86_400,
      replayBehavior: "Return the stored response for duplicates",
    },
    retryPolicy: {
      maxAttempts: 5,
      backoffStrategy: "exponential with full jitter",
      jitterEnabled: true,
      timeoutMs: 2_000,
      deadlinePropagation: true,
    },
    overloadProtection: {
      circuitBreaker: "50% failures over 30s opens for 15s",
      bulkheadOrConcurrencyCap: 20,
      queueBound: 100,
      backpressureAction: "Return 429 and shed load",
    },
    consistencyAndOrdering: {
      dualWriteStrategy: "outbox",
      outOfOrderHandling: "Per-aggregate sequence numbers ignore stale events",
      clockSkewOrFencingToken: "Monotonic fencing token from the lock service",
    },
    failureModes: [
      {
        component: "ledger-db",
        failureScenario: "Primary fails over during a write",
        blastRadius: "Payments for one shard are delayed",
        detectionMetric: "p99 write latency and failover counter",
        mitigation: "Retry with the idempotency key against the new primary",
      },
    ],
    ...overrides,
  };
}

describe("evaluateFmea", () => {
  it("passes a sound payment-ledger submission", () => {
    const verdict = evaluateFmea(validSubmission(), {
      touchesDatabase: true,
      touchesMessageBroker: true,
      mutatesMoneyOrLedger: true,
      usesDistributedLock: true,
    });
    expect(verdict.status).toBe("PASS");
    expect(verdict.failedChecks).toEqual([]);
    expect(verdict.remediationPrompts).toEqual([]);
  });

  it("rejects dual writes without outbox/CDC", () => {
    const verdict = evaluateFmea(
      validSubmission({
        consistencyAndOrdering: {
          dualWriteStrategy: "single_store",
          outOfOrderHandling: "sequence numbers",
          clockSkewOrFencingToken: "fencing token",
        },
      }),
      { touchesDatabase: true, touchesMessageBroker: true },
    );
    expect(verdict.status).toBe("BLOCKED");
    expect(
      verdict.failedChecks.some(
        (check) => check.check === "consistencyAndOrdering.dualWriteStrategy",
      ),
    ).toBe(true);
    expect(verdict.remediationPrompts.join(" ")).toContain("outbox");
  });

  it("rejects retry storms (unbounded attempts or missing jitter)", () => {
    const tooMany = evaluateFmea(
      validSubmission({
        retryPolicy: {
          maxAttempts: 50,
          backoffStrategy: "exponential",
          jitterEnabled: true,
          timeoutMs: 1_000,
          deadlinePropagation: true,
        },
      }),
    );
    expect(tooMany.status).toBe("BLOCKED");
    expect(tooMany.failedChecks.map((check) => check.check)).toContain(
      "retryPolicy.maxAttempts",
    );

    const noJitter = evaluateFmea(
      validSubmission({
        retryPolicy: {
          maxAttempts: 3,
          backoffStrategy: "exponential",
          jitterEnabled: false,
          timeoutMs: 1_000,
          deadlinePropagation: true,
        },
      }),
    );
    expect(noJitter.status).toBe("BLOCKED");
    expect(noJitter.failedChecks.map((check) => check.check)).toContain(
      "retryPolicy.jitterEnabled",
    );
  });

  it("rejects placeholder evasion when an invariant applies", () => {
    const todo = evaluateFmea(
      validSubmission({
        idempotency: {
          required: true,
          keySource: "TODO",
          dedupStore: "N/A",
          ttlSeconds: 10,
          replayBehavior: "handled later",
        },
      }),
    );
    expect(todo.status).toBe("BLOCKED");
    const checks = todo.failedChecks.map((check) => check.check);
    expect(checks).toContain("idempotency.keySource");
    expect(checks).toContain("idempotency.dedupStore");
    expect(checks).toContain("idempotency.replayBehavior");

    const failureMode = evaluateFmea(
      validSubmission({
        failureModes: [
          {
            component: "db",
            failureScenario: "crash",
            blastRadius: "small",
            detectionMetric: "errors",
            mitigation: "N/A",
          },
        ],
      }),
    );
    expect(failureMode.status).toBe("BLOCKED");
    expect(failureMode.failedChecks[0]?.check).toBe(
      "failureModes[0].mitigation",
    );
  });

  it("rejects a distributed lock without fencing token", () => {
    const verdict = evaluateFmea(
      validSubmission({
        consistencyAndOrdering: {
          dualWriteStrategy: "outbox",
          outOfOrderHandling: "sequence numbers",
          clockSkewOrFencingToken: "Redis lock with a 30s TTL",
        },
      }),
      { usesDistributedLock: true },
    );
    expect(verdict.status).toBe("BLOCKED");
    expect(verdict.failedChecks[0]?.remediation).toContain("fencing token");
  });

  it("rejects money mutators that declare idempotency unnecessary", () => {
    const verdict = evaluateFmea(
      validSubmission({
        idempotency: {
          required: false,
          keySource: "none",
          dedupStore: "none",
          ttlSeconds: 0,
          replayBehavior: "none",
        },
      }),
      { mutatesMoneyOrLedger: true },
    );
    expect(verdict.status).toBe("BLOCKED");
    expect(verdict.failedChecks.map((check) => check.check)).toContain(
      "idempotency.required",
    );
  });

  it("validates the submission shape with zod", () => {
    const parsed = fmeaSubmissionSchema.safeParse({
      ...validSubmission(),
      failureModes: [],
    });
    expect(parsed.success).toBe(false);
    expect(fmeaSubmissionSchema.safeParse(validSubmission()).success).toBe(
      true,
    );
  });

  it("recognizes placeholders", () => {
    for (const value of ["", " ", "N/A", "TODO", "handled later", "TBD"]) {
      expect(isPlaceholder(value), value).toBe(true);
    }
    expect(isPlaceholder("outbox relay")).toBe(false);
  });
});
