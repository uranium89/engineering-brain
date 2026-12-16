import { z } from "zod";

/** Deterministic capacity / tail-latency / queue math. Zero I/O. */

const positiveFinite = z.number().finite().positive();
const nonNegativeFinite = z.number().finite().nonnegative();
const probability = z.number().finite().min(0).max(1);

export type CapacityWarningCode =
  | "CONNECTION_POOL_EXHAUSTION"
  | "TAIL_LATENCY_AMPLIFICATION"
  | "HOT_PARTITION_SKEW"
  | "QUEUE_RUNAWAY_LAG";

export interface CapacityWarning {
  code: CapacityWarningCode;
  severity: "warning" | "critical";
  message: string;
  mitigation: string;
}

export const workloadCapacityInputSchema = z.object({
  avgQps: positiveFinite,
  burstFactor: z.number().finite().min(1),
  avgPayloadBytes: nonNegativeFinite,
  writesPerSec: nonNegativeFinite,
  recordBytes: nonNegativeFinite,
  replicationFactor: z.number().int().min(1),
  avgLatencyMs: positiveFinite,
  totalConnectionPoolSlots: z.number().int().positive(),
  hotKeyShare: probability,
  shardCount: z.number().int().min(1),
});
export type WorkloadCapacityInput = z.infer<typeof workloadCapacityInputSchema>;

export interface WorkloadCapacityResult {
  peakQps: number;
  bandwidthMBps: number;
  annualStorageTb: number;
  requiredConcurrency: number;
  poolUtilization: number;
  hotShardMaxQps: number;
  warnings: CapacityWarning[];
}

const SECONDS_PER_YEAR = 31_536_000;

/** QPS, bandwidth, storage growth, Little's Law pool math and hot shards. */
export function calculateWorkloadCapacity(
  input: WorkloadCapacityInput,
): WorkloadCapacityResult {
  const parsed = workloadCapacityInputSchema.parse(input);
  const peakQps = parsed.avgQps * parsed.burstFactor;
  const bandwidthMBps = (peakQps * parsed.avgPayloadBytes) / (1024 * 1024);
  const annualStorageTb =
    (parsed.writesPerSec *
      SECONDS_PER_YEAR *
      parsed.recordBytes *
      parsed.replicationFactor) /
    1e12;
  const requiredConcurrency = peakQps * (parsed.avgLatencyMs / 1000);
  const poolUtilization = requiredConcurrency / parsed.totalConnectionPoolSlots;
  const hotShardMaxQps =
    peakQps * parsed.hotKeyShare +
    (peakQps * (1 - parsed.hotKeyShare)) / parsed.shardCount;

  const warnings: CapacityWarning[] = [];
  if (poolUtilization > 1) {
    warnings.push({
      code: "CONNECTION_POOL_EXHAUSTION",
      severity: "critical",
      message: `Required concurrency ${requiredConcurrency.toFixed(
        2,
      )} exceeds the pool of ${parsed.totalConnectionPoolSlots} slots (${(
        poolUtilization * 100
      ).toFixed(1)}% utilization)`,
      mitigation:
        "Add pool slots, cut latency, cap concurrency with a bulkhead, or return 429 before the pool saturates.",
    });
  } else if (poolUtilization > 0.8) {
    warnings.push({
      code: "CONNECTION_POOL_EXHAUSTION",
      severity: "warning",
      message: `Pool is at ${(poolUtilization * 100).toFixed(
        1,
      )}% utilization (${requiredConcurrency.toFixed(
        2,
      )} of ${parsed.totalConnectionPoolSlots} slots)`,
      mitigation:
        "Leave headroom for bursts: raise the pool, reduce held latency, or add a bounded queue.",
    });
  }
  const averageShardQps = peakQps / parsed.shardCount;
  if (
    parsed.hotKeyShare > 0.5 ||
    (averageShardQps > 0 && hotShardMaxQps > averageShardQps * 2)
  ) {
    warnings.push({
      code: "HOT_PARTITION_SKEW",
      severity: "warning",
      message: `Hottest shard would serve ${hotShardMaxQps.toFixed(
        2,
      )} QPS vs ${averageShardQps.toFixed(2)} average (${parsed.shardCount} shards, ${(
        parsed.hotKeyShare * 100
      ).toFixed(1)}% hot-key share)`,
      mitigation:
        "Salt or sub-shard hot keys, add per-key rate limits, or split the hot partition.",
    });
  }

  return {
    peakQps,
    bandwidthMBps,
    annualStorageTb,
    requiredConcurrency,
    poolUtilization,
    hotShardMaxQps,
    warnings,
  };
}

export const fanoutTailLatencyInputSchema = z.object({
  perCallLatencyP99Ms: positiveFinite,
  fanoutWidth: z.number().int().min(1),
  perCallSlowProbability: probability,
});
export type FanoutTailLatencyInput = z.infer<
  typeof fanoutTailLatencyInputSchema
>;

export interface FanoutTailLatencyResult {
  slowCallProbability: number;
  expectedP99WallClockMs: number;
  hedgedRequestNote: string;
  warnings: CapacityWarning[];
}

/**
 * Probability that at least one of N parallel calls is slow: 1-(1-p)^N.
 * The wall-clock tail is dominated by the slow call's p99 latency.
 */
export function calculateFanoutTailLatency(
  input: FanoutTailLatencyInput,
): FanoutTailLatencyResult {
  const parsed = fanoutTailLatencyInputSchema.parse(input);
  const slowCallProbability =
    1 - (1 - parsed.perCallSlowProbability) ** parsed.fanoutWidth;
  const warnings: CapacityWarning[] = [];
  if (slowCallProbability > 0.1) {
    warnings.push({
      code: "TAIL_LATENCY_AMPLIFICATION",
      severity: slowCallProbability > 0.5 ? "critical" : "warning",
      message: `Fan-out of ${parsed.fanoutWidth} calls has a ${(
        slowCallProbability * 100
      ).toFixed(1)}% chance of hitting at least one slow (p99) downstream`,
      mitigation:
        "Reduce fan-out width, add hedged requests after p95, cache sub-results, or set per-call deadlines so one slow call cannot dominate.",
    });
  }
  return {
    slowCallProbability,
    expectedP99WallClockMs: parsed.perCallLatencyP99Ms,
    hedgedRequestNote: `Hedging a second request after p95 costs about ${(
      parsed.fanoutWidth * parsed.perCallSlowProbability
    ).toFixed(
      2,
    )} extra call(s) on average but caps the tail at the hedge latency.`,
    warnings,
  };
}

export const queueOutageInputSchema = z.object({
  produceRatePerSec: positiveFinite,
  consumeRatePerSec: nonNegativeFinite,
  outageMinutes: positiveFinite,
});
export type QueueOutageInput = z.infer<typeof queueOutageInputSchema>;

export interface QueueOutageResult {
  backlogMessages: number;
  recoverySeconds: number | null;
  warnings: CapacityWarning[];
}

/**
 * Backlog accumulated while consumers are down (produce rate * outage), and
 * the drain time once consumers return: backlog / (consume - produce).
 */
export function calculateQueueOutageLag(
  input: QueueOutageInput,
): QueueOutageResult {
  const parsed = queueOutageInputSchema.parse(input);
  const backlogMessages = parsed.produceRatePerSec * parsed.outageMinutes * 60;
  const warnings: CapacityWarning[] = [];
  if (parsed.consumeRatePerSec <= parsed.produceRatePerSec) {
    warnings.push({
      code: "QUEUE_RUNAWAY_LAG",
      severity: "critical",
      message: `Consume rate ${parsed.consumeRatePerSec}/s cannot drain ${parsed.produceRatePerSec}/s production: backlog never recovers (${backlogMessages.toFixed(
        0,
      )} messages after ${parsed.outageMinutes} min)`,
      mitigation:
        "Add consumer capacity or shed/slow producers; set a bounded queue and alert on lag growth.",
    });
    return { backlogMessages, recoverySeconds: null, warnings };
  }
  const recoverySeconds =
    backlogMessages / (parsed.consumeRatePerSec - parsed.produceRatePerSec);
  if (recoverySeconds > parsed.outageMinutes * 60) {
    warnings.push({
      code: "QUEUE_RUNAWAY_LAG",
      severity: "warning",
      message: `Draining takes ${recoverySeconds.toFixed(
        0,
      )}s, longer than the ${parsed.outageMinutes} min outage itself`,
      mitigation:
        "Scale consumers during recovery or throttle producers until lag is back under SLO.",
    });
  }
  return { backlogMessages, recoverySeconds, warnings };
}
