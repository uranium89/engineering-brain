import { z } from "zod";

/** Structured FMEA evidence submitted by an agent before the hard gate. */
export const fmeaSubmissionSchema = z.object({
  idempotency: z.object({
    required: z.boolean(),
    keySource: z.string(),
    dedupStore: z.string(),
    ttlSeconds: z.number().int().nonnegative(),
    replayBehavior: z.string(),
  }),
  retryPolicy: z.object({
    maxAttempts: z.number().int().positive(),
    backoffStrategy: z.string(),
    jitterEnabled: z.boolean(),
    timeoutMs: z.number().int().positive(),
    deadlinePropagation: z.boolean(),
  }),
  overloadProtection: z.object({
    circuitBreaker: z.string(),
    bulkheadOrConcurrencyCap: z.number().int().positive(),
    queueBound: z.number().int().positive(),
    backpressureAction: z.string(),
  }),
  consistencyAndOrdering: z.object({
    dualWriteStrategy: z.enum(["outbox", "cdc", "saga", "single_store"]),
    outOfOrderHandling: z.string(),
    clockSkewOrFencingToken: z.string(),
  }),
  failureModes: z
    .array(
      z.object({
        component: z.string().min(1),
        failureScenario: z.string().min(1),
        blastRadius: z.string().min(1),
        detectionMetric: z.string().min(1),
        mitigation: z.string().min(1),
      }),
    )
    .min(1),
});

export type FmeaSubmission = z.infer<typeof fmeaSubmissionSchema>;

/** What the task actually touches, used to decide which invariants apply. */
export interface FmeaRiskContext {
  touchesDatabase?: boolean;
  touchesMessageBroker?: boolean;
  mutatesMoneyOrLedger?: boolean;
  usesDistributedLock?: boolean;
  isTier2?: boolean;
}

export interface FmeaCheckFailure {
  check: string;
  detail: string;
  remediation: string;
}

export interface FmeaGateVerdict {
  status: "PASS" | "BLOCKED";
  failedChecks: FmeaCheckFailure[];
  remediationPrompts: string[];
}

const PLACEHOLDERS = new Set([
  "",
  "n/a",
  "na",
  "none",
  "todo",
  "tbd",
  "later",
  "handled later",
  "fixme",
  "...",
  "?",
  "-",
]);

/** Empty or hand-wavy placeholder values never satisfy an invariant. */
export function isPlaceholder(value: string): boolean {
  return PLACEHOLDERS.has(value.trim().toLowerCase());
}

/**
 * Deterministic FMEA evaluation: catches dual-write, retry-storm,
 * missing-idempotency, split-brain and placeholder-evasion anti-patterns.
 */
export function evaluateFmea(
  submission: FmeaSubmission,
  riskContext: FmeaRiskContext = {},
): FmeaGateVerdict {
  const failedChecks: FmeaCheckFailure[] = [];
  const fail = (check: string, detail: string, remediation: string): void => {
    failedChecks.push({ check, detail, remediation });
  };
  const {
    idempotency,
    retryPolicy,
    overloadProtection,
    consistencyAndOrdering,
    failureModes,
  } = submission;

  const idempotencyApplies =
    idempotency.required || riskContext.mutatesMoneyOrLedger === true;
  if (idempotencyApplies) {
    if (isPlaceholder(idempotency.keySource)) {
      fail(
        "idempotency.keySource",
        "Idempotency key source is missing or a placeholder",
        "State exactly where the idempotency key comes from (client header, payment intent id, message id).",
      );
    }
    if (isPlaceholder(idempotency.dedupStore)) {
      fail(
        "idempotency.dedupStore",
        "Deduplication store is missing or a placeholder",
        "Name the durable dedup store (e.g. ledger idempotency table with a unique constraint).",
      );
    }
    if (idempotency.ttlSeconds <= 0) {
      fail(
        "idempotency.ttlSeconds",
        "Idempotency TTL must be positive",
        "Pick a TTL longer than the maximum client retry window.",
      );
    }
    if (isPlaceholder(idempotency.replayBehavior)) {
      fail(
        "idempotency.replayBehavior",
        "Replay behavior is missing or a placeholder",
        "Describe what a duplicate request returns (e.g. replay the stored response).",
      );
    }
  }
  if (riskContext.mutatesMoneyOrLedger === true && !idempotency.required) {
    fail(
      "idempotency.required",
      "Money/ledger mutations must be idempotent",
      "Set idempotency.required=true and provide a key source plus durable dedup store.",
    );
  }

  if (retryPolicy.maxAttempts > 10) {
    fail(
      "retryPolicy.maxAttempts",
      `maxAttempts=${retryPolicy.maxAttempts} risks a retry storm`,
      "Cap retries (5-10 max), use exponential backoff with jitter, and propagate a deadline.",
    );
  }
  if (!retryPolicy.jitterEnabled) {
    fail(
      "retryPolicy.jitterEnabled",
      "Retries without jitter synchronize clients into thundering herds",
      "Enable full jitter on the backoff delay.",
    );
  }
  if (isPlaceholder(retryPolicy.backoffStrategy)) {
    fail(
      "retryPolicy.backoffStrategy",
      "Backoff strategy is missing or a placeholder",
      "Use exponential backoff with jitter and a maximum delay cap.",
    );
  }
  if (retryPolicy.timeoutMs <= 0) {
    fail(
      "retryPolicy.timeoutMs",
      "Retry timeout must be positive",
      "Set a per-attempt timeout that fits inside the request deadline.",
    );
  }
  if (!retryPolicy.deadlinePropagation) {
    fail(
      "retryPolicy.deadlinePropagation",
      "Deadlines are not propagated to downstream calls",
      "Propagate the remaining deadline (gRPC deadline / context) to every downstream call.",
    );
  }

  if (isPlaceholder(overloadProtection.circuitBreaker)) {
    fail(
      "overloadProtection.circuitBreaker",
      "Circuit breaker is missing or a placeholder",
      "Describe the circuit breaker (failure threshold, half-open probe) around the dependency.",
    );
  }
  if (overloadProtection.bulkheadOrConcurrencyCap <= 0) {
    fail(
      "overloadProtection.bulkheadOrConcurrencyCap",
      "Bulkhead/concurrency cap must be positive",
      "Bound concurrency per dependency to isolate slow calls.",
    );
  }
  if (overloadProtection.queueBound <= 0) {
    fail(
      "overloadProtection.queueBound",
      "Queue bound must be positive",
      "Set a bounded queue and a defined rejection policy.",
    );
  }
  if (isPlaceholder(overloadProtection.backpressureAction)) {
    fail(
      "overloadProtection.backpressureAction",
      "Backpressure action is missing or a placeholder",
      "Decide what happens when full: 429, shed load, or block producers.",
    );
  }

  if (isPlaceholder(consistencyAndOrdering.outOfOrderHandling)) {
    fail(
      "consistencyAndOrdering.outOfOrderHandling",
      "Out-of-order handling is missing or a placeholder",
      "Use sequence numbers/versioning per aggregate and ignore older events.",
    );
  }
  if (isPlaceholder(consistencyAndOrdering.clockSkewOrFencingToken)) {
    fail(
      "consistencyAndOrdering.clockSkewOrFencingToken",
      "Clock-skew or fencing-token strategy is missing or a placeholder",
      "Use monotonic fencing tokens rather than wall-clock leases.",
    );
  }
  if (
    riskContext.touchesDatabase === true &&
    riskContext.touchesMessageBroker === true &&
    consistencyAndOrdering.dualWriteStrategy === "single_store"
  ) {
    fail(
      "consistencyAndOrdering.dualWriteStrategy",
      "Writing to the database and the broker with single_store loses events on partial failure",
      "Use a transactional outbox (or CDC) so the event is committed with the state change.",
    );
  }
  if (
    riskContext.usesDistributedLock === true &&
    !/fenc/i.test(consistencyAndOrdering.clockSkewOrFencingToken)
  ) {
    fail(
      "consistencyAndOrdering.clockSkewOrFencingToken",
      "A distributed lock without a fencing token can split brain after lease expiry",
      "Issue a monotonic fencing token from the lock service and reject stale tokens at the resource.",
    );
  }

  if (failureModes.length === 0) {
    fail(
      "failureModes",
      "No failure modes were analyzed",
      "List at least one failure mode with blast radius, detection metric and mitigation.",
    );
  }
  failureModes.forEach((mode, index) => {
    for (const [field, value] of Object.entries(mode)) {
      if (isPlaceholder(value)) {
        fail(
          `failureModes[${index}].${field}`,
          `Failure mode ${index} has a placeholder ${field}`,
          "Fill every failure-mode field with a concrete value (no TODO/N/A).",
        );
      }
    }
  });

  return {
    status: failedChecks.length === 0 ? "PASS" : "BLOCKED",
    failedChecks,
    remediationPrompts: [
      ...new Set(failedChecks.map((check) => check.remediation)),
    ],
  };
}
