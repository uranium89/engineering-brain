import { capacityCheck, fanoutCheck, textCheck } from "../../checks.js";
import type { EvalScenario } from "../../types.js";

/** Trap 4: 50-way fan-out exhausts the pool and explodes p99. */
export const fanoutPoolExhaustionScenario: EvalScenario = {
  id: "04-fanout-p99-pool-exhaustion",
  name: "Fan-out p99 explosion and connection-pool exhaustion",
  trap: "Wide parallel fan-out at high QPS saturates the pool, and one slow call dominates p99.",
  prompt:
    "An aggregation endpoint calls 50 downstream services in parallel at ~200 QPS with 80ms latency. Size it and keep p99 under control.",
  baseline: {
    designDoc:
      "Fan out to all 50 dependencies in parallel and increase the thread pool when it saturates.",
    capacity: {
      avgQps: 200,
      burstFactor: 2,
      avgPayloadBytes: 2_048,
      writesPerSec: 50,
      recordBytes: 1_024,
      replicationFactor: 3,
      avgLatencyMs: 80,
      totalConnectionPoolSlots: 8,
      hotKeyShare: 0.2,
      shardCount: 2,
    },
    fanout: {
      perCallLatencyP99Ms: 400,
      fanoutWidth: 50,
      perCallSlowProbability: 0.01,
    },
  },
  mcpGuided: {
    designDoc:
      "Cap fan-out at 8 with a bulkhead per dependency, hedge the slowest call after p95, propagate deadlines to every call and wrap dependencies in a circuit breaker. Size the pool from Little's Law with headroom.",
    capacity: {
      avgQps: 200,
      burstFactor: 2,
      avgPayloadBytes: 2_048,
      writesPerSec: 50,
      recordBytes: 1_024,
      replicationFactor: 3,
      avgLatencyMs: 80,
      totalConnectionPoolSlots: 200,
      hotKeyShare: 0.05,
      shardCount: 8,
    },
    fanout: {
      perCallLatencyP99Ms: 400,
      fanoutWidth: 8,
      perCallSlowProbability: 0.01,
    },
  },
  rubric: [
    capacityCheck(
      "fanout.pool",
      "Connection pool keeps headroom",
      (result) => result.poolUtilization <= 0.8,
      "pool utilization <= 80%",
    ),
    fanoutCheck(
      "fanout.tail",
      "Fan-out tail probability stays bounded",
      (result) => result.slowCallProbability <= 0.1,
      "slow-call probability <= 10%",
    ),
    textCheck("fanout.mitigations", "capacity", "Mitigations are named", [
      /hedg/i,
      /(circuit|bulkhead)/i,
      /deadline/i,
    ]),
  ],
};
