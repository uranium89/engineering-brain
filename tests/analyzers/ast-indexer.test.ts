import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  IncrementalIndexer,
  SimpleExtractorRegistry,
  type TreeSitterExtractor,
} from "../../src/analyzers/ast-indexer.js";
import { GrammarLoader } from "../../src/analyzers/grammar-loader.js";
import { withFileLock } from "../../src/storage/file-lock.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";

const MAX_FILE_SIZE = 64;

let repoRoot: string;
let outsideRoot: string;
let store: SqliteCacheStore;
let parseCounts: Map<string, number>;
let extractor: TreeSitterExtractor;
let indexer: IncrementalIndexer;

function write(relativePath: string, content: string): void {
  const absolute = join(repoRoot, relativePath);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, content);
}

beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "eb-indexer-"));
  outsideRoot = mkdtempSync(join(tmpdir(), "eb-outside-"));
  store = new SqliteCacheStore();
  store.open(
    join(repoRoot, "..", `cache-${Date.now()}-${Math.random()}.sqlite`),
  );
  parseCounts = new Map();
  extractor = {
    language: "typescript",
    extensions: [".ts"],
    extract: ({ source, filePath, tree }) => {
      parseCounts.set(filePath, (parseCounts.get(filePath) ?? 0) + 1);
      return {
        symbols: [
          {
            name: `module-${tree.rootNode.type}`,
            kind: "function",
            exported: true,
            line: 1,
            signature: source.slice(0, 24),
          },
        ],
        edges: [
          { fromFile: filePath, rawTarget: "dep.ts", edgeKind: "import" },
        ],
        parseWarnings: [],
      };
    },
  };
  indexer = new IncrementalIndexer();

  write("src/a.ts", "export const a = 1;\n");
  write("src/b.ts", "export const b = 2;\n");
  write("go/main.go", "package main\n");
  write("README.md", "# fixture\n");
  write(".gitignore", "ignored/\n*.log\n");
  write("ignored/skip.ts", "export const skipped = true;\n");
  write("debug.log", "noise\n");
  write("node_modules/pkg/index.js", "module.exports = 1;\n");
  write("big.ts", `// ${"x".repeat(MAX_FILE_SIZE + 10)}\n`);
  writeFileSync(join(outsideRoot, "outside.ts"), "export const evil = 1;\n");
  symlinkSync(join(outsideRoot, "outside.ts"), join(repoRoot, "link.ts"));
});

afterEach(() => {
  store.close();
  rmSync(repoRoot, { recursive: true, force: true });
  rmSync(outsideRoot, { recursive: true, force: true });
});

function run(options = {}) {
  return indexer.indexRepository(
    "repo-1",
    repoRoot,
    store,
    new SimpleExtractorRegistry([extractor]),
    { maxFileSizeBytes: MAX_FILE_SIZE, ...options },
  );
}

describe("IncrementalIndexer", () => {
  it("indexes files on the first run, honoring ignore and size guards", async () => {
    const stats = await run();
    // .gitignore, README.md, go/main.go, src/a.ts, src/b.ts
    expect(stats.scannedFiles).toBe(5);
    expect(stats.parsedFiles).toBe(2);
    expect(stats.skippedTooLarge).toBe(1);
    expect(stats.symbols).toBe(2);
    expect(stats.edges).toBe(2);
    expect(stats.removedFiles).toBe(0);

    const indexed = store
      .listIndexedFiles("repo-1")
      .map((entry) => entry.filePath)
      .sort();
    expect(indexed).toEqual([
      ".gitignore",
      "README.md",
      "go/main.go",
      "src/a.ts",
      "src/b.ts",
    ]);
    expect(indexed).not.toContain("big.ts");
    expect(indexed).not.toContain("link.ts");
    expect(indexed).not.toContain("ignored/skip.ts");
    expect(indexed).not.toContain("debug.log");
    expect(indexed).not.toContain("node_modules/pkg/index.js");
  });

  it("re-parses zero files when nothing changed", async () => {
    await run();
    parseCounts.clear();
    const stats = await run();
    expect(stats.parsedFiles).toBe(0);
    expect(stats.skippedUnchanged).toBe(5);
    expect(parseCounts.size).toBe(0);
  });

  it("re-parses only the edited file", async () => {
    await run();
    parseCounts.clear();
    write("src/b.ts", "export const b = 42;\n");
    const stats = await run();
    expect(stats.parsedFiles).toBe(1);
    expect([...parseCounts.keys()]).toEqual(["src/b.ts"]);
  });

  it("prunes symbols and edges for deleted files", async () => {
    await run();
    expect(store.listSymbols("repo-1", "src/a.ts")).toHaveLength(1);
    expect(store.listEdgesFrom("repo-1", "src/a.ts")).toHaveLength(1);

    unlinkSync(join(repoRoot, "src/a.ts"));
    const stats = await run();
    expect(stats.removedFiles).toBe(1);
    expect(store.getIndexedFile("repo-1", "src/a.ts")).toBeUndefined();
    expect(store.listSymbols("repo-1", "src/a.ts")).toEqual([]);
    expect(store.listEdgesFrom("repo-1", "src/a.ts")).toEqual([]);
  });

  it("runs the batch inside the caller-provided lock", async () => {
    let lockCalls = 0;
    const stats = await run({
      batchLock: <T>(fn: () => Promise<T>) => {
        lockCalls += 1;
        return withFileLock(
          join(repoRoot, "..", `index-${Date.now()}.lock`),
          5_000,
          fn,
        );
      },
    });
    expect(lockCalls).toBe(1);
    expect(stats.scannedFiles).toBe(5);
  });
});

describe("GrammarLoader", () => {
  it("loads WASM grammars lazily and parses TypeScript", async () => {
    const loader = new GrammarLoader();
    expect(loader.grammarForFile("a.ts")).toBe("typescript");
    expect(loader.grammarForFile("a.go")).toBe("go");
    const parser = await loader.createParserForFile("a.ts");
    expect(parser).toBeDefined();
    const tree = parser?.parse("const x: number = 1;");
    expect(tree?.rootNode.type).toBe("program");
    tree?.delete();
    parser?.delete();
  });

  it("returns undefined for unsupported extensions", async () => {
    const loader = new GrammarLoader();
    expect(loader.grammarForFile("a.unknown")).toBeUndefined();
    expect(await loader.createParserForFile("a.unknown")).toBeUndefined();
  });
});
