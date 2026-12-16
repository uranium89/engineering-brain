import { describe, expect, it } from "vitest";
import { deriveChaosMatrix } from "../../../src/domain/distributed/chaos-matrix.js";

describe("deriveChaosMatrix", () => {
  it("derives queue scenarios (duplicates, ordering, load)", () => {
    const matrix = deriveChaosMatrix({ touchedSubsystems: ["queue"] });
    expect(matrix.scenarios.map((scenario) => scenario.id)).toEqual([
      "duplicate_delivery",
      "out_of_order_events",
      "load_and_backpressure",
    ]);
    expect(matrix.scenarios[0]?.assertion).toContain("exactly one side effect");
    expect(matrix.loadProfile?.queueBoundAssertion).toContain("Bounded queue");
  });

  it("derives lock, rpc and cache scenarios", () => {
    expect(
      deriveChaosMatrix({
        touchedSubsystems: ["distributed_lock"],
      }).scenarios.map((scenario) => scenario.id),
    ).toEqual(["lease_expiry_split_brain"]);
    expect(
      deriveChaosMatrix({ touchedSubsystems: ["rpc"] }).scenarios.map(
        (scenario) => scenario.id,
      ),
    ).toEqual(["downstream_timeout_5xx", "load_and_backpressure"]);
    expect(
      deriveChaosMatrix({ touchedSubsystems: ["cache"] }).scenarios.map(
        (scenario) => scenario.id,
      ),
    ).toEqual([
      "out_of_order_events",
      "downstream_timeout_5xx",
      "load_and_backpressure",
    ]);
  });

  it("adds a load profile when a target QPS is given", () => {
    const matrix = deriveChaosMatrix({ targetQps: 500 });
    const load = matrix.scenarios.find(
      (scenario) => scenario.id === "load_and_backpressure",
    );
    expect(load?.requiredTest).toContain("500 QPS");
    expect(matrix.loadProfile).toMatchObject({
      targetQps: 500,
      soakMinutes: 10,
    });
  });

  it("derives scenarios from FMEA failure modes", () => {
    const matrix = deriveChaosMatrix({
      fmea: {
        failureModes: [
          { component: "webhook", failureScenario: "duplicate delivery" },
          { component: "consumer", failureScenario: "out of order events" },
          { component: "lock", failureScenario: "split brain after lease" },
        ],
        retryPolicy: { maxAttempts: 5 },
        consistencyAndOrdering: { dualWriteStrategy: "outbox" },
      },
    });
    const ids = matrix.scenarios.map((scenario) => scenario.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "duplicate_delivery",
        "out_of_order_events",
        "lease_expiry_split_brain",
        "downstream_timeout_5xx",
      ]),
    );
    expect(matrix.scenarios[0]?.rationale.length).toBeGreaterThan(0);
  });

  it("is deterministic and deduplicates repeated subsystems", () => {
    const input = {
      touchedSubsystems: ["queue", "queue", "rpc"] as const,
      targetQps: 100,
    };
    const first = deriveChaosMatrix({
      ...input,
      touchedSubsystems: [...input.touchedSubsystems],
    });
    const second = deriveChaosMatrix({
      ...input,
      touchedSubsystems: [...input.touchedSubsystems],
    });
    expect(first).toEqual(second);
    expect(first.scenarios).toHaveLength(4);
  });

  it("returns an empty matrix with coverage notes when nothing is hinted", () => {
    const matrix = deriveChaosMatrix({});
    expect(matrix.scenarios).toEqual([]);
    expect(matrix.coverageNotes.join(" ")).toContain("No subsystem hints");
    expect(matrix.coverageNotes.join(" ")).toContain("No load target");
  });
});
