import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import {
  type ExtractorRegistry,
  IncrementalIndexer,
  type IndexOptions,
} from "../analyzers/ast-indexer.js";
import {
  type InfraTopologyFragment,
  scanInfraFiles,
} from "../analyzers/infra/infra-scanner.js";
import { createDefaultExtractorRegistry } from "../analyzers/language-extractors/registry.js";
import { withFileLock } from "../storage/file-lock.js";
import { assertPathInsideRoot } from "../storage/path-guard.js";
import {
  defaultCacheDbPath,
  SqliteCacheStore,
} from "../storage/sqlite-store.js";
import {
  type WorkspaceRecord,
  WorkspaceRegistry,
} from "../storage/workspace-registry.js";

export interface LinkedRepoSummary {
  repoPath: string;
  repoId: string;
  indexedFiles: number;
  parsedFiles: number;
  symbols: number;
  edges: number;
  infraServices: number;
  infraResources: number;
}

export interface LinkReposResult {
  workspace: WorkspaceRecord;
  cacheDbPath: string;
  repos: LinkedRepoSummary[];
  infra: InfraTopologyFragment;
}

export interface RepoLinkerDeps {
  workspaceRegistry?: WorkspaceRegistry;
  cacheDbPath?: (workspaceHash: string) => string;
  indexer?: IncrementalIndexer;
  extractorRegistry?: ExtractorRegistry;
  indexOptions?: IndexOptions;
  scanInfra?: boolean;
}

/** Stable per-repository id: `<basename>-<sha256 prefix>`. */
export function repoIdForPath(repoPath: string): string {
  const canonical = realpathSync(resolve(repoPath));
  const digest = createHash("sha256").update(canonical).digest("hex");
  return `${basename(canonical)}-${digest.slice(0, 8)}`;
}

/**
 * Binds multiple repositories into one System Workspace and indexes them into
 * the shared SQLite cache keyed by the deterministic `workspaceHash`.
 */
export class RepoLinkerService {
  private readonly deps: RepoLinkerDeps;

  constructor(deps: RepoLinkerDeps = {}) {
    this.deps = deps;
  }

  async linkRepos(
    systemName: string,
    repoPaths: readonly string[],
  ): Promise<LinkReposResult> {
    if (systemName.trim() === "") {
      throw new Error("systemName must be non-empty");
    }
    if (repoPaths.length === 0) {
      throw new Error("At least one repository path is required");
    }
    const roots = repoPaths.map((path) => realpathSync(resolve(path)));
    for (const root of roots) {
      assertPathInsideRoot(root, roots);
    }

    const registry = this.deps.workspaceRegistry ?? new WorkspaceRegistry();
    const workspace = await registry.registerWorkspace(systemName, roots);
    const cacheDbPath = (this.deps.cacheDbPath ?? defaultCacheDbPath)(
      workspace.workspaceHash,
    );
    const store = new SqliteCacheStore();
    store.open(cacheDbPath);
    try {
      const indexer = this.deps.indexer ?? new IncrementalIndexer();
      const extractors =
        this.deps.extractorRegistry ?? createDefaultExtractorRegistry();
      const repos: LinkedRepoSummary[] = [];
      const infraFragments: InfraTopologyFragment[] = [];

      for (const root of roots) {
        const repoId = repoIdForPath(root);
        const baseOptions: IndexOptions = this.deps.indexOptions ?? {};
        const stats = await indexer.indexRepository(
          repoId,
          root,
          store,
          extractors,
          {
            ...baseOptions,
            batchLock:
              baseOptions.batchLock ??
              (<T>(fn: () => Promise<T>) =>
                withFileLock(`${cacheDbPath}.lock`, 10_000, fn)),
          },
        );
        if (this.deps.scanInfra !== false) {
          const files = await indexer.walkRepoFiles(root);
          infraFragments.push(await scanInfraFiles(root, files));
        }
        repos.push({
          repoPath: root,
          repoId,
          indexedFiles: store.listIndexedFiles(repoId).length,
          parsedFiles: stats.parsedFiles,
          symbols: stats.symbols,
          edges: stats.edges,
          infraServices: 0,
          infraResources: 0,
        });
      }

      const infra: InfraTopologyFragment = {
        services: infraFragments.flatMap((fragment) => fragment.services),
        resources: infraFragments.flatMap((fragment) => fragment.resources),
        ports: [
          ...new Set(infraFragments.flatMap((fragment) => fragment.ports)),
        ].sort((a, b) => a - b),
        topics: [
          ...new Set(infraFragments.flatMap((fragment) => fragment.topics)),
        ],
        databases: [
          ...new Set(infraFragments.flatMap((fragment) => fragment.databases)),
        ],
        warnings: infraFragments.flatMap((fragment) => fragment.warnings),
      };
      for (const repo of repos) {
        repo.infraServices = infra.services.length;
        repo.infraResources = infra.resources.length;
      }
      return { workspace, cacheDbPath, repos, infra };
    } finally {
      store.close();
    }
  }
}
