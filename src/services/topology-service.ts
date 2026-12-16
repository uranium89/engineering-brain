import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import { parse } from "yaml";
import {
  type ExtractorRegistry,
  IncrementalIndexer,
} from "../analyzers/ast-indexer.js";
import {
  type InfraTopologyFragment,
  scanInfraFiles,
} from "../analyzers/infra/infra-scanner.js";
import { createDefaultExtractorRegistry } from "../analyzers/language-extractors/registry.js";
import {
  type BlastRadiusReport,
  computeBlastRadius,
  findDependencyCycles,
  type GraphEdge,
} from "../domain/architecture/blast-radius.js";
import {
  advanceTo,
  canAdvanceTo,
  recordGateOutcome,
  requiredStagesForTier,
  type WorkflowSession,
} from "../domain/workflow/state-machine.js";
import { withFileLock } from "../storage/file-lock.js";
import { assertPathInsideRoot } from "../storage/path-guard.js";
import type {
  SqliteCacheStore,
  SymbolRecord,
} from "../storage/sqlite-store.js";
import {
  computeWorkspaceHash,
  type WorkspaceRecord,
  WorkspaceRegistry,
} from "../storage/workspace-registry.js";
import { repoIdForPath } from "./repo-linker-service.js";
import type { SessionStore } from "./session-store.js";

export type TopologyAction = "overview" | "impact" | "symbol_search" | "cycles";

export interface TopologyQuery {
  action: TopologyAction;
  sessionId?: string;
  targetPaths?: string[];
  query?: string;
  maxDepth?: number;
  maxNodes?: number;
}

export interface TopologyRepoSummary {
  repoPath: string;
  repoId: string;
  indexedFiles: number;
  symbols: number;
}

export interface TopologySessionUpdate {
  sessionId: string;
  gate: "TOPOLOGY";
  currentStage: string;
  advanced: boolean;
  note?: string;
}

export interface TopologyResponse {
  action: TopologyAction;
  summary: string;
  workspace?: {
    systemName: string;
    workspaceHash: string;
    repos: TopologyRepoSummary[];
  };
  refreshed?: {
    scannedFiles: number;
    parsedFiles: number;
    removedFiles: number;
  };
  blastRadius?: BlastRadiusReport;
  symbols?: SymbolRecord[];
  cycles?: string[][];
  cyclesTruncated?: boolean;
  topologyConfig?: unknown;
  infra?: {
    services: string[];
    resourceCount: number;
    ports: number[];
    topics: string[];
    databases: string[];
  };
  session?: TopologySessionUpdate;
}

export interface TopologyServiceDeps {
  repoRoot: string;
  store: SqliteCacheStore;
  sessionStore: SessionStore;
  workspaceRegistry?: WorkspaceRegistry;
  indexer?: IncrementalIndexer;
  extractorRegistry?: ExtractorRegistry;
  /** Set false to skip the incremental auto-refresh (tests/offline). */
  refresh?: boolean;
}

interface TopologyDocument {
  version?: number;
  services?: Array<{ name?: string; repo?: string; repoPath?: string }>;
  boundaries?: unknown[];
}

const MAX_CYCLES = 20;

function summaryCounts(fragment: InfraTopologyFragment): {
  services: string[];
  resourceCount: number;
  ports: number[];
  topics: string[];
  databases: string[];
} {
  return {
    services: [...new Set(fragment.services.map((service) => service.name))],
    resourceCount: fragment.resources.length,
    ports: fragment.ports,
    topics: fragment.topics,
    databases: fragment.databases,
  };
}

/** Queries the shared index + topology/memory for architecture context. */
export class TopologyService {
  private readonly deps: TopologyServiceDeps;

  constructor(deps: TopologyServiceDeps) {
    this.deps = deps;
  }

  private async resolveWorkspace(): Promise<WorkspaceRecord> {
    const registry = this.deps.workspaceRegistry ?? new WorkspaceRegistry();
    const registered = await registry.resolveWorkspaceForPath(
      this.deps.repoRoot,
    );
    if (registered !== null) {
      return registered;
    }
    const repoRoot = resolve(this.deps.repoRoot);
    return {
      systemName: basename(repoRoot),
      repoPaths: [repoRoot],
      workspaceHash: computeWorkspaceHash([repoRoot]),
      createdAt: new Date(0).toISOString(),
    };
  }

  private repoSummaries(workspace: WorkspaceRecord): TopologyRepoSummary[] {
    return workspace.repoPaths.map((repoPath) => {
      const repoId = repoIdForPath(repoPath);
      return {
        repoPath,
        repoId,
        indexedFiles: this.deps.store.listIndexedFiles(repoId).length,
        symbols: this.deps.store.countSymbols(repoId),
      };
    });
  }

  private async refreshRepos(
    repos: readonly TopologyRepoSummary[],
  ): Promise<NonNullable<TopologyResponse["refreshed"]>> {
    const indexer = this.deps.indexer ?? new IncrementalIndexer();
    const extractors =
      this.deps.extractorRegistry ?? createDefaultExtractorRegistry();
    const databasePath = this.deps.store.databasePath;
    const totals = { scannedFiles: 0, parsedFiles: 0, removedFiles: 0 };
    for (const repo of repos) {
      const stats = await indexer.indexRepository(
        repo.repoId,
        repo.repoPath,
        this.deps.store,
        extractors,
        databasePath !== undefined
          ? {
              batchLock: <T>(fn: () => Promise<T>) =>
                withFileLock(`${databasePath}.lock`, 10_000, fn),
            }
          : {},
      );
      totals.scannedFiles += stats.scannedFiles;
      totals.parsedFiles += stats.parsedFiles;
      totals.removedFiles += stats.removedFiles;
    }
    return totals;
  }

  private buildGraphEdges(repos: readonly TopologyRepoSummary[]): GraphEdge[] {
    const filesByRepo = repos.map((repo) => ({
      repo,
      files: this.deps.store.listIndexedFiles(repo.repoId),
    }));
    const SOURCE_EXTENSION =
      /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|go|py|rs|java|cs)$/;
    const nodesByFilePath = new Map<string, string[]>();
    const nodesByStem = new Map<string, string[]>();
    for (const { repo, files } of filesByRepo) {
      for (const file of files) {
        const node = `${repo.repoId}:${file.filePath}`;
        const exact = nodesByFilePath.get(file.filePath) ?? [];
        exact.push(node);
        nodesByFilePath.set(file.filePath, exact);
        const stem = file.filePath.replace(SOURCE_EXTENSION, "");
        const byStem = nodesByStem.get(stem) ?? [];
        byStem.push(node);
        nodesByStem.set(stem, byStem);
      }
    }
    // TypeScript imports use `.js` while files are `.ts`: match by stem too.
    const resolveTargets = (target: string): string[] => {
      const exact = nodesByFilePath.get(target);
      if (exact !== undefined) {
        return exact;
      }
      const stem = target.replace(SOURCE_EXTENSION, "");
      return nodesByStem.get(stem) ?? [];
    };
    const edges: GraphEdge[] = [];
    for (const { repo, files } of filesByRepo) {
      for (const file of files) {
        const from = `${repo.repoId}:${file.filePath}`;
        for (const edge of this.deps.store.listEdgesFrom(
          repo.repoId,
          file.filePath,
        )) {
          const targets = resolveTargets(edge.toTarget);
          if (targets.length === 0) {
            edges.push({ from, to: edge.toTarget, kind: edge.edgeKind });
            continue;
          }
          for (const target of targets) {
            edges.push({ from, to: target, kind: edge.edgeKind });
          }
        }
      }
    }
    return edges;
  }

  private async readTopologyYaml(): Promise<TopologyDocument | undefined> {
    const topologyPath = join(
      this.deps.repoRoot,
      ".engineering-brain",
      "topology.yaml",
    );
    if (!existsSync(topologyPath)) {
      return undefined;
    }
    assertPathInsideRoot(topologyPath, [this.deps.repoRoot]);
    try {
      const parsed: unknown = parse(await readFile(topologyPath, "utf8"));
      return typeof parsed === "object" && parsed !== null
        ? (parsed as TopologyDocument)
        : undefined;
    } catch {
      return undefined;
    }
  }

  private async completeTopologyStage(
    sessionId: string,
  ): Promise<TopologySessionUpdate> {
    const session = await this.deps.sessionStore.load(sessionId);
    if (session === null) {
      throw new Error(`Unknown session "${sessionId}"`);
    }
    const required = requiredStagesForTier(session.riskTier);
    if (!required.includes("TOPOLOGY")) {
      return {
        sessionId,
        gate: "TOPOLOGY",
        currentStage: session.currentStage,
        advanced: false,
        note: "TOPOLOGY is not mandatory for this risk tier",
      };
    }
    let updated: WorkflowSession = recordGateOutcome(session, {
      gate: "TOPOLOGY",
      status: "PASS",
      summary: "Topology and blast radius inspected",
    });
    let advanced = false;
    if (updated.currentStage === "TOPOLOGY") {
      const next = required[required.indexOf("TOPOLOGY") + 1];
      if (next !== undefined && canAdvanceTo(updated, next).allowed) {
        updated = advanceTo(updated, next);
        advanced = true;
      }
    }
    await this.deps.sessionStore.save(updated);
    return {
      sessionId,
      gate: "TOPOLOGY",
      currentStage: updated.currentStage,
      advanced,
    };
  }

  async query(input: TopologyQuery): Promise<TopologyResponse> {
    const workspace = await this.resolveWorkspace();
    const repos = this.repoSummaries(workspace);
    const refreshed =
      this.deps.refresh === false ? undefined : await this.refreshRepos(repos);
    const summaries = this.repoSummaries(workspace);
    const edges = this.buildGraphEdges(summaries);
    const topologyConfig = await this.readTopologyYaml();

    const repoPathByRepoId = new Map(
      summaries.map((repo) => [repo.repoId, repo.repoPath]),
    );
    const serviceNameByRepoPath = new Map<string, string>();
    for (const service of topologyConfig?.services ?? []) {
      const repoPath = service.repoPath ?? service.repo;
      if (typeof service.name === "string" && typeof repoPath === "string") {
        serviceNameByRepoPath.set(repoPath, service.name);
      }
    }
    const serviceOf = (node: string): string => {
      const repoId = node.split(":")[0] ?? "";
      const repoPath = repoPathByRepoId.get(repoId);
      return (
        (repoPath !== undefined
          ? serviceNameByRepoPath.get(repoPath)
          : undefined) ?? repoId
      );
    };

    const response: TopologyResponse = {
      action: input.action,
      summary: "",
      workspace: {
        systemName: workspace.systemName,
        workspaceHash: workspace.workspaceHash,
        repos: summaries,
      },
      ...(refreshed !== undefined ? { refreshed } : {}),
    };

    switch (input.action) {
      case "overview": {
        const indexer = this.deps.indexer ?? new IncrementalIndexer();
        const fragments: InfraTopologyFragment[] = [];
        for (const repo of summaries) {
          const files = await indexer.walkRepoFiles(repo.repoPath);
          fragments.push(await scanInfraFiles(repo.repoPath, files));
        }
        const merged: InfraTopologyFragment = {
          services: fragments.flatMap((fragment) => fragment.services),
          resources: fragments.flatMap((fragment) => fragment.resources),
          ports: [...new Set(fragments.flatMap((fragment) => fragment.ports))],
          topics: [
            ...new Set(fragments.flatMap((fragment) => fragment.topics)),
          ],
          databases: [
            ...new Set(fragments.flatMap((fragment) => fragment.databases)),
          ],
          warnings: fragments.flatMap((fragment) => fragment.warnings),
        };
        response.infra = summaryCounts(merged);
        if (topologyConfig !== undefined) {
          response.topologyConfig = topologyConfig;
        }
        response.summary = `Workspace "${workspace.systemName}": ${summaries.length} repos, ${summaries.reduce((total, repo) => total + repo.indexedFiles, 0)} indexed files, ${merged.services.length} infra services, ports [${merged.ports.join(", ")}]`;
        break;
      }
      case "impact": {
        const targetPaths = input.targetPaths ?? [];
        if (targetPaths.length === 0) {
          throw new Error("action=impact requires targetPaths");
        }
        const seeds: string[] = [];
        for (const target of targetPaths) {
          const absolute = assertPathInsideRoot(
            resolve(this.deps.repoRoot, target),
            workspace.repoPaths,
          );
          const repo = summaries.find(
            (candidate) =>
              absolute === candidate.repoPath ||
              absolute.startsWith(`${candidate.repoPath}${sep}`),
          );
          if (repo === undefined) {
            throw new Error(
              `Target path "${target}" is outside the system workspace`,
            );
          }
          const repoRelative = relative(repo.repoPath, absolute)
            .split(sep)
            .join("/");
          seeds.push(`${repo.repoId}:${repoRelative}`);
        }
        response.blastRadius = computeBlastRadius(edges, seeds, {
          maxDepth: input.maxDepth ?? 10,
          maxNodes: input.maxNodes ?? 100,
          serviceOf,
          repoOf: (node) => node.split(":")[0],
        });
        response.summary = `Blast radius for ${seeds.length} seed(s): ${response.blastRadius.transitiveDependents.length} dependent node(s), severity ${response.blastRadius.severity} (${response.blastRadius.severityScore}/100) across ${response.blastRadius.affectedRepos.length} repo(s)`;
        break;
      }
      case "symbol_search": {
        if (input.query === undefined || input.query.trim() === "") {
          throw new Error("action=symbol_search requires a query");
        }
        response.symbols = this.deps.store.searchSymbols(input.query, 25);
        response.summary = `${response.symbols.length} symbol(s) matching "${input.query}"`;
        break;
      }
      case "cycles": {
        const cycles = findDependencyCycles(edges);
        response.cycles = cycles.slice(0, MAX_CYCLES);
        response.cyclesTruncated = cycles.length > MAX_CYCLES;
        response.summary = `${cycles.length} dependency cycle(s) detected`;
        break;
      }
    }

    if (input.sessionId !== undefined) {
      response.session = await this.completeTopologyStage(input.sessionId);
    }
    return response;
  }
}
