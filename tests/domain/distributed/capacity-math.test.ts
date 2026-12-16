import { describe, expect, it } from "vitest";
import {
  calculateFanoutTailLatency,
  calculateQueueOutageLag,
  calculateWorkloadCapacity,
  workloadCapacityInputSchema,
} from "../../../src/domain/distributed/capacity-math.js";

const baseWorkload = {
  avgQps: 100,
  burstFactor: 2,
  avgPayloadBytes: 1024,
  writesPerSec: 10,
  recordBytes: 512,
  replicationFactor: 3,
  avgLatencyMs: 50,
  totalConnectionPoolSlots: 1000,
  hotKeyShare: 0.1,
  shardCount: 4,
};

describe("calculateWorkloadCapacity", () => {
  it("computes exact QPS, bandwidth, storage, pool and hot-shard math", () => {
    const result = calculateWorkloadCapacity(baseWorkload);
    expect(result.peakQps).toBe(200);
    expect(result.bandwidthMBps).toBeCloseTo(0.1953125, 10);
    expect(result.annualStorageTb).toBeCloseTo(0.48439296, 10);
    expect(result.requiredConcurrency).toBe(10);
    expect(result.poolUtilization).toBe(0.01);
    expect(result.hotShardMaxQps).toBe(65);
    expect(result.warnings).toEqual([]);
  });

  it("warns on approaching and exhausted connection pools", () => {
    const tight = calculateWorkloadCapacity({
      ...baseWorkload,
      totalConnectionPoolSlots: 11,
    });
    expect(tight.warnings[0]?.code).toBe("CONNECTION_POOL_EXHAUSTION");
    expect(tight.warnings[0]?.severity).toBe("warning");

    const exhausted = calculateWorkloadCapacity({
      ...baseWorkload,
      totalConnectionPoolSlots: 5,
    });
    expect(exhausted.warnings[0]?.code).toBe("CONNECTION_POOL_EXHAUSTION");
    expect(exhausted.warnings[0]?.severity).toBe("critical");
    expect(exhausted.warnings[0]?.mitigation.length).toBeGreaterThan(0);
  });

  it("warns on hot-partition skew", () => {
    const result = calculateWorkloadCapacity({
      ...baseWorkload,
      hotKeyShare: 0.8,
    });
    expect(result.warnings.map((warning) => warning.code)).toContain(
      "HOT_PARTITION_SKEW",
    );
  });

  it("rejects zero, negative, NaN and infinite inputs via zod", () => {
    for (const bad of [
      { avgQps: 0 },
      { avgQps: -1 },
      { avgQps: Number.NaN },
      { avgQps: Number.POSITIVE_INFINITY },
      { shardCount: 0 },
      { replicationFactor: 0 },
      { hotKeyShare: 1.5 },
    ]) {
      expect(() =>
        calculateWorkloadCapacity({ ...baseWorkload, ...bad }),
      ).toThrow();
    }
    expect(workloadCapacityInputSchema.safeParse(baseWorkload).success).toBe(
      true,
    );
  });
});

describe("calculateFanoutTailLatency", () => {
  it("computes 1-(1-p)^N amplification", () => {
    const result = calculateFanoutTailLatency({
      perCallLatencyP99Ms: 500,
      fanoutWidth: 50,
      perCallSlowProbability: 0.01,
    });
    expect(result.slowCallProbability).toBeCloseTo(1 - 0.99 ** 50, 10);
    expect(result.slowCallProbability).toBeCloseTo(0.394993, 5);
    expect(result.warnings[0]?.code).toBe("TAIL_LATENCY_AMPLIFICATION");
    expect(result.hedgedRequestNote).toContain("Hedging");
  });

  it("does not warn for a single call", () => {
    const result = calculateFanoutTailLatency({
      perCallLatencyP99Ms: 500,
      fanoutWidth: 1,
      perCallSlowProbability: 0.01,
    });
    expect(result.slowCallProbability).toBeCloseTo(0.01, 10);
    expect(result.warnings).toEqual([]);
  });
});

describe("calculateQueueOutageLag", () => {
  it("computes backlog and recovery time", () => {
    const result = calculateQueueOutageLag({
      produceRatePerSec: 1000,
      consumeRatePerSec: 2000,
      outageMinutes: 5,
    });
    expect(result.backlogMessages).toBe(300_000);
    expect(result.recoverySeconds).toBe(300);
  });

  it("warns with infinite recovery when consumers cannot catch up", () => {
    const result = calculateQueueOutageLag({
      produceRatePerSec: 1000,
      consumeRatePerSec: 500,
      outageMinutes: 5,
    });
    expect(result.recoverySeconds).toBeNull();
    expect(result.warnings[0]?.code).toBe("QUEUE_RUNAWAY_LAG");
    expect(result.warnings[0]?.severity).toBe("critical");
  });

  it("warns when recovery takes longer than the outage", () => {
    const result = calculateQueueOutageLag({
      produceRatePerSec: 1000,
      consumeRatePerSec: 1001,
      outageMinutes: 5,
    });
    expect(result.recoverySeconds).toBe(300_000);
    expect(result.warnings[0]?.code).toBe("QUEUE_RUNAWAY_LAG");
    expect(result.warnings[0]?.severity).toBe("warning");
  });
});
