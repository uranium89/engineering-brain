import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveBrainHomeDir } from "../../src/storage/brain-home.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { defaultCacheDbPath } from "../../src/storage/sqlite-store.js";
import { WorkspaceRegistry } from "../../src/storage/workspace-registry.js";

const cleanup: string[] = [];
const originalBrainHome = process.env.ENGINEERING_BRAIN_HOME;

function makeTempDir(prefix = "eb-home-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(dir);
  return dir;
}

afterEach(() => {
  if (originalBrainHome === undefined) {
    delete process.env.ENGINEERING_BRAIN_HOME;
  } else {
    process.env.ENGINEERING_BRAIN_HOME = originalBrainHome;
  }
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("resolveBrainHomeDir", () => {
  it("falls back to ~/.engineering-brain when unset", () => {
    expect(resolveBrainHomeDir({})).toBe(join(homedir(), ".engineering-brain"));
  });

  it("honors ENGINEERING_BRAIN_HOME and normalizes it", () => {
    expect(resolveBrainHomeDir({ ENGINEERING_BRAIN_HOME: "/data/brain" })).toBe(
      "/data/brain",
    );
    expect(
      resolveBrainHomeDir({ ENGINEERING_BRAIN_HOME: "/data/other/../brain/" }),
    ).toBe("/data/brain");
  });

  it("rejects empty, relative and filesystem-root values", () => {
    for (const value of [
      "",
      "   ",
      "relative/path",
      ".",
      "..",
      "/",
      "/data/..",
    ]) {
      expect(() =>
        resolveBrainHomeDir({ ENGINEERING_BRAIN_HOME: value }),
      ).toThrow(/ENGINEERING_BRAIN_HOME/);
    }
  });
});

describe("ENGINEERING_BRAIN_HOME wiring", () => {
  it("redirects workspaces.json, index.sqlite and global memory", async () => {
    const home = makeTempDir();
    const repoRoot = makeTempDir();
    process.env.ENGINEERING_BRAIN_HOME = home;

    const registry = new WorkspaceRegistry();
    await registry.registerWorkspace("payments", [repoRoot]);
    expect(existsSync(join(home, "workspaces.json"))).toBe(true);

    expect(defaultCacheDbPath("abc123")).toBe(
      join(home, "workspaces", "abc123", "index.sqlite"),
    );

    const repository = new MemoryRepository({ repoRoot });
    const filePath = await repository.writeDraftEntry("global", {
      id: "adr-home",
      kind: "adr",
      status: "draft",
      tier: "global",
      title: "Container home",
      createdAt: "2026-01-01T00:00:00.000Z",
      referencedPaths: [],
      body: "Global brain lives on the mounted volume.",
      tags: [],
    });
    expect(filePath.startsWith(realpathSync(home))).toBe(true);
    expect(existsSync(filePath)).toBe(true);
  });

  it("fails fast when the configured home is invalid", () => {
    process.env.ENGINEERING_BRAIN_HOME = "relative";
    expect(() => new WorkspaceRegistry()).toThrow(/ENGINEERING_BRAIN_HOME/);
    expect(() => new MemoryRepository()).toThrow(/ENGINEERING_BRAIN_HOME/);
    expect(() => defaultCacheDbPath("x")).toThrow(/ENGINEERING_BRAIN_HOME/);
  });
});
