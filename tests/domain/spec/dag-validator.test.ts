import { describe, expect, it } from "vitest";
import {
  BRANCH_METADATA,
  branchNameFor,
  inferBranchType,
  orderedAssignments,
  slugifyTitle,
  validateIssueDag,
} from "../../../src/domain/spec/dag-validator.js";

describe("validateIssueDag", () => {
  it("orders issues topologically and deterministically", () => {
    const result = validateIssueDag([
      { number: 3, dependsOn: [1, 2] },
      { number: 1 },
      { number: 2, dependsOn: [1] },
    ]);
    expect(result.valid).toBe(true);
    expect(result.order).toEqual([1, 2, 3]);
    expect(result.cycles).toEqual([]);
  });

  it("rejects cycles with the exact cycle path", () => {
    const result = validateIssueDag([
      { number: 3, dependsOn: [5] },
      { number: 5, dependsOn: [3] },
    ]);
    expect(result.valid).toBe(false);
    expect(result.cycles).toEqual([[3, 5, 3]]);
    expect(result.errors).toContain("Circular dependency: 3 -> 5 -> 3");
  });

  it("rejects self-dependencies and unknown dependencies", () => {
    const self = validateIssueDag([{ number: 1, dependsOn: [1] }]);
    expect(self.cycles).toEqual([[1, 1]]);

    const unknown = validateIssueDag([{ number: 2, dependsOn: [99] }]);
    expect(unknown.valid).toBe(false);
    expect(unknown.errors[0]).toContain("#99");
  });

  it("rejects duplicate issue numbers", () => {
    const result = validateIssueDag([{ number: 1 }, { number: 1 }]);
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain("Duplicate");
  });

  it("assigns SF.MD branch metadata", () => {
    const result = validateIssueDag([
      { number: 12, title: "Add token refresh", branchType: "feat" },
      { number: 34, title: "Fix null crash", branchType: "bug" },
      { number: 50, title: "Prepare v1.2.0 release", branchType: "release" },
    ]);
    const byNumber = new Map(
      result.assignments.map((assignment) => [assignment.number, assignment]),
    );
    expect(byNumber.get(12)).toMatchObject({
      branchName: "feat/12-add-token-refresh",
      commitType: "feat",
      mergePermission: "Agent (after CI)",
    });
    expect(byNumber.get(34)).toMatchObject({
      branchName: "bug/34-fix-null-crash",
      commitType: "fix",
    });
    expect(byNumber.get(50)?.mergePermission).toBe("HUMAN APPROVAL ONLY");
    expect(byNumber.get(50)?.commitType).toBe("chore");
  });

  it("matches the SF.MD branch-type table exactly", () => {
    expect(Object.keys(BRANCH_METADATA)).toHaveLength(12);
    expect(BRANCH_METADATA.release.mergePermission).toBe("HUMAN APPROVAL ONLY");
    for (const [type, metadata] of Object.entries(BRANCH_METADATA)) {
      expect(metadata.prefix).toBe(`${type}/`);
    }
  });

  it("enforces that release issues are terminal", () => {
    const result = validateIssueDag([
      { number: 1, title: "Release v1", branchType: "release" },
      { number: 2, title: "Follow-up", dependsOn: [1] },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("must be terminal");
  });

  it("orders assignments by dependency order", () => {
    const result = validateIssueDag([
      { number: 2, dependsOn: [1] },
      { number: 1 },
    ]);
    expect(
      orderedAssignments(result).map((assignment) => assignment.number),
    ).toEqual([1, 2]);
  });
});

describe("branch type inference", () => {
  it("infers the primary intent from titles", () => {
    expect(inferBranchType("Configure GitHub Actions CI pipeline")).toBe("ci");
    expect(inferBranchType("Fix null pointer crash on logout")).toBe("bug");
    expect(inferBranchType("Update README quickstart")).toBe("docs");
    expect(inferBranchType("Add tests for the parser")).toBe("test");
    expect(inferBranchType("Refactor session storage")).toBe("refactor");
    expect(inferBranchType("Improve p99 latency")).toBe("perf");
    expect(inferBranchType("Deploy Helm chart to staging")).toBe("infra");
    expect(inferBranchType("Bump TypeScript dependency")).toBe("build");
    expect(inferBranchType("Implement token refresh")).toBe("feat");
    expect(inferBranchType("Prepare v1.2.0 release")).toBe("release");
    expect(inferBranchType("Misc cleanup")).toBe("chore");
  });

  it("builds SF.MD branch names", () => {
    expect(
      branchNameFor(12, "[I2.1] Build web-tree-sitter WASM loader", "build"),
    ).toMatch(/^build\/12-build-web-tree-sitter-wasm-loader$/);
    expect(slugifyTitle("  [Tag] Hello, World!  ")).toBe("hello-world");
    expect(slugifyTitle("!!!")).toBe("issue");
  });
});
