import { describe, expect, it } from "vitest";
import {
  computeBlastRadius,
  findDependencyCycles,
  type GraphEdge,
} from "../../../src/domain/architecture/blast-radius.js";

const edges: GraphEdge[] = [
  { from: "svc-a:src/a.ts", to: "svc-a:src/shared.ts" },
  { from: "svc-b:src/b.ts", to: "svc-a:src/shared.ts" },
  { from: "svc-b:src/c.ts", to: "svc-b:src/b.ts" },
  { from: "svc-c:src/d.ts", to: "svc-b:src/c.ts" },
];

const serviceOf = (node: string): string => node.split(":")[0] ?? node;

describe("computeBlastRadius", () => {
  it("computes multi-hop cross-repo blast radius", () => {
    const report = computeBlastRadius(edges, ["svc-a:src/shared.ts"], {
      maxDepth: 10,
      serviceOf,
    });
    expect(report.directDependents).toEqual([
      "svc-a:src/a.ts",
      "svc-b:src/b.ts",
    ]);
    expect(
      report.transitiveDependents.map((entry) => [entry.node, entry.depth]),
    ).toEqual([
      ["svc-a:src/a.ts", 1],
      ["svc-b:src/b.ts", 1],
      ["svc-b:src/c.ts", 2],
      ["svc-c:src/d.ts", 3],
    ]);
    expect(report.affectedRepos).toEqual(["svc-a", "svc-b", "svc-c"]);
    expect(report.affectedServices).toEqual(["svc-a", "svc-b", "svc-c"]);
    expect(report.severity).toBe("critical");
    expect(report.severityScore).toBe(90);
    expect(report.truncated).toBe(false);
  });

  it("respects the depth cap", () => {
    const report = computeBlastRadius(edges, ["svc-a:src/shared.ts"], 1);
    expect(report.transitiveDependents.map((entry) => entry.node)).toEqual([
      "svc-a:src/a.ts",
      "svc-b:src/b.ts",
    ]);
    expect(report.severity).toBe("high");
  });

  it("caps the number of returned nodes and flags truncation", () => {
    const report = computeBlastRadius(edges, ["svc-a:src/shared.ts"], {
      maxNodes: 1,
    });
    expect(report.transitiveDependents).toHaveLength(1);
    expect(report.truncated).toBe(true);
    // Direct dependents come from the full graph, not the capped slice.
    expect(report.directDependents).toHaveLength(2);
  });

  it("returns an empty low-severity report for unknown seeds", () => {
    const report = computeBlastRadius(edges, ["nope"]);
    expect(report.transitiveDependents).toEqual([]);
    expect(report.severity).toBe("low");
    expect(report.severityScore).toBe(0);
  });

  it("does not revisit seeds reachable through a cycle", () => {
    const cyclic: GraphEdge[] = [
      { from: "a", to: "b" },
      { from: "b", to: "a" },
    ];
    const report = computeBlastRadius(cyclic, ["a"]);
    expect(report.transitiveDependents.map((entry) => entry.node)).toEqual([
      "b",
    ]);
  });
});

describe("findDependencyCycles", () => {
  it("detects 2-node and N-node cycles plus self-loops", () => {
    const cyclic: GraphEdge[] = [
      { from: "a", to: "b" },
      { from: "b", to: "a" },
      { from: "x", to: "y" },
      { from: "y", to: "z" },
      { from: "z", to: "x" },
      { from: "s", to: "s" },
      { from: "clean", to: "a" },
    ];
    expect(findDependencyCycles(cyclic)).toEqual([
      ["a", "b"],
      ["s"],
      ["x", "y", "z"],
    ]);
  });

  it("returns no cycles for a DAG", () => {
    expect(
      findDependencyCycles([
        { from: "a", to: "b" },
        { from: "b", to: "c" },
        { from: "a", to: "c" },
      ]),
    ).toEqual([]);
  });

  it("handles empty input", () => {
    expect(findDependencyCycles([])).toEqual([]);
  });
});
