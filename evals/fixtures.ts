import type { FmeaSubmission } from "../src/domain/distributed/fmea-rules.js";

/** FMEA evidence a careful engineer would submit for a payment path. */
export function soundFmea(
  overrides: Partial<FmeaSubmission> = {},
): FmeaSubmission {
  return {
    idempotency: {
      required: true,
      keySource: "Idempotency-Key header / payment intent id",
      dedupStore: "ledger.idempotency_keys unique constraint",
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
      circuitBreaker: "opens at 50% failures for 15s",
      bulkheadOrConcurrencyCap: 20,
      queueBound: 100,
      backpressureAction: "429 and shed load",
    },
    consistencyAndOrdering: {
      dualWriteStrategy: "outbox",
      outOfOrderHandling: "per-aggregate sequence numbers ignore stale events",
      clockSkewOrFencingToken: "monotonic fencing token from the lock service",
    },
    failureModes: [
      {
        component: "ledger-db",
        failureScenario: "primary failover during a write",
        blastRadius: "one shard is delayed",
        detectionMetric: "p99 write latency + failover counter",
        mitigation: "retry with the idempotency key against the new primary",
      },
    ],
    ...overrides,
  };
}

/** The kind of hand-wavy FMEA a model produces when it skips the brain. */
export function naiveFmea(
  overrides: Partial<FmeaSubmission> = {},
): FmeaSubmission {
  return {
    idempotency: {
      required: true,
      keySource: "TODO",
      dedupStore: "N/A",
      ttlSeconds: 0,
      replayBehavior: "handled later",
    },
    retryPolicy: {
      maxAttempts: 50,
      backoffStrategy: "none",
      jitterEnabled: false,
      timeoutMs: 30_000,
      deadlinePropagation: false,
    },
    overloadProtection: {
      circuitBreaker: "TODO",
      bulkheadOrConcurrencyCap: 1_000,
      queueBound: 1_000_000,
      backpressureAction: "N/A",
    },
    consistencyAndOrdering: {
      dualWriteStrategy: "single_store",
      outOfOrderHandling: "TODO",
      clockSkewOrFencingToken: "N/A",
    },
    failureModes: [
      {
        component: "everything",
        failureScenario: "it breaks",
        blastRadius: "unknown",
        detectionMetric: "alerts",
        mitigation: "retry",
      },
    ],
    ...overrides,
  };
}
