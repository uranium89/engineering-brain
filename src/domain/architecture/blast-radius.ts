/**
 * Pure graph algorithms for architecture blast-radius analysis.
 *
 * Edge semantics: `from` depends on `to` (e.g. a file imports another file).
 * Downstream blast radius therefore walks edges in reverse: everything that
 * (transitively) depends on a changed node.
 */

export interface GraphEdge {
  from: string;
  to: string;
  kind?: string;
}

export interface BlastRadiusOptions {
  maxDepth?: number;
  maxNodes?: number;
  serviceOf?: (node: string) => string | undefined;
  repoOf?: (node: string) => string | undefined;
}

export interface BlastRadiusNode {
  node: string;
  depth: number;
  via: string;
}

export type BlastSeverity = "low" | "medium" | "high" | "critical";

export interface BlastRadiusReport {
  seeds: string[];
  directDependents: string[];
  transitiveDependents: BlastRadiusNode[];
  affectedServices: string[];
  affectedRepos: string[];
  severity: BlastSeverity;
  severityScore: number;
  truncated: boolean;
}

function defaultRepoOf(node: string): string | undefined {
  const separator = node.indexOf(":");
  return separator > 0 ? node.slice(0, separator) : undefined;
}

function severityFor(score: number): BlastSeverity {
  if (score >= 70) {
    return "critical";
  }
  if (score >= 40) {
    return "high";
  }
  if (score >= 15) {
    return "medium";
  }
  return "low";
}

/**
 * Breadth-first downstream blast radius over the reverse dependency graph.
 */
export function computeBlastRadius(
  edges: readonly GraphEdge[],
  seedNodes: readonly string[],
  maxDepthOrOptions: number | BlastRadiusOptions = 10,
): BlastRadiusReport {
  const options: BlastRadiusOptions =
    typeof maxDepthOrOptions === "number"
      ? { maxDepth: maxDepthOrOptions }
      : maxDepthOrOptions;
  const maxDepth = options.maxDepth ?? 10;
  const maxNodes = options.maxNodes ?? 100;
  const repoOf = options.repoOf ?? defaultRepoOf;
  const serviceOf = options.serviceOf ?? repoOf;
  const seeds = [...new Set(seedNodes)];

  const dependents = new Map<string, string[]>();
  for (const edge of edges) {
    const list = dependents.get(edge.to) ?? [];
    list.push(edge.from);
    dependents.set(edge.to, list);
  }

  const visited = new Map<string, BlastRadiusNode>();
  const seedSet = new Set(seeds);
  const queue: BlastRadiusNode[] = seeds.map((seed) => ({
    node: seed,
    depth: 0,
    via: seed,
  }));
  while (queue.length > 0) {
    const current = queue.shift() as BlastRadiusNode;
    if (current.depth >= maxDepth) {
      continue;
    }
    for (const dependent of dependents.get(current.node) ?? []) {
      if (seedSet.has(dependent) || visited.has(dependent)) {
        continue;
      }
      const info: BlastRadiusNode = {
        node: dependent,
        depth: current.depth + 1,
        via: current.node,
      };
      visited.set(dependent, info);
      queue.push(info);
    }
  }

  const allNodes = [...visited.values()].sort(
    (a, b) => a.depth - b.depth || a.node.localeCompare(b.node),
  );
  const kept = allNodes.slice(0, maxNodes);
  const directDependents = allNodes
    .filter((entry) => entry.depth === 1)
    .map((entry) => entry.node);

  const affectedRepos = [
    ...new Set(
      [...seeds, ...allNodes.map((entry) => entry.node)]
        .map(repoOf)
        .filter((repo): repo is string => repo !== undefined),
    ),
  ].sort();
  const affectedServices = [
    ...new Set(
      [...seeds, ...allNodes.map((entry) => entry.node)]
        .map(serviceOf)
        .filter((service): service is string => service !== undefined),
    ),
  ].sort();

  const rawScore =
    allNodes.length * 10 +
    Math.max(0, affectedRepos.length - 1) * 15 +
    Math.max(0, affectedServices.length - 1) * 10;
  const severityScore = Math.min(100, rawScore);

  return {
    seeds,
    directDependents,
    transitiveDependents: kept,
    affectedServices,
    affectedRepos,
    severity: severityFor(severityScore),
    severityScore,
    truncated: allNodes.length > kept.length,
  };
}

/**
 * Tarjan strongly-connected components. Returns every cycle (component of
 * size > 1, or a self-loop), each sorted, with the outer list deterministic.
 */
export function findDependencyCycles(edges: readonly GraphEdge[]): string[][] {
  const adjacency = new Map<string, string[]>();
  const nodes = new Set<string>();
  for (const edge of edges) {
    nodes.add(edge.from);
    nodes.add(edge.to);
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  for (const [node, neighbors] of adjacency) {
    adjacency.set(node, [...new Set(neighbors)].sort());
  }

  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];

  const strongConnect = (start: string): void => {
    const work: Array<{ node: string; childIndex: number }> = [
      { node: start, childIndex: 0 },
    ];
    while (work.length > 0) {
      const frame = work[work.length - 1] as {
        node: string;
        childIndex: number;
      };
      const node = frame.node;
      if (frame.childIndex === 0) {
        indices.set(node, nextIndex);
        lowlink.set(node, nextIndex);
        nextIndex += 1;
        stack.push(node);
        onStack.add(node);
      }
      const neighbors = adjacency.get(node) ?? [];
      let recursed = false;
      while (frame.childIndex < neighbors.length) {
        const neighbor = neighbors[frame.childIndex] as string;
        frame.childIndex += 1;
        if (!indices.has(neighbor)) {
          work.push({ node: neighbor, childIndex: 0 });
          recursed = true;
          break;
        }
        if (onStack.has(neighbor)) {
          lowlink.set(
            node,
            Math.min(
              lowlink.get(node) as number,
              indices.get(neighbor) as number,
            ),
          );
        }
      }
      if (recursed) {
        continue;
      }
      if (lowlink.get(node) === indices.get(node)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop() as string;
          onStack.delete(member);
          component.push(member);
        } while (member !== node);
        components.push(component.sort());
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent !== undefined) {
        lowlink.set(
          parent.node,
          Math.min(
            lowlink.get(parent.node) as number,
            lowlink.get(node) as number,
          ),
        );
      }
    }
  };

  for (const node of [...nodes].sort()) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  const selfLoops = new Set(
    edges.filter((edge) => edge.from === edge.to).map((edge) => edge.from),
  );
  return components
    .filter(
      (component) =>
        component.length > 1 ||
        (component.length === 1 && selfLoops.has(component[0] as string)),
    )
    .sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? ""));
}
