/** GitOps branch metadata derived from SF.MD. */

export type BranchType =
  | "feat"
  | "bug"
  | "hotfix"
  | "ci"
  | "build"
  | "infra"
  | "refactor"
  | "perf"
  | "test"
  | "docs"
  | "chore"
  | "release";

export type MergePermission = "Agent (after CI)" | "HUMAN APPROVAL ONLY";

export interface BranchMetadata {
  prefix: string;
  commitType: string;
  mergePermission: MergePermission;
}

/** Exact SF.MD branch-type table. */
export const BRANCH_METADATA: Readonly<Record<BranchType, BranchMetadata>> = {
  feat: {
    prefix: "feat/",
    commitType: "feat",
    mergePermission: "Agent (after CI)",
  },
  bug: {
    prefix: "bug/",
    commitType: "fix",
    mergePermission: "Agent (after CI)",
  },
  hotfix: {
    prefix: "hotfix/",
    commitType: "fix",
    mergePermission: "Agent (after CI)",
  },
  ci: { prefix: "ci/", commitType: "ci", mergePermission: "Agent (after CI)" },
  build: {
    prefix: "build/",
    commitType: "build",
    mergePermission: "Agent (after CI)",
  },
  infra: {
    prefix: "infra/",
    commitType: "chore",
    mergePermission: "Agent (after CI)",
  },
  refactor: {
    prefix: "refactor/",
    commitType: "refactor",
    mergePermission: "Agent (after CI)",
  },
  perf: {
    prefix: "perf/",
    commitType: "perf",
    mergePermission: "Agent (after CI)",
  },
  test: {
    prefix: "test/",
    commitType: "test",
    mergePermission: "Agent (after CI)",
  },
  docs: {
    prefix: "docs/",
    commitType: "docs",
    mergePermission: "Agent (after CI)",
  },
  chore: {
    prefix: "chore/",
    commitType: "chore",
    mergePermission: "Agent (after CI)",
  },
  release: {
    prefix: "release/",
    commitType: "chore",
    mergePermission: "HUMAN APPROVAL ONLY",
  },
};

export interface SpecIssueNode {
  number: number;
  title?: string;
  branchType?: BranchType;
  dependsOn?: readonly number[];
}

export interface BranchAssignment {
  number: number;
  branchType: BranchType;
  branchName: string;
  commitType: string;
  mergePermission: MergePermission;
}

export interface DagValidationResult {
  valid: boolean;
  order: number[];
  cycles: number[][];
  assignments: BranchAssignment[];
  errors: string[];
}

export function slugifyTitle(title: string, max = 40): string {
  return (
    title
      .toLowerCase()
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, max)
      .replace(/-+$/g, "") || "issue"
  );
}

export function branchNameFor(
  number: number,
  title: string,
  branchType: BranchType,
): string {
  return `${BRANCH_METADATA[branchType].prefix}${number}-${slugifyTitle(title)}`;
}

/** Infer the SF.MD branch type from an issue title. */
export function inferBranchType(title: string): BranchType {
  const value = title.toLowerCase();
  if (/(\brelease\b|\bchangelog\b|\bversion bump\b|\btag\b)/.test(value)) {
    return "release";
  }
  if (/(\bci\b|workflow|pipeline|github actions)/.test(value)) {
    return "ci";
  }
  if (/(docs?|documentation|readme)/.test(value)) {
    return "docs";
  }
  if (/(\btests?\b|coverage)/.test(value)) {
    return "test";
  }
  if (/refactor/.test(value)) {
    return "refactor";
  }
  if (/(perf|performance|latency|optimi[sz]e)/.test(value)) {
    return "perf";
  }
  if (/(hotfix|urgent|production incident|sev-?1)/.test(value)) {
    return "hotfix";
  }
  if (/(\bfix\b|bug|crash|regression|broken)/.test(value)) {
    return "bug";
  }
  if (/(infra|deploy|helm|terraform|k8s|kubernetes)/.test(value)) {
    return "infra";
  }
  if (/(build|dependenc|package|bump)/.test(value)) {
    return "build";
  }
  if (/(feat|implement|add|create|support|expose)/.test(value)) {
    return "feat";
  }
  return "chore";
}

function findCyclePath(
  edges: ReadonlyMap<number, readonly number[]>,
  candidates: ReadonlySet<number>,
): number[] | null {
  const state = new Map<number, "visiting" | "done">();
  const stack: number[] = [];
  const visit = (node: number): number[] | null => {
    state.set(node, "visiting");
    stack.push(node);
    for (const dependency of [...(edges.get(node) ?? [])].sort(
      (a, b) => a - b,
    )) {
      if (!candidates.has(dependency)) {
        continue;
      }
      if (state.get(dependency) === "visiting") {
        const start = stack.indexOf(dependency);
        return [...stack.slice(start), dependency];
      }
      if (state.get(dependency) !== "done") {
        const found = visit(dependency);
        if (found !== null) {
          return found;
        }
      }
    }
    stack.pop();
    state.set(node, "done");
    return null;
  };
  for (const node of [...candidates].sort((a, b) => a - b)) {
    if (state.get(node) === undefined) {
      const found = visit(node);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}

/**
 * Validate an issue dependency DAG: rejects cycles (with the exact path),
 * unknown/duplicate nodes, assigns SF.MD branch metadata and enforces that a
 * `release/` issue is terminal and human-merged.
 */
export function validateIssueDag(
  nodes: readonly SpecIssueNode[],
): DagValidationResult {
  const errors: string[] = [];
  const byNumber = new Map<number, SpecIssueNode>();
  for (const node of nodes) {
    if (byNumber.has(node.number)) {
      errors.push(`Duplicate issue number #${node.number}`);
    }
    byNumber.set(node.number, node);
  }
  const edges = new Map<number, number[]>();
  for (const node of nodes) {
    const dependencies = [...new Set(node.dependsOn ?? [])].filter(
      (dependency) => {
        if (!byNumber.has(dependency)) {
          errors.push(
            `Issue #${node.number} depends on unknown issue #${dependency}`,
          );
          return false;
        }
        return true;
      },
    );
    edges.set(node.number, dependencies);
  }

  const dependents = new Map<number, number[]>();
  const indegree = new Map<number, number>();
  for (const [node, dependencies] of edges) {
    indegree.set(node, dependencies.length);
    for (const dependency of dependencies) {
      const list = dependents.get(dependency) ?? [];
      list.push(node);
      dependents.set(dependency, list);
    }
  }

  const order: number[] = [];
  const ready = [...indegree]
    .filter(([, degree]) => degree === 0)
    .map(([node]) => node)
    .sort((a, b) => a - b);
  while (ready.length > 0) {
    const next = ready.shift() as number;
    order.push(next);
    for (const dependent of (dependents.get(next) ?? []).sort(
      (a, b) => a - b,
    )) {
      const remaining = (indegree.get(dependent) ?? 0) - 1;
      indegree.set(dependent, remaining);
      if (remaining === 0) {
        ready.push(dependent);
        ready.sort((a, b) => a - b);
      }
    }
  }

  const cycles: number[][] = [];
  if (order.length !== byNumber.size) {
    const unresolved = new Set(
      [...byNumber.keys()].filter((node) => !order.includes(node)),
    );
    while (unresolved.size > 0) {
      const cycle = findCyclePath(edges, unresolved);
      if (cycle === null) {
        break;
      }
      cycles.push(cycle);
      for (const node of cycle) {
        unresolved.delete(node);
      }
      errors.push(`Circular dependency: ${cycle.join(" -> ")}`);
    }
  }

  const assignments = nodes.map((node) => {
    const branchType = node.branchType ?? inferBranchType(node.title ?? "");
    const metadata = BRANCH_METADATA[branchType];
    return {
      number: node.number,
      branchType,
      branchName: branchNameFor(
        node.number,
        node.title ?? `issue-${node.number}`,
        branchType,
      ),
      commitType: metadata.commitType,
      mergePermission: metadata.mergePermission,
    };
  });

  for (const assignment of assignments) {
    if (assignment.branchType !== "release") {
      continue;
    }
    const dependent = nodes.find((node) =>
      (node.dependsOn ?? []).includes(assignment.number),
    );
    if (dependent !== undefined) {
      errors.push(
        `Release issue #${assignment.number} must be terminal: #${dependent.number} depends on it`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    order,
    cycles,
    assignments,
    errors,
  };
}

/** Assignments in dependency order. */
export function orderedAssignments(
  result: DagValidationResult,
): BranchAssignment[] {
  const byNumber = new Map(
    result.assignments.map((assignment) => [assignment.number, assignment]),
  );
  return result.order
    .map((number) => byNumber.get(number))
    .filter(
      (assignment): assignment is BranchAssignment => assignment !== undefined,
    );
}
