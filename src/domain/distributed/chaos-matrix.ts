import { z } from "zod";

/** Fault-injection / load matrix derived from FMEA + touched subsystems. */

export const subsystemSchema = z.enum([
  "rpc",
  "queue",
  "db_migration",
  "distributed_lock",
  "cache",
]);
export type SubsystemKind = z.infer<typeof subsystemSchema>;

export const chaosScenarioIdSchema = z.enum([
  "duplicate_delivery",
  "out_of_order_events",
  "downstream_timeout_5xx",
  "lease_expiry_split_brain",
  "load_and_backpressure",
]);
export type ChaosScenarioId = z.infer<typeof chaosScenarioIdSchema>;

export const chaosScenarioSchema = z.object({
  id: chaosScenarioIdSchema,
  title: z.string(),
  requiredTest: z.string(),
  assertion: z.string(),
  subsystems: z.array(subsystemSchema),
  rationale: z.string(),
});
export type ChaosScenario = z.infer<typeof chaosScenarioSchema>;

export const chaosMatrixInputSchema = z.object({
  touchedSubsystems: z.array(subsystemSchema).default([]),
  targetQps: z.number().finite().positive().optional(),
  fmea: z
    .object({
      retryPolicy: z
        .object({ maxAttempts: z.number().int().positive().optional() })
        .optional(),
      consistencyAndOrdering: z
        .object({ dualWriteStrategy: z.string().optional() })
        .optional(),
      failureModes: z
        .array(
          z.object({
            component: z.string(),
            failureScenario: z.string(),
          }),
        )
        .optional(),
    })
    .optional(),
});
export type ChaosMatrixInput = z.input<typeof chaosMatrixInputSchema>;

export interface LoadProfile {
  targetQps: number;
  queueBoundAssertion: string;
  soakMinutes: number;
  backpressureAssertion: string;
}

export interface ChaosMatrixResult {
  scenarios: ChaosScenario[];
  loadProfile?: LoadProfile;
  coverageNotes: string[];
}

const SCENARIO_DEFINITIONS: Record<
  ChaosScenarioId,
  Omit<ChaosScenario, "subsystems" | "rationale">
> = {
  duplicate_delivery: {
    id: "duplicate_delivery",
    title: "Duplicate message/request delivery",
    requiredTest: "Idempotency test replaying the same message/request twice",
    assertion:
      "The second delivery produces exactly one side effect and returns the stored response",
  },
  out_of_order_events: {
    id: "out_of_order_events",
    title: "Out-of-order event arrival",
    requiredTest: "Version/sequence test delivering events out of order",
    assertion:
      "Stale events are ignored and the aggregate converges to the newest version",
  },
  downstream_timeout_5xx: {
    id: "downstream_timeout_5xx",
    title: "Downstream timeout / 5xx / partial failure",
    requiredTest:
      "Fault-injection test returning timeouts and 5xx from a dependency",
    assertion:
      "The circuit breaker opens, retries stay bounded with jitter, and the deadline is honored",
  },
  lease_expiry_split_brain: {
    id: "lease_expiry_split_brain",
    title: "Lock lease expiry / split brain",
    requiredTest: "Lease-expiry test pausing the holder past its lease",
    assertion: "The resource rejects writes carrying a stale fencing token",
  },
  load_and_backpressure: {
    id: "load_and_backpressure",
    title: "Load, backpressure and bounded queues",
    requiredTest: `Load test at the target QPS with a bounded queue`,
    assertion:
      "The queue stays bounded and the system sheds load (429) instead of collapsing",
  },
};

const SUBSYSTEM_SCENARIOS: Record<SubsystemKind, ChaosScenarioId[]> = {
  rpc: ["downstream_timeout_5xx"],
  queue: ["duplicate_delivery", "out_of_order_events"],
  db_migration: ["duplicate_delivery", "out_of_order_events"],
  distributed_lock: ["lease_expiry_split_brain"],
  cache: ["downstream_timeout_5xx", "out_of_order_events"],
};

const FMEA_KEYWORD_SCENARIOS: Array<[RegExp, ChaosScenarioId]> = [
  [/(duplicate|replay|at-least-once)/i, "duplicate_delivery"],
  [/(out.of.order|reorder|stale)/i, "out_of_order_events"],
  [/(timeout|5xx|partial failure|unavailable)/i, "downstream_timeout_5xx"],
  [/(split brain|lease|fenc|lock)/i, "lease_expiry_split_brain"],
  [/(overload|backpressure|queue full|latency)/i, "load_and_backpressure"],
];

/**
 * Derive the mandatory chaos scenarios for a change. Deterministic: the same
 * input always yields the same ordered matrix.
 */
export function deriveChaosMatrix(input: ChaosMatrixInput): ChaosMatrixResult {
  const parsed = chaosMatrixInputSchema.parse(input);
  const byScenario = new Map<
    ChaosScenarioId,
    { subsystems: Set<SubsystemKind>; rationale: Set<string> }
  >();
  const add = (
    id: ChaosScenarioId,
    subsystem: SubsystemKind | undefined,
    rationale: string,
  ): void => {
    const entry = byScenario.get(id) ?? {
      subsystems: new Set<SubsystemKind>(),
      rationale: new Set<string>(),
    };
    if (subsystem !== undefined) {
      entry.subsystems.add(subsystem);
    }
    entry.rationale.add(rationale);
    byScenario.set(id, entry);
  };

  for (const subsystem of parsed.touchedSubsystems) {
    for (const id of SUBSYSTEM_SCENARIOS[subsystem]) {
      add(id, subsystem, `touched subsystem: ${subsystem}`);
    }
  }
  for (const mode of parsed.fmea?.failureModes ?? []) {
    const haystack = `${mode.component} ${mode.failureScenario}`;
    for (const [pattern, id] of FMEA_KEYWORD_SCENARIOS) {
      if (pattern.test(haystack)) {
        add(id, undefined, `FMEA failure mode: ${mode.component}`);
      }
    }
  }
  if (parsed.fmea?.consistencyAndOrdering?.dualWriteStrategy === "outbox") {
    add("duplicate_delivery", undefined, "outbox relay is at-least-once");
  }
  if ((parsed.fmea?.retryPolicy?.maxAttempts ?? 0) > 1) {
    add("downstream_timeout_5xx", undefined, "retries configured");
  }
  const loadScenarioRequested =
    parsed.targetQps !== undefined ||
    parsed.touchedSubsystems.some((subsystem) =>
      ["rpc", "queue", "cache"].includes(subsystem),
    );
  if (loadScenarioRequested) {
    add(
      "load_and_backpressure",
      undefined,
      parsed.targetQps !== undefined
        ? `target ${parsed.targetQps} QPS`
        : "latency-sensitive subsystem",
    );
  }

  const order: ChaosScenarioId[] = [
    "duplicate_delivery",
    "out_of_order_events",
    "downstream_timeout_5xx",
    "lease_expiry_split_brain",
    "load_and_backpressure",
  ];
  const scenarios = order
    .filter((id) => byScenario.has(id))
    .map((id) => {
      const entry = byScenario.get(id) as {
        subsystems: Set<SubsystemKind>;
        rationale: Set<string>;
      };
      const definition = SCENARIO_DEFINITIONS[id];
      return {
        ...definition,
        requiredTest:
          id === "load_and_backpressure" && parsed.targetQps !== undefined
            ? `Load test at ${parsed.targetQps} QPS with a bounded queue`
            : definition.requiredTest,
        subsystems: [...entry.subsystems].sort(),
        rationale: [...entry.rationale].sort().join("; "),
      };
    });

  const coverageNotes: string[] = [];
  if (parsed.touchedSubsystems.length === 0) {
    coverageNotes.push(
      "No subsystem hints: matrix derived from FMEA only (pass touchedSubsystems for a precise matrix)",
    );
  }
  if (!loadScenarioRequested) {
    coverageNotes.push(
      "No load target: provide targetQps to require a soak/load scenario",
    );
  }

  return {
    scenarios,
    ...(loadScenarioRequested
      ? {
          loadProfile: {
            targetQps: parsed.targetQps ?? 100,
            queueBoundAssertion:
              "Bounded queue with explicit rejection (429/drop), never unbounded growth",
            soakMinutes: 10,
            backpressureAssertion:
              "Latency p99 stays under SLO or load is shed before the pool saturates",
          },
        }
      : {}),
    coverageNotes,
  };
}
