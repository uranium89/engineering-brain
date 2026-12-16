import type { LinkReposResult } from "../services/repo-linker-service.js";
import { RepoLinkerService } from "../services/repo-linker-service.js";
import { WorkspaceRegistry } from "../storage/workspace-registry.js";

export const LINK_REPO_USAGE =
  "engineering-brain link-repo <system-name> <repo-path...>";

export interface LinkRepoCommandDeps {
  registryPath?: string;
  cacheDbPath?: (workspaceHash: string) => string;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  service?: RepoLinkerService;
}

function printResult(
  result: LinkReposResult,
  out: (text: string) => void,
): void {
  out(
    `Linked ${result.repos.length} repositories into "${result.workspace.systemName}"`,
  );
  out(`Workspace hash: ${result.workspace.workspaceHash}`);
  out(`Shared index: ${result.cacheDbPath}`);
  for (const repo of result.repos) {
    out(
      `- ${repo.repoPath} (${repo.repoId}): ${repo.indexedFiles} indexed files, ${repo.parsedFiles} parsed, ${repo.symbols} symbols, ${repo.edges} edges`,
    );
  }
  out(
    `Infra: ${result.infra.services.length} services, ${result.infra.resources.length} resources, ports [${result.infra.ports.join(", ")}]`,
  );
  if (result.infra.topics.length > 0) {
    out(`Topics/queues: ${result.infra.topics.join(", ")}`);
  }
  if (result.infra.databases.length > 0) {
    out(`Databases: ${result.infra.databases.join(", ")}`);
  }
  for (const warning of result.infra.warnings) {
    out(`warning: ${warning}`);
  }
}

/** Execute `engineering-brain link-repo`; returns a process exit code. */
export async function runLinkRepoCommand(
  argv: readonly string[],
  deps: LinkRepoCommandDeps = {},
): Promise<number> {
  const out =
    deps.stdout ?? ((text: string) => process.stdout.write(`${text}\n`));
  const err =
    deps.stderr ?? ((text: string) => process.stderr.write(`${text}\n`));
  const [systemName, ...repoPaths] = argv;
  if (systemName === undefined || repoPaths.length === 0) {
    err(LINK_REPO_USAGE);
    return 1;
  }
  try {
    const service =
      deps.service ??
      new RepoLinkerService({
        ...(deps.registryPath !== undefined
          ? { workspaceRegistry: new WorkspaceRegistry(deps.registryPath) }
          : {}),
        ...(deps.cacheDbPath !== undefined
          ? { cacheDbPath: deps.cacheDbPath }
          : {}),
      });
    const result = await service.linkRepos(systemName, repoPaths);
    printResult(result, out);
    return 0;
  } catch (error) {
    err(
      `engineering-brain link-repo failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return 1;
  }
}
