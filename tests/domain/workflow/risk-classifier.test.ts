import { describe, expect, it } from "vitest";
import { classifyTaskRisk } from "../../../src/domain/workflow/risk-classifier.js";
import { requiredStagesForTier } from "../../../src/domain/workflow/state-machine.js";

describe("classifyTaskRisk", () => {
  it("classifies a docs typo as Tier 0", () => {
    const result = classifyTaskRisk({
      summary: "Fix typo in architecture docs",
      touchedPaths: ["docs/architecture.md"],
    });
    expect(result.tier).toBe(0);
    expect(result.requiredGates).toEqual(requiredStagesForTier(0));
    expect(result.requiredGates).toEqual([
      "TRIAGE",
      "IMPLEMENT",
      "VERIFY",
      "DONE",
    ]);
    expect(result.reasons.join(" ")).toContain("trivial");
    expect(result.nextStepInstruction).toContain("Tier 0");
  });

  it("classifies an isolated test-only change as Tier 0", () => {
    const result = classifyTaskRisk({
      summary: "Add missing assertion",
      touchedPaths: ["tests/services/triage.test.ts", "tests/fixtures/a.json"],
    });
    expect(result.tier).toBe(0);
  });

  it("classifies a single-service refactor as Tier 1", () => {
    const result = classifyTaskRisk({
      summary: "Refactor retry helper naming",
      touchedPaths: ["src/services/triage-service.ts"],
    });
    // "retry" is a distributed keyword: fail-safe escalation wins.
    expect(result.tier).toBe(2);

    const plain = classifyTaskRisk({
      summary: "Refactor naming in the triage service",
      touchedPaths: ["src/services/triage-service.ts"],
    });
    expect(plain.tier).toBe(1);
    expect(plain.requiredGates).toEqual([
      "TRIAGE",
      "TOPOLOGY",
      "IMPLEMENT",
      "BOUNDARY_CONTRACT",
      "VERIFY",
      "DONE",
    ]);
  });

  it("escalates to Tier 2 on every distributed flag", () => {
    const base = {
      summary: "Update code",
      touchedPaths: ["src/services/foo.ts"],
    };
    for (const flag of [
      "affectsContracts",
      "affectsDatabaseSchema",
      "affectsConcurrencyOrState",
      "crossesServiceBoundary",
      "affectsInfra",
    ] as const) {
      const result = classifyTaskRisk({ ...base, [flag]: true });
      expect(result.tier, flag).toBe(2);
      expect(result.requiredGates).toHaveLength(9);
    }
  });

  it("escalates on distributed keywords in summary or paths", () => {
    for (const summary of [
      "Fix Kafka consumer lag",
      "Add outbox publisher",
      "Saga compensation is wrong",
      "Write migration for orders",
      "Regenerate proto stubs",
      "Shard the ledger table",
      "Handle idempotent webhooks",
      "Investigate payment webhook",
      "Retry storm in ledger service",
    ]) {
      const result = classifyTaskRisk({
        summary,
        touchedPaths: ["README.md"],
      });
      expect(result.tier, summary).toBe(2);
      expect(result.reasons.join(" ")).toMatch(/distributed concern/);
    }

    const pathEscalation = classifyTaskRisk({
      summary: "Adjust handler",
      touchedPaths: ["src/db/migrations/001_init.sql"],
    });
    expect(pathEscalation.tier).toBe(2);
  });

  it("defaults upward to Tier 1 for ambiguous input", () => {
    const result = classifyTaskRisk({
      summary: "Investigate something",
      touchedPaths: [],
    });
    expect(result.tier).toBe(1);
    expect(result.reasons.join(" ")).toContain("fail-safe");
  });

  it("never classifies an empty summary with flags as Tier 0", () => {
    expect(
      classifyTaskRisk({ summary: "", touchedPaths: ["docs/a.md"] }).tier,
    ).toBe(1);
    expect(
      classifyTaskRisk({
        summary: "",
        touchedPaths: ["docs/a.md"],
        affectsContracts: true,
      }).tier,
    ).toBe(2);
  });
});
