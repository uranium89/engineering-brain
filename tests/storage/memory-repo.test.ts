import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MemoryDocument } from "../../src/domain/memory-schemas.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";

let repoRoot: string;
let globalRoot: string;
let cacheStore: SqliteCacheStore;
let repository: MemoryRepository;

function makeEntry(overrides: Partial<MemoryDocument> = {}): MemoryDocument {
  return {
    id: "inv-1",
    kind: "invariant",
    status: "draft",
    tier: "repo",
    title: "Single writer for ledger",
    createdAt: "2026-01-01T00:00:00.000Z",
    referencedPaths: [],
    body: "Only the ledger service writes the ledger table.",
    tags: ["ownership", "database"],
    ...overrides,
  };
}

beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "eb-repo-"));
  globalRoot = mkdtempSync(join(tmpdir(), "eb-global-"));
  cacheStore = new SqliteCacheStore();
  cacheStore.open(join(repoRoot, "cache", "index.sqlite"));
  repository = new MemoryRepository({ repoRoot, globalRoot, cacheStore });
});

afterEach(() => {
  cacheStore.close();
  rmSync(repoRoot, { recursive: true, force: true });
  rmSync(globalRoot, { recursive: true, force: true });
});

describe("MemoryRepository", () => {
  it("initializes the repo brain layout and config", async () => {
    await repository.initRepoBrain(repoRoot, {
      version: 1,
      systemName: "payments",
      repos: [{ name: "ledger", path: repoRoot }],
      riskOverrides: {},
      boundaryRules: [],
    });
    for (const directory of ["adrs", "invariants", "specs", "sessions"]) {
      expect(existsSync(join(repoRoot, ".engineering-brain", directory))).toBe(
        true,
      );
    }
    const config = await repository.readProjectConfig(repoRoot);
    expect(config.systemName).toBe("payments");
    expect(config.repos).toHaveLength(1);
    expect(
      existsSync(join(repoRoot, ".engineering-brain", "topology.yaml")),
    ).toBe(true);
  });

  it("always persists new entries as draft, with frontmatter", async () => {
    const filePath = await repository.writeDraftEntry(
      "repo",
      makeEntry({ status: "active" }),
    );
    expect(filePath.endsWith(join("invariants", "inv-1.md"))).toBe(true);
    const entries = await repository.listEntries({ tier: "repo" });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.status).toBe("draft");
    expect(entries[0]?.tier).toBe("repo");
    expect(entries[0]?.body).toContain("ledger table");
  });

  it("syncs drafts into the FTS5 index", async () => {
    await repository.writeDraftEntry("repo", makeEntry());
    const results = cacheStore.searchMemory("ownership");
    expect(results[0]?.id).toBe("inv-1");
    expect(results[0]?.tier).toBe("repo");
  });

  it("promotes a draft once referenced paths exist", async () => {
    writeFileSync(join(repoRoot, "README.md"), "# repo");
    await repository.writeDraftEntry(
      "repo",
      makeEntry({ referencedPaths: ["README.md"] }),
    );
    const promoted = await repository.promoteEntry("repo", "inv-1", "vinh");
    expect(promoted.status).toBe("active");
    const active = await repository.listEntries({
      tier: "repo",
      status: "active",
    });
    expect(active.map((entry) => entry.id)).toEqual(["inv-1"]);
  });

  it("refuses promotion when a referenced path is missing", async () => {
    await repository.writeDraftEntry(
      "repo",
      makeEntry({ referencedPaths: ["does/not/exist.ts"] }),
    );
    await expect(
      repository.promoteEntry("repo", "inv-1", "vinh"),
    ).rejects.toThrow("does not exist");
  });

  it("refuses promotion when a referenced path escapes the workspace", async () => {
    const outside = mkdtempSync(join(tmpdir(), "eb-outside-"));
    try {
      await repository.writeDraftEntry(
        "repo",
        makeEntry({ referencedPaths: [join(outside, "file.txt")] }),
      );
      await expect(
        repository.promoteEntry("repo", "inv-1", "vinh"),
      ).rejects.toThrow();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("requires a non-empty approver and rejects unknown ids", async () => {
    await repository.writeDraftEntry("repo", makeEntry());
    await expect(
      repository.promoteEntry("repo", "inv-1", "   "),
    ).rejects.toThrow("approver");
    await expect(
      repository.promoteEntry("repo", "nope", "vinh"),
    ).rejects.toThrow("not found");
  });

  it("rejects a conflicting active id in another tier", async () => {
    await repository.writeDraftEntry("repo", makeEntry());
    await repository.promoteEntry("repo", "inv-1", "vinh");
    await repository.writeDraftEntry("global", makeEntry());
    await expect(
      repository.promoteEntry("global", "inv-1", "vinh"),
    ).rejects.toThrow("Conflicting active entry");
  });

  it("filters entries by kind and status", async () => {
    await repository.writeDraftEntry(
      "repo",
      makeEntry({ id: "adr-1", kind: "adr", title: "Use outbox" }),
    );
    await repository.writeDraftEntry(
      "repo",
      makeEntry({ id: "les-1", kind: "lesson", title: "Retry storm" }),
    );
    expect(
      (await repository.listEntries({ tier: "repo", kind: "adr" })).map(
        (entry) => entry.id,
      ),
    ).toEqual(["adr-1"]);
    expect(
      await repository.listEntries({ tier: "repo", status: "active" }),
    ).toEqual([]);
  });

  it("rejects ids that could traverse the filesystem", async () => {
    await expect(
      repository.writeDraftEntry("repo", makeEntry({ id: "../escape" })),
    ).rejects.toThrow();
  });
});
