import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  RepoLinkerService,
  repoIdForPath,
} from "../../src/services/repo-linker-service.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";
import {
  computeWorkspaceHash,
  WorkspaceRegistry,
} from "../../src/storage/workspace-registry.js";

let sandbox: string;
let repoA: string;
let repoB: string;
let registryPath: string;
let cacheRoot: string;

function createRepo(name: string): string {
  const root = join(sandbox, name);
  mkdirSync(root, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: root });
  return root;
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-linker-"));
  repoA = createRepo("orders-service");
  repoB = createRepo("ledger-service");
  registryPath = join(sandbox, "registry", "workspaces.json");
  cacheRoot = join(sandbox, "cache");
  mkdirSync(join(repoA, "src"), { recursive: true });
  mkdirSync(join(repoB, "src"), { recursive: true });
  writeFileSync(join(repoA, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(
    join(repoB, "src", "b.go"),
    "package ledger\n\nfunc Exported() {}\n",
  );
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

function makeService(): RepoLinkerService {
  return new RepoLinkerService({
    workspaceRegistry: new WorkspaceRegistry(registryPath),
    cacheDbPath: (hash) => join(cacheRoot, hash, "index.sqlite"),
  });
}

describe("RepoLinkerService", () => {
  it("links multiple repositories into one shared workspace index", async () => {
    const result = await makeService().linkRepos("payments", [repoA, repoB]);

    expect(result.workspace.repoPaths).toHaveLength(2);
    expect(result.workspace.workspaceHash).toBe(
      computeWorkspaceHash([repoA, repoB]),
    );
    expect(result.repos).toHaveLength(2);
    const repoIds = result.repos.map((repo) => repo.repoId);
    expect(new Set(repoIds).size).toBe(2);
    for (const repo of result.repos) {
      expect(repo.indexedFiles).toBeGreaterThan(0);
      expect(repo.parsedFiles).toBeGreaterThan(0);
    }

    const store = new SqliteCacheStore();
    store.open(result.cacheDbPath);
    try {
      for (const repo of result.repos) {
        expect(store.listIndexedFiles(repo.repoId)).toHaveLength(1);
      }
    } finally {
      store.close();
    }
  });

  it("reuses the shared index incrementally on a second link", async () => {
    const first = await makeService().linkRepos("payments", [repoA, repoB]);
    const second = await makeService().linkRepos("payments", [repoB, repoA]);
    expect(second.workspace.workspaceHash).toBe(first.workspace.workspaceHash);
    for (const repo of second.repos) {
      expect(repo.parsedFiles).toBe(0);
    }
  });

  it("resolves any subdirectory back to the linked workspace", async () => {
    const result = await makeService().linkRepos("payments", [repoA, repoB]);
    const registry = new WorkspaceRegistry(registryPath);
    const resolved = await registry.resolveWorkspaceForPath(join(repoB, "src"));
    expect(resolved?.workspaceHash).toBe(result.workspace.workspaceHash);
  });

  it("computes stable repo ids", () => {
    expect(repoIdForPath(repoA)).toBe(repoIdForPath(join(repoA, ".")));
    expect(repoIdForPath(repoA)).not.toBe(repoIdForPath(repoB));
    expect(repoIdForPath(repoA)).toMatch(/^orders-service-[0-9a-f]{8}$/);
  });

  it("rejects missing repositories and empty systems", async () => {
    await expect(makeService().linkRepos("x", [])).rejects.toThrow();
    await expect(
      makeService().linkRepos("x", [join(sandbox, "missing")]),
    ).rejects.toThrow();
    await expect(makeService().linkRepos("  ", [repoA])).rejects.toThrow();
  });
});
