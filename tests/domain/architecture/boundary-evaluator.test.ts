import { describe, expect, it } from "vitest";
import {
  type BoundaryRule,
  evaluateBoundaries,
  matchGlob,
  validateGlobPattern,
} from "../../../src/domain/architecture/boundary-evaluator.js";

describe("matchGlob", () => {
  it("supports *, ** and ? without regular expressions", () => {
    expect(matchGlob("src/*", "src/a.ts")).toBe(true);
    expect(matchGlob("src/*", "src/nested/a.ts")).toBe(false);
    expect(matchGlob("src/**", "src/nested/a.ts")).toBe(true);
    expect(matchGlob("**/*.ts", "src/nested/a.ts")).toBe(true);
    expect(matchGlob("**/*.ts", "src/a.go")).toBe(false);
    expect(matchGlob("src/?", "src/a")).toBe(true);
    expect(matchGlob("src/?", "src/ab")).toBe(false);
    expect(matchGlob("exact/path.ts", "exact/path.ts")).toBe(true);
    expect(matchGlob("exact/path.ts", "exact/other.ts")).toBe(false);
  });

  it("stays linear on adversarial patterns", () => {
    const pattern = `${"*a".repeat(200)}b`;
    const value = "a".repeat(400);
    const startedAt = Date.now();
    expect(matchGlob(pattern, value)).toBe(false);
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it("validates user-supplied patterns", () => {
    expect(validateGlobPattern("src/**")).toEqual({ valid: true });
    expect(validateGlobPattern("").valid).toBe(false);
    expect(validateGlobPattern("*".repeat(600)).valid).toBe(false);
    expect(validateGlobPattern("src/\u0000/**").valid).toBe(false);
  });
});

describe("evaluateBoundaries", () => {
  it("flags forbid violations with exact files and remediation", () => {
    const rules: BoundaryRule[] = [
      {
        type: "forbid",
        id: "no-ui-storage",
        fromGlob: "src/ui/**",
        toGlob: "src/storage/**",
        reason: "UI must not touch storage",
      },
    ];
    const result = evaluateBoundaries(rules, [
      { fromFile: "src/ui/view.ts", toFile: "src/storage/db.ts" },
      { fromFile: "src/services/x.ts", toFile: "src/storage/db.ts" },
    ]);
    expect(result.passed).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({
      ruleId: "no-ui-storage",
      severity: "error",
      sourceFile: "src/ui/view.ts",
      targetFile: "src/storage/db.ts",
    });
    expect(result.violations[0]?.explanation).toContain(
      "UI must not touch storage",
    );
    expect(result.violations[0]?.suggestedFix.length).toBeGreaterThan(0);
  });

  it("flags allow_only violations", () => {
    const rules: BoundaryRule[] = [
      {
        type: "allow_only",
        fromGlob: "src/services/**",
        allowedToGlobs: ["src/domain/**", "src/storage/**"],
        reason: "services may only use domain+storage",
      },
    ];
    const result = evaluateBoundaries(rules, [
      { fromFile: "src/services/a.ts", toFile: "src/domain/types.ts" },
      { fromFile: "src/services/a.ts", toFile: "src/storage/db.ts" },
      { fromFile: "src/services/a.ts", toFile: "src/mcp/server.ts" },
    ]);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.targetFile).toBe("src/mcp/server.ts");
  });

  it("detects cycles inside the rule scope only", () => {
    const rules: BoundaryRule[] = [{ type: "no_cycles", scopeGlob: "src/**" }];
    const result = evaluateBoundaries(rules, [
      { fromFile: "src/a.ts", toFile: "src/b.ts" },
      { fromFile: "src/b.ts", toFile: "src/c.ts" },
      { fromFile: "src/c.ts", toFile: "src/a.ts" },
      { fromFile: "outside/x.ts", toFile: "outside/y.ts" },
      { fromFile: "outside/y.ts", toFile: "outside/x.ts" },
    ]);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.ruleId).toBe("no_cycles:src/**");
    expect(result.violations[0]?.explanation).toContain("Dependency cycle");
  });

  it("flags single-writer violations but allows the owner and readers", () => {
    const rules: BoundaryRule[] = [
      {
        type: "single_writer",
        resourceName: "ledger_accounts",
        ownerService: "ledger-service",
        writePatterns: ["db/ledger_*"],
      },
    ];
    const result = evaluateBoundaries(rules, [
      {
        fromFile: "svc/order/writer.ts",
        toFile: "db/ledger_accounts",
        fromService: "order-service",
        access: "write",
      },
      {
        fromFile: "svc/ledger/writer.ts",
        toFile: "db/ledger_accounts",
        fromService: "ledger-service",
        access: "write",
      },
      {
        fromFile: "svc/order/reader.ts",
        toFile: "db/ledger_accounts",
        fromService: "order-service",
        access: "read",
      },
      {
        fromFile: "svc/order/fees.ts",
        toFile: "db/ledger_fees",
        fromService: "order-service",
        access: "write",
      },
    ]);
    expect(result.violations).toHaveLength(2);
    expect(
      result.violations.every((violation) => violation.severity === "error"),
    ).toBe(true);
    expect(result.violations.map((violation) => violation.sourceFile)).toEqual([
      "svc/order/writer.ts",
      "svc/order/fees.ts",
    ]);
  });

  it("enforces ownership declared in topology.yaml", () => {
    const result = evaluateBoundaries(
      [],
      [
        {
          fromFile: "billing/publisher.ts",
          toFile: "orders-topic",
          fromService: "billing-service",
          access: "write",
        },
      ],
      {
        resources: [{ name: "orders-topic", ownerService: "order-service" }],
      },
    );
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.ruleId).toBe(
      "topology:single_writer:orders-topic",
    );
  });

  it("passes clean graphs and records invalid patterns", () => {
    const rules: BoundaryRule[] = [
      { type: "forbid", fromGlob: "a/**", toGlob: "b/**", reason: "" },
    ];
    expect(
      evaluateBoundaries(rules, [{ fromFile: "a/x.ts", toFile: "c/y.ts" }])
        .passed,
    ).toBe(true);

    const invalid = evaluateBoundaries(
      [
        {
          type: "forbid",
          fromGlob: "a/**",
          toGlob: "*".repeat(600),
          reason: "",
        },
      ],
      [],
    );
    expect(invalid.invalidPatterns).toHaveLength(1);
  });
});
