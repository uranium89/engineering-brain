import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";

const stores: SqliteCacheStore[] = [];
const dirs: string[] = [];

function openStore(): { store: SqliteCacheStore; dbPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "eb-sqlite-"));
  dirs.push(dir);
  const dbPath = join(dir, "nested", "index.sqlite");
  const store = new SqliteCacheStore();
  store.open(dbPath);
  stores.push(store);
  return { store, dbPath };
}

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("SqliteCacheStore", () => {
  it("opens in WAL mode with a busy timeout", () => {
    const { store } = openStore();
    expect(store.handle.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(store.handle.pragma("busy_timeout", { simple: true })).toBe(5000);
  });

  it("is idempotent across re-opens", () => {
    const { store, dbPath } = openStore();
    store.close();
    stores.pop();
    const reopened = new SqliteCacheStore();
    reopened.open(dbPath);
    stores.push(reopened);
    const versions = reopened.handle
      .prepare("SELECT version FROM schema_migrations ORDER BY version")
      .all();
    expect(versions).toEqual([{ version: 1 }]);
  });

  it("upserts and reads indexed files with parameterized statements", () => {
    const { store } = openStore();
    store.upsertIndexedFile({
      repoId: "repo-a",
      filePath: "src/a.ts",
      sha256: "abc",
      mtimeMs: 1,
      language: "typescript",
    });
    store.upsertIndexedFile({
      repoId: "repo-a",
      filePath: "src/a.ts",
      sha256: "def",
      mtimeMs: 2,
      language: "typescript",
    });
    const record = store.getIndexedFile("repo-a", "src/a.ts");
    expect(record?.sha256).toBe("def");
    expect(record?.mtimeMs).toBe(2);
    expect(store.getIndexedFile("repo-a", "missing.ts")).toBeUndefined();
  });

  it("stores symbols and edges", () => {
    const { store } = openStore();
    store.replaceSymbols("repo-a", "src/a.ts", [
      {
        repoId: "repo-a",
        filePath: "src/a.ts",
        name: "alpha",
        kind: "function",
        line: 3,
        signature: "alpha(): void",
      },
      {
        repoId: "repo-a",
        filePath: "src/a.ts",
        name: "beta",
        kind: "class",
        line: 10,
        signature: "class Beta",
      },
    ]);
    store.replaceSymbols("repo-a", "src/a.ts", [
      {
        repoId: "repo-a",
        filePath: "src/a.ts",
        name: "gamma",
        kind: "function",
        line: 1,
        signature: "gamma(): number",
      },
    ]);
    const symbols = store.listSymbols("repo-a", "src/a.ts");
    expect(symbols.map((symbol) => symbol.name)).toEqual(["gamma"]);

    store.upsertEdges([
      {
        fromRepo: "repo-a",
        fromFile: "src/a.ts",
        toTarget: "src/b.ts",
        edgeKind: "import",
      },
    ]);
    expect(store.listEdgesFrom("repo-a", "src/a.ts")).toHaveLength(1);
  });

  it("indexes memory documents and searches with sanitized FTS5 queries", () => {
    const { store } = openStore();
    store.upsertMemoryIndex({
      id: "adr-1",
      tier: "repo",
      title: "Idempotency for payment retries",
      body: "Use an idempotency key stored in the ledger before publishing the webhook.",
      tags: "payments idempotency",
    });
    store.upsertMemoryIndex({
      id: "adr-2",
      tier: "global",
      title: "Outbox pattern",
      body: "Never dual-write to the database and Kafka in one transaction.",
      tags: "messaging outbox",
    });

    expect(store.searchMemory("idempotency")[0]?.id).toBe("adr-1");
    expect(store.searchMemory("outbox")[0]?.id).toBe("adr-2");
    expect(store.searchMemory("ledg")[0]?.id).toBe("adr-1");

    // FTS5 operators and punctuation must never leak into the query.
    for (const query of [
      "idempotency AND (webhook",
      'NEAR("ledger" "webhook")',
      "^outbox*",
      "title:outbox OR",
      '"; DROP TABLE memory_fts; --',
    ]) {
      expect(() => store.searchMemory(query)).not.toThrow();
    }
    expect(store.searchMemory("AND OR NOT")).toEqual([]);
  });

  it("replaces a memory index entry on re-upsert", () => {
    const { store } = openStore();
    store.upsertMemoryIndex({
      id: "inv-1",
      tier: "repo",
      title: "Single writer",
      body: "Only the ledger service writes the ledger table.",
      tags: "ownership",
    });
    store.upsertMemoryIndex({
      id: "inv-1",
      tier: "repo",
      title: "Single writer",
      body: "Only the ledger service may write the ledger tables directly.",
      tags: "ownership database",
    });
    const results = store.searchMemory("directly");
    expect(results).toHaveLength(1);
    expect(results[0]?.body).toContain("directly");
  });

  it("checkpoints and truncates the WAL before closing, idempotently", () => {
    const { store, dbPath } = openStore();
    store.upsertIndexedFile({
      repoId: "repo-a",
      filePath: "src/a.ts",
      sha256: "abc",
      mtimeMs: 1,
      language: "typescript",
    });
    const walPath = `${dbPath}-wal`;
    expect(existsSync(walPath)).toBe(true);
    expect(statSync(walPath).size).toBeGreaterThan(0);

    store.close();
    stores.pop();
    expect(existsSync(walPath) ? statSync(walPath).size : 0).toBe(0);
    expect(() => store.close()).not.toThrow();

    const reopened = new SqliteCacheStore();
    reopened.open(dbPath);
    stores.push(reopened);
    expect(reopened.getIndexedFile("repo-a", "src/a.ts")?.sha256).toBe("abc");
  });
});
