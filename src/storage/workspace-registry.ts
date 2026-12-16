import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { z } from "zod";
import { withFileLock } from "./file-lock.js";

export const workspaceRecordSchema = z.object({
  systemName: z.string().min(1),
  repoPaths: z.array(z.string().min(1)).min(1),
  workspaceHash: z.string().min(1),
  createdAt: z.string().min(1),
});
export type WorkspaceRecord = z.infer<typeof workspaceRecordSchema>;

const workspaceRegistryFileSchema = z.object({
  version: z.literal(1),
  workspaces: z.array(workspaceRecordSchema),
});

function canonicalPath(path: string): string {
  const absolute = resolve(path);
  return existsSync(absolute) ? realpathSync(absolute) : absolute;
}

/** Deterministic workspace hash: SHA-256 prefix of sorted canonical repos. */
export function computeWorkspaceHash(repoPaths: readonly string[]): string {
  const canonical = repoPaths
    .map(canonicalPath)
    .sort((a, b) => a.localeCompare(b));
  return createHash("sha256")
    .update(canonical.join("\n"))
    .digest("hex")
    .slice(0, 16);
}

function isWithin(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${sep}`);
}

/**
 * Registry of single-repo and multi-repo "system workspaces" persisted at
 * `~/.engineering-brain/workspaces.json` (overrideable for tests).
 */
export class WorkspaceRegistry {
  private readonly registryPath: string;

  constructor(
    registryPath = join(homedir(), ".engineering-brain", "workspaces.json"),
  ) {
    this.registryPath = registryPath;
  }

  private async readRegistry(): Promise<{
    version: 1;
    workspaces: WorkspaceRecord[];
  }> {
    if (!existsSync(this.registryPath)) {
      return { version: 1, workspaces: [] };
    }
    const raw = await readFile(this.registryPath, "utf8");
    const parsed = workspaceRegistryFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new Error(
        `Corrupt workspace registry at ${this.registryPath}: ${parsed.error.message}`,
      );
    }
    return parsed.data;
  }

  private async writeRegistry(registry: {
    version: 1;
    workspaces: WorkspaceRecord[];
  }): Promise<void> {
    await mkdir(dirname(this.registryPath), { recursive: true });
    await writeFile(
      this.registryPath,
      `${JSON.stringify(registry, null, 2)}\n`,
      "utf8",
    );
  }

  /** Register (or refresh) a system workspace made of one or more repos. */
  async registerWorkspace(
    systemName: string,
    repoPaths: string[],
  ): Promise<WorkspaceRecord> {
    if (systemName.trim() === "") {
      throw new Error("systemName must be non-empty");
    }
    if (repoPaths.length === 0) {
      throw new Error("At least one repository path is required");
    }
    for (const repoPath of repoPaths) {
      if (!existsSync(repoPath)) {
        throw new Error(`Repository path does not exist: ${repoPath}`);
      }
    }
    await mkdir(dirname(this.registryPath), { recursive: true });
    return withFileLock(`${this.registryPath}.lock`, 5_000, async () => {
      const registry = await this.readRegistry();
      const workspaceHash = computeWorkspaceHash(repoPaths);
      const record: WorkspaceRecord = {
        systemName,
        repoPaths: repoPaths.map(canonicalPath),
        workspaceHash,
        createdAt: new Date().toISOString(),
      };
      const existingIndex = registry.workspaces.findIndex(
        (workspace) => workspace.workspaceHash === workspaceHash,
      );
      if (existingIndex === -1) {
        registry.workspaces.push(record);
      } else {
        const existing = registry.workspaces[existingIndex];
        registry.workspaces[existingIndex] = {
          ...record,
          createdAt: existing?.createdAt ?? record.createdAt,
        };
      }
      await this.writeRegistry(registry);
      return registry.workspaces.find(
        (workspace) => workspace.workspaceHash === workspaceHash,
      ) as WorkspaceRecord;
    });
  }

  /** Find the workspace owning `cwd` (or any nested subdirectory). */
  async resolveWorkspaceForPath(cwd: string): Promise<WorkspaceRecord | null> {
    const registry = await this.readRegistry();
    const candidate = canonicalPath(cwd);
    let best: WorkspaceRecord | null = null;
    let bestLength = -1;
    for (const workspace of registry.workspaces) {
      for (const repoPath of workspace.repoPaths) {
        if (isWithin(candidate, repoPath) && repoPath.length > bestLength) {
          best = workspace;
          bestLength = repoPath.length;
        }
      }
    }
    return best;
  }

  async listWorkspaces(): Promise<WorkspaceRecord[]> {
    return (await this.readRegistry()).workspaces;
  }
}
