import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { parse } from "yaml";
import {
  type ExtractorRegistry,
  IncrementalIndexer,
} from "../analyzers/ast-indexer.js";
import { createDefaultExtractorRegistry } from "../analyzers/language-extractors/registry.js";
import {
  type BoundaryEdge,
  type BoundaryRule,
  type BoundaryTopology,
  type BoundaryViolation,
  BUILTIN_HYGIENE_RULES,
  boundaryRuleSchema,
  evaluateBoundaries,
} from "../domain/architecture/boundary-evaluator.js";
import {
  advanceTo,
  canAdvanceTo,
  recordGateOutcome,
} from "../domain/workflow/state-machine.js";
import { withFileLock } from "../storage/file-lock.js";
import { MemoryRepository } from "../storage/memory-repo.js";
import type { SqliteCacheStore } from "../storage/sqlite-store.js";
import {
  computeWorkspaceHash,
  type WorkspaceRecord,
  WorkspaceRegistry,
} from "../storage/workspace-registry.js";
import { repoIdForPath } from "./repo-linker-service.js";
import type { SessionStore } from "./session-store.js";

export interface BoundaryServiceDeps {
  repoRoot: string;
  store: SqliteCacheStore;
  sessionStore: SessionStore;
  workspaceRegistry?: WorkspaceRegistry;
  indexer?: IncrementalIndexer;
  extractorRegistry?: ExtractorRegistry;
  refresh?: boolean;
}

export interface BoundaryCheckInput {
  sessionId?: string;
}

export interface BoundarySessionUpdate {
  sessionId: string;
  gate: "BOUNDARY_CONTRACT";
  status: "PASS" | "BLOCKED";
  currentStage: string;
  advanced: boolean;
  note?: string;
}

export interface BoundaryCheckResponse {
  status: "PASS" | "BLOCKED";
  violations: BoundaryViolation[];
  checkedRules: number;
  checkedEdges: number;
  invalidPatterns: string[];
  refreshed?: { scannedFiles: number; parsedFiles: number };
  session?: BoundarySessionUpdate;
  summary: string;
}

interface TopologyYamlShape {
  services?: Array<{ name?: string; repo?: string; repoPath?: string }>;
  resources?: Array<{ name?: string; ownerService?: string }>;
}

/** Runs declarative boundary rules over the indexed dependency graph. */
export class BoundaryService {
  private readonly deps: BoundaryServiceDeps;

  constructor(deps: BoundaryServiceDeps) {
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
      systemName: repoIdForPath(repoRoot),
      repoPaths: [repoRoot],
      workspaceHash: computeWorkspaceHash([repoRoot]),
      createdAt: new Date(0).toISOString(),
    };
  }

  private async refreshRepos(
    workspace: WorkspaceRecord,
  ): Promise<{ scannedFiles: number; parsedFiles: number } | undefined> {
    if (this.deps.refresh === false) {
      return undefined;
    }
    const indexer = this.deps.indexer ?? new IncrementalIndexer();
    const extractors =
      this.deps.extractorRegistry ?? createDefaultExtractorRegistry();
    const databasePath = this.deps.store.databasePath;
    const totals = { scannedFiles: 0, parsedFiles: 0 };
    for (const repoPath of workspace.repoPaths) {
      const stats = await indexer.indexRepository(
        repoIdForPath(repoPath),
        repoPath,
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
    }
    return totals;
  }

  private async loadRules(): Promise<{
    rules: BoundaryRule[];
    skipped: string[];
  }> {
    const rules: BoundaryRule[] = [...BUILTIN_HYGIENE_RULES];
    const skipped: string[] = [];
    const repository = new MemoryRepository({
      repoRoot: this.deps.repoRoot,
      cacheStore: this.deps.store,
    });
    try {
      const config = await repository.readProjectConfig(this.deps.repoRoot);
      for (const rawRule of config.boundaryRules) {
        const parsed = boundaryRuleSchema.safeParse(rawRule);
        if (parsed.success) {
          rules.push(parsed.data);
        } else {
          skipped.push(parsed.error.issues[0]?.message ?? "invalid rule");
        }
      }
    } catch {
      // No config yet: built-in hygiene rules still apply.
    }
    return { rules, skipped };
  }

  private async loadTopologyYaml(): Promise<TopologyYamlShape | undefined> {
    const topologyPath = join(
      this.deps.repoRoot,
      ".engineering-brain",
      "topology.yaml",
    );
    if (!existsSync(topologyPath)) {
      return undefined;
    }
    try {
      const parsed: unknown = parse(await readFile(topologyPath, "utf8"));
      return typeof parsed === "object" && parsed !== null
        ? (parsed as TopologyYamlShape)
        : undefined;
    } catch {
      return undefined;
    }
  }

  private buildEdges(
    workspace: WorkspaceRecord,
    serviceByRepoPath: ReadonlyMap<string, string>,
  ): BoundaryEdge[] {
    const edges: BoundaryEdge[] = [];
    for (const repoPath of workspace.repoPaths) {
      const repoId = repoIdForPath(repoPath);
      const service = serviceByRepoPath.get(repoPath);
      for (const file of this.deps.store.listIndexedFiles(repoId)) {
        for (const edge of this.deps.store.listEdgesFrom(
          repoId,
          file.filePath,
        )) {
          edges.push({
            fromFile: file.filePath,
            toFile: edge.toTarget,
            edgeKind: edge.edgeKind,
            ...(service !== undefined ? { fromService: service } : {}),
          });
        }
      }
    }
    return edges;
  }

  private async updateSession(
    sessionId: string,
    status: "PASS" | "BLOCKED",
    summary: string,
  ): Promise<BoundarySessionUpdate> {
    const session = await this.deps.sessionStore.load(sessionId);
    if (session === null) {
      throw new Error(`Unknown session "${sessionId}"`);
    }
    let updated = recordGateOutcome(session, {
      gate: "BOUNDARY_CONTRACT",
      status,
      summary,
    });
    let advanced = false;
    if (
      status === "PASS" &&
      updated.currentStage === "BOUNDARY_CONTRACT" &&
      canAdvanceTo(updated, "VERIFY").allowed
    ) {
      updated = advanceTo(updated, "VERIFY");
      advanced = true;
    }
    await this.deps.sessionStore.save(updated);
    return {
      sessionId,
      gate: "BOUNDARY_CONTRACT",
      status,
      currentStage: updated.currentStage,
      advanced,
    };
  }

  async check(input: BoundaryCheckInput = {}): Promise<BoundaryCheckResponse> {
    const workspace = await this.resolveWorkspace();
    const refreshed = await this.refreshRepos(workspace);
    const { rules } = await this.loadRules();
    const topologyYaml = await this.loadTopologyYaml();

    const serviceByRepoPath = new Map<string, string>();
    for (const service of topologyYaml?.services ?? []) {
      const repoPath = service.repoPath ?? service.repo;
      if (typeof service.name === "string" && typeof repoPath === "string") {
        serviceByRepoPath.set(repoPath, service.name);
      }
    }
    if (serviceByRepoPath.size === 0) {
      for (const repoPath of workspace.repoPaths) {
        serviceByRepoPath.set(
          repoPath,
          workspace.repoPaths.length === 1
            ? workspace.systemName
            : `${workspace.systemName}:${repoPath.slice(
                repoPath.lastIndexOf(sep) + 1,
              )}`,
        );
      }
    }

    const topology: BoundaryTopology = {
      services: [...serviceByRepoPath].map(([repoPath, name]) => ({
        name,
        repoPath,
      })),
      resources: (topologyYaml?.resources ?? [])
        .filter(
          (resource): resource is { name: string; ownerService: string } =>
            typeof resource.name === "string" &&
            typeof resource.ownerService === "string",
        )
        .map((resource) => ({
          name: resource.name,
          ownerService: resource.ownerService,
        })),
    };

    const edges = this.buildEdges(workspace, serviceByRepoPath);
    const result = evaluateBoundaries(rules, edges, topology);
    const status = result.passed ? "PASS" : "BLOCKED";
    const summary = result.passed
      ? `Boundary check passed: ${result.checkedRules} rules over ${result.checkedEdges} edges`
      : `Boundary check BLOCKED: ${result.violations.length} violation(s) across ${result.checkedRules} rules`;

    const response: BoundaryCheckResponse = {
      status,
      violations: result.violations,
      checkedRules: result.checkedRules,
      checkedEdges: result.checkedEdges,
      invalidPatterns: result.invalidPatterns,
      summary,
      ...(refreshed !== undefined ? { refreshed } : {}),
    };
    if (input.sessionId !== undefined) {
      response.session = await this.updateSession(
        input.sessionId,
        status,
        summary,
      );
    }
    return response;
  }
}
