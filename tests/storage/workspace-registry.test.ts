import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeWorkspaceHash,
  WorkspaceRegistry,
} from "../../src/storage/workspace-registry.js";

const cleanup: string[] = [];

function makeTempDir(prefix = "eb-ws-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("WorkspaceRegistry", () => {
  it("computes a deterministic order-independent hash", () => {
    const a = makeTempDir();
    const b = makeTempDir();
    expect(computeWorkspaceHash([a, b])).toBe(computeWorkspaceHash([b, a]));
    expect(computeWorkspaceHash([a])).not.toBe(computeWorkspaceHash([a, b]));
    expect(computeWorkspaceHash([a])).toMatch(/^[0-9a-f]{16}$/);
  });

  it("registers a multi-repo workspace and resolves nested subdirectories", async () => {
    const repoA = makeTempDir();
    const repoB = makeTempDir();
    const registryPath = join(makeTempDir(), "workspaces.json");
    const registry = new WorkspaceRegistry(registryPath);

    const record = await registry.registerWorkspace("payments", [repoA, repoB]);
    expect(record.systemName).toBe("payments");
    expect(record.repoPaths).toHaveLength(2);
    expect(record.workspaceHash).toBe(computeWorkspaceHash([repoA, repoB]));

    const nested = join(repoB, "src", "deep");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(nested, { recursive: true });
    const resolved = await registry.resolveWorkspaceForPath(nested);
    expect(resolved?.workspaceHash).toBe(record.workspaceHash);
  });

  it("returns null for unrelated directories", async () => {
    const registry = new WorkspaceRegistry(
      join(makeTempDir(), "workspaces.json"),
    );
    await registry.registerWorkspace("payments", [makeTempDir()]);
    expect(await registry.resolveWorkspaceForPath(makeTempDir())).toBeNull();
  });

  it("deduplicates by hash and prefers the most specific repo", async () => {
    const parent = makeTempDir();
    const child = join(parent, "services", "ledger");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(child, { recursive: true });
    const registry = new WorkspaceRegistry(
      join(makeTempDir(), "workspaces.json"),
    );
    await registry.registerWorkspace("mono", [parent]);
    const ledger = await registry.registerWorkspace("ledger-only", [child]);

    expect(await registry.listWorkspaces()).toHaveLength(2);
    const nested = join(child, "src");
    mkdirSync(nested, { recursive: true });
    const resolved = await registry.resolveWorkspaceForPath(nested);
    expect(resolved?.workspaceHash).toBe(ledger.workspaceHash);
  });

  it("rejects empty names and missing repository paths", async () => {
    const registry = new WorkspaceRegistry(
      join(makeTempDir(), "workspaces.json"),
    );
    await expect(
      registry.registerWorkspace("", [makeTempDir()]),
    ).rejects.toThrow();
    await expect(
      registry.registerWorkspace("x", [join(makeTempDir(), "missing")]),
    ).rejects.toThrow("does not exist");
    await expect(registry.registerWorkspace("x", [])).rejects.toThrow();
  });
});
