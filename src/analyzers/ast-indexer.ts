import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import ignore from "ignore";
import type Parser from "web-tree-sitter";
import type { LanguageExtractor } from "../domain/architecture/graph-types.js";
import { GrammarLoader } from "./grammar-loader.js";

export type {
  ExtractedEdge,
  ExtractedSymbol,
  ExtractionInput,
  ExtractionResult,
  LanguageExtractor,
} from "../domain/architecture/graph-types.js";

/** Default hard cap for a single source file (1 MB). */
export const DEFAULT_MAX_FILE_SIZE_BYTES = 1_048_576;

const DEFAULT_IGNORE_PATTERNS: readonly string[] = [
  "node_modules/",
  ".git/",
  "dist/",
  "target/",
  "vendor/",
  ".engineering-brain/",
  "coverage/",
];

const EXTENSION_TO_LANGUAGE: Readonly<Record<string, string>> = {
  ".go": "go",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".py": "python",
  ".rs": "rust",
  ".java": "java",
  ".cs": "csharp",
  ".md": "markdown",
  ".json": "json",
  ".yaml": "yaml",
  ".yml": "yaml",
};

export function languageForPath(filePath: string): string {
  return EXTENSION_TO_LANGUAGE[extname(filePath).toLowerCase()] ?? "unknown";
}

/** Minimal store surface the indexer depends on (satisfied by SqliteCacheStore). */
export interface IndexStore {
  readonly databasePath: string | undefined;
  getIndexedFile(
    repoId: string,
    filePath: string,
  ): IndexedFileSnapshot | undefined;
  upsertIndexedFile(entry: IndexedFileSnapshot): void;
  replaceSymbols(
    repoId: string,
    filePath: string,
    symbols: IndexSymbol[],
  ): void;
  upsertEdges(edges: IndexEdge[]): void;
  deleteEdgesFrom(repoId: string, filePath: string): void;
  listIndexedFiles(repoId: string): IndexedFileSnapshot[];
  deleteIndexedFile(repoId: string, filePath: string): void;
}

export interface IndexedFileSnapshot {
  repoId: string;
  filePath: string;
  sha256: string;
  mtimeMs: number;
  language: string;
  updatedAt?: string;
}

export interface IndexSymbol {
  repoId: string;
  filePath: string;
  name: string;
  kind: string;
  line: number;
  signature: string;
}

export interface IndexEdge {
  fromRepo: string;
  fromFile: string;
  toTarget: string;
  edgeKind: string;
}

export type TreeSitterExtractor = LanguageExtractor<Parser.Tree>;

export interface ExtractorRegistry {
  getForFile(filePath: string): TreeSitterExtractor | undefined;
}

/** Simple extension-based extractor registry. */
export class SimpleExtractorRegistry implements ExtractorRegistry {
  private readonly extractors: readonly TreeSitterExtractor[];

  constructor(extractors: readonly TreeSitterExtractor[] = []) {
    this.extractors = extractors;
  }

  getForFile(filePath: string): TreeSitterExtractor | undefined {
    const extension = extname(filePath).toLowerCase();
    return this.extractors.find((extractor) =>
      extractor.extensions.includes(extension),
    );
  }
}

export interface IndexStats {
  scannedFiles: number;
  parsedFiles: number;
  skippedUnchanged: number;
  skippedTooLarge: number;
  removedFiles: number;
  symbols: number;
  edges: number;
  parseWarnings: string[];
  durationMs: number;
}

export interface IndexOptions {
  maxFileSizeBytes?: number;
  /**
   * Optional lock wrapper supplied by the caller (analyzers never import the
   * storage layer). Use it to run the batch writes under `withFileLock`.
   */
  batchLock?: <T>(fn: () => Promise<T>) => Promise<T>;
  now?: () => Date;
}

/** Belt-and-braces containment check; the walker already skips symlinks. */
function assertInsideRoot(realRoot: string, candidate: string): void {
  const absolute = resolve(candidate);
  const inside = (path: string): boolean =>
    path === realRoot || path.startsWith(`${realRoot}${sep}`);
  if (!inside(absolute)) {
    throw new Error(`Path escapes repository root: ${candidate}`);
  }
  if (existsSync(absolute)) {
    const real = realpathSync(absolute);
    if (!inside(real)) {
      throw new Error(`Symlink escapes repository root: ${candidate}`);
    }
  }
}

/**
 * Incremental repository indexer: hashes files, skips unchanged
 * (`mtime_ms` + SHA-256) entries, parses changed files through WASM
 * tree-sitter and prunes deleted files from the cache.
 */
export class IncrementalIndexer {
  private readonly grammarLoader: GrammarLoader;

  constructor(grammarLoader: GrammarLoader = new GrammarLoader()) {
    this.grammarLoader = grammarLoader;
  }

  /** Walk a repository honoring `.gitignore` and default ignore rules. */
  async walkRepoFiles(repoRoot: string): Promise<string[]> {
    const root = realpathSync(resolve(repoRoot));
    const matcher = ignore().add(DEFAULT_IGNORE_PATTERNS);
    const gitignorePath = join(root, ".gitignore");
    if (existsSync(gitignorePath)) {
      matcher.add(readFileSync(gitignorePath, "utf8"));
    }
    const collected: string[] = [];

    const visit = async (directory: string): Promise<void> => {
      const entries = await readdir(directory, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const absolute = join(directory, entry.name);
        const relativePath = relative(root, absolute).split(sep).join("/");
        // Never follow symlinks: they could escape the repository root.
        if (entry.isSymbolicLink()) {
          continue;
        }
        if (entry.isDirectory()) {
          if (matcher.ignores(`${relativePath}/`)) {
            continue;
          }
          await visit(absolute);
          continue;
        }
        if (!entry.isFile()) {
          continue;
        }
        if (matcher.ignores(relativePath)) {
          continue;
        }
        collected.push(absolute);
      }
    };

    await visit(root);
    return collected.sort((a, b) => a.localeCompare(b));
  }

  /** Incrementally index a repository into the shared SQLite cache. */
  async indexRepository(
    repoId: string,
    repoRoot: string,
    store: IndexStore,
    extractors: ExtractorRegistry,
    options: IndexOptions = {},
  ): Promise<IndexStats> {
    const startedAt = Date.now();
    const now = options.now ?? (() => new Date());
    const maxFileSize = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
    const root = realpathSync(resolve(repoRoot));
    const files = await this.walkRepoFiles(root);
    const stats: IndexStats = {
      scannedFiles: 0,
      parsedFiles: 0,
      skippedUnchanged: 0,
      skippedTooLarge: 0,
      removedFiles: 0,
      symbols: 0,
      edges: 0,
      parseWarnings: [],
      durationMs: 0,
    };

    const run = async (): Promise<void> => {
      const indexed = new Map(
        store
          .listIndexedFiles(repoId)
          .map((entry) => [entry.filePath, entry] as const),
      );
      const seen = new Set<string>();

      for (const absolute of files) {
        let fileStat: ReturnType<typeof statSync>;
        try {
          fileStat = statSync(absolute);
        } catch {
          continue;
        }
        if (!fileStat.isFile() || fileStat.size > maxFileSize) {
          stats.skippedTooLarge += 1;
          continue;
        }
        assertInsideRoot(root, absolute);

        const filePath = relative(root, absolute).split(sep).join("/");
        stats.scannedFiles += 1;
        seen.add(filePath);
        const source = readFileSync(absolute, "utf8");
        const sha256 = createHash("sha256").update(source).digest("hex");
        const existing = indexed.get(filePath);
        if (
          existing !== undefined &&
          existing.sha256 === sha256 &&
          existing.mtimeMs === fileStat.mtimeMs
        ) {
          stats.skippedUnchanged += 1;
          continue;
        }

        const extractor = extractors.getForFile(filePath);
        const symbols: IndexSymbol[] = [];
        const edges: IndexEdge[] = [];
        if (extractor !== undefined) {
          const parser = await this.grammarLoader.createParserForFile(filePath);
          if (parser !== undefined) {
            let tree: Parser.Tree | null = null;
            try {
              tree = parser.parse(source);
              if (tree !== null) {
                const extracted = extractor.extract({
                  source,
                  filePath,
                  tree,
                });
                for (const symbol of extracted.symbols) {
                  symbols.push({
                    repoId,
                    filePath,
                    name: symbol.name,
                    kind: symbol.kind,
                    line: symbol.line,
                    signature: symbol.signature,
                  });
                }
                for (const edge of extracted.edges) {
                  edges.push({
                    fromRepo: repoId,
                    fromFile: filePath,
                    toTarget: edge.resolvedTarget ?? edge.rawTarget,
                    edgeKind: edge.edgeKind,
                  });
                }
                for (const warning of extracted.parseWarnings) {
                  stats.parseWarnings.push(warning);
                }
                stats.parsedFiles += 1;
              }
            } finally {
              tree?.delete();
              parser.delete();
            }
          }
        }

        store.upsertIndexedFile({
          repoId,
          filePath,
          sha256,
          mtimeMs: fileStat.mtimeMs,
          language: extractor?.language ?? languageForPath(filePath),
          updatedAt: now().toISOString(),
        });
        store.replaceSymbols(repoId, filePath, symbols);
        store.deleteEdgesFrom(repoId, filePath);
        if (edges.length > 0) {
          store.upsertEdges(edges);
        }
        stats.symbols += symbols.length;
        stats.edges += edges.length;
      }

      for (const filePath of indexed.keys()) {
        if (!seen.has(filePath)) {
          store.deleteIndexedFile(repoId, filePath);
          stats.removedFiles += 1;
        }
      }
    };

    if (options.batchLock !== undefined) {
      await options.batchLock(run);
    } else {
      await run();
    }
    stats.durationMs = Date.now() - startedAt;
    return stats;
  }
}
