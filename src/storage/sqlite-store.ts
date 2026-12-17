import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import type { MemoryTier } from "../domain/types.js";
import { resolveBrainHomeDir } from "./brain-home.js";

export interface IndexedFileRecord {
  repoId: string;
  filePath: string;
  sha256: string;
  mtimeMs: number;
  language: string;
  updatedAt?: string;
}

export interface SymbolRecord {
  repoId: string;
  filePath: string;
  name: string;
  kind: string;
  line: number;
  signature: string;
}

export interface EdgeRecord {
  fromRepo: string;
  fromFile: string;
  toTarget: string;
  edgeKind: string;
}

export interface MemoryIndexRecord {
  id: string;
  tier: MemoryTier;
  title: string;
  body: string;
  tags: string;
}

export interface MemorySearchResult {
  id: string;
  tier: string;
  title: string;
  body: string;
  tags: string;
  rank: number;
}

/** Default shared cache database location for a workspace hash. */
export function defaultCacheDbPath(
  workspaceHash: string,
  brainHomeDir: string = resolveBrainHomeDir(),
): string {
  return join(brainHomeDir, "workspaces", workspaceHash, "index.sqlite");
}

const MIGRATIONS: readonly { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS indexed_files (
        repo_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        mtime_ms INTEGER NOT NULL,
        language TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (repo_id, file_path)
      );
      CREATE TABLE IF NOT EXISTS symbols (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        line INTEGER NOT NULL,
        signature TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_symbols_file ON symbols (repo_id, file_path);
      CREATE TABLE IF NOT EXISTS edges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_repo TEXT NOT NULL,
        from_file TEXT NOT NULL,
        to_target TEXT NOT NULL,
        edge_kind TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_edges_from ON edges (from_repo, from_file);
      CREATE INDEX IF NOT EXISTS idx_edges_target ON edges (to_target);
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
        id UNINDEXED,
        tier UNINDEXED,
        title,
        body,
        tags
      );
    `,
  },
];

/**
 * Escape an arbitrary user query into a safe FTS5 expression: every token is
 * double-quoted (so operators like `AND`, `(`, `*`, `:` lose their meaning)
 * and the last token gets a prefix wildcard for incremental search.
 */
export function sanitizeFtsQuery(rawQuery: string): string {
  const tokens = rawQuery.match(/[\p{L}\p{N}_]+/gu) ?? [];
  if (tokens.length === 0) {
    return "";
  }
  return tokens
    .map((token, index) =>
      index === tokens.length - 1 ? `"${token}"*` : `"${token}"`,
    )
    .join(" ");
}

/** SQLite (WAL) + FTS5 incremental cache shared by every MCP instance. */
export class SqliteCacheStore {
  private db: Database.Database | undefined;
  private dbPath: string | undefined;

  /** Path of the opened database (undefined while closed). */
  get databasePath(): string | undefined {
    return this.dbPath;
  }

  /** Open (creating parent directories and schema as needed). */
  open(dbPath: string): void {
    if (this.db !== undefined) {
      throw new Error("SqliteCacheStore is already open");
    }
    mkdirSync(dirname(dbPath), { recursive: true });
    const db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");
    this.db = db;
    this.dbPath = dbPath;
    this.migrate();
  }

  /**
   * Checkpoint the WAL back into the main database file and close the handle.
   * Idempotent and best-effort: a busy or already-closed database must never
   * prevent a container from shutting down cleanly.
   */
  close(): void {
    const db = this.db;
    this.db = undefined;
    this.dbPath = undefined;
    if (db === undefined) {
      return;
    }
    try {
      db.pragma("wal_checkpoint(TRUNCATE)");
    } catch {
      // Another connection may hold the WAL; closing is still the right move.
    }
    try {
      db.close();
    } catch {
      // Already closed: nothing left to release.
    }
  }

  /** Underlying handle, exposed for advanced read-only queries. */
  get handle(): Database.Database {
    return this.requireDb();
  }

  private requireDb(): Database.Database {
    if (this.db === undefined) {
      throw new Error("SqliteCacheStore is not open");
    }
    return this.db;
  }

  private migrate(): void {
    const db = this.requireDb();
    db.exec(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );`,
    );
    const has = db.prepare(
      "SELECT 1 AS present FROM schema_migrations WHERE version = ?",
    );
    const record = db.prepare(
      "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
    );
    for (const migration of MIGRATIONS) {
      if (has.get(migration.version) !== undefined) {
        continue;
      }
      db.transaction(() => {
        db.exec(migration.sql);
        record.run(migration.version, new Date().toISOString());
      })();
    }
  }

  upsertIndexedFile(entry: IndexedFileRecord): void {
    this.requireDb()
      .prepare(
        `INSERT INTO indexed_files
           (repo_id, file_path, sha256, mtime_ms, language, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (repo_id, file_path) DO UPDATE SET
           sha256 = excluded.sha256,
           mtime_ms = excluded.mtime_ms,
           language = excluded.language,
           updated_at = excluded.updated_at`,
      )
      .run(
        entry.repoId,
        entry.filePath,
        entry.sha256,
        entry.mtimeMs,
        entry.language,
        entry.updatedAt ?? new Date().toISOString(),
      );
  }

  getIndexedFile(
    repoId: string,
    filePath: string,
  ): IndexedFileRecord | undefined {
    const row = this.requireDb()
      .prepare(
        `SELECT repo_id, file_path, sha256, mtime_ms, language, updated_at
           FROM indexed_files WHERE repo_id = ? AND file_path = ?`,
      )
      .get(repoId, filePath) as
      | {
          repo_id: string;
          file_path: string;
          sha256: string;
          mtime_ms: number;
          language: string;
          updated_at: string;
        }
      | undefined;
    if (row === undefined) {
      return undefined;
    }
    return {
      repoId: row.repo_id,
      filePath: row.file_path,
      sha256: row.sha256,
      mtimeMs: row.mtime_ms,
      language: row.language,
      updatedAt: row.updated_at,
    };
  }

  replaceSymbols(
    repoId: string,
    filePath: string,
    symbols: SymbolRecord[],
  ): void {
    const db = this.requireDb();
    db.transaction(() => {
      db.prepare("DELETE FROM symbols WHERE repo_id = ? AND file_path = ?").run(
        repoId,
        filePath,
      );
      const insert = db.prepare(
        `INSERT INTO symbols (repo_id, file_path, name, kind, line, signature)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const symbol of symbols) {
        insert.run(
          symbol.repoId,
          symbol.filePath,
          symbol.name,
          symbol.kind,
          symbol.line,
          symbol.signature,
        );
      }
    })();
  }

  listSymbols(repoId: string, filePath: string): SymbolRecord[] {
    const rows = this.requireDb()
      .prepare(
        `SELECT repo_id, file_path, name, kind, line, signature
           FROM symbols WHERE repo_id = ? AND file_path = ? ORDER BY line`,
      )
      .all(repoId, filePath) as Array<{
      repo_id: string;
      file_path: string;
      name: string;
      kind: string;
      line: number;
      signature: string;
    }>;
    return rows.map((row) => ({
      repoId: row.repo_id,
      filePath: row.file_path,
      name: row.name,
      kind: row.kind,
      line: row.line,
      signature: row.signature,
    }));
  }

  upsertEdges(edges: EdgeRecord[]): void {
    const insert = this.requireDb().prepare(
      `INSERT INTO edges (from_repo, from_file, to_target, edge_kind)
       VALUES (?, ?, ?, ?)`,
    );
    this.requireDb().transaction(() => {
      for (const edge of edges) {
        insert.run(edge.fromRepo, edge.fromFile, edge.toTarget, edge.edgeKind);
      }
    })();
  }

  listEdgesFrom(repoId: string, filePath: string): EdgeRecord[] {
    const rows = this.requireDb()
      .prepare(
        `SELECT from_repo, from_file, to_target, edge_kind FROM edges
          WHERE from_repo = ? AND from_file = ?`,
      )
      .all(repoId, filePath) as Array<{
      from_repo: string;
      from_file: string;
      to_target: string;
      edge_kind: string;
    }>;
    return rows.map((row) => ({
      fromRepo: row.from_repo,
      fromFile: row.from_file,
      toTarget: row.to_target,
      edgeKind: row.edge_kind,
    }));
  }

  deleteEdgesFrom(repoId: string, filePath: string): void {
    this.requireDb()
      .prepare("DELETE FROM edges WHERE from_repo = ? AND from_file = ?")
      .run(repoId, filePath);
  }

  /** Every edge, optionally restricted to one repository. */
  listAllEdges(repoId?: string): EdgeRecord[] {
    const statement =
      repoId === undefined
        ? this.requireDb().prepare(
            `SELECT from_repo, from_file, to_target, edge_kind FROM edges ORDER BY from_repo, from_file, id`,
          )
        : this.requireDb().prepare(
            `SELECT from_repo, from_file, to_target, edge_kind FROM edges
              WHERE from_repo = ? ORDER BY from_file, id`,
          );
    const rows = (
      repoId === undefined ? statement.all() : statement.all(repoId)
    ) as Array<{
      from_repo: string;
      from_file: string;
      to_target: string;
      edge_kind: string;
    }>;
    return rows.map((row) => ({
      fromRepo: row.from_repo,
      fromFile: row.from_file,
      toTarget: row.to_target,
      edgeKind: row.edge_kind,
    }));
  }

  /** Case-insensitive symbol lookup by name or signature. */
  searchSymbols(query: string, limit = 25): SymbolRecord[] {
    const pattern = `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const rows = this.requireDb()
      .prepare(
        `SELECT repo_id, file_path, name, kind, line, signature FROM symbols
          WHERE name LIKE ? ESCAPE '\\' OR signature LIKE ? ESCAPE '\\'
          ORDER BY name, file_path, line LIMIT ?`,
      )
      .all(pattern, pattern, limit) as Array<{
      repo_id: string;
      file_path: string;
      name: string;
      kind: string;
      line: number;
      signature: string;
    }>;
    return rows.map((row) => ({
      repoId: row.repo_id,
      filePath: row.file_path,
      name: row.name,
      kind: row.kind,
      line: row.line,
      signature: row.signature,
    }));
  }

  countSymbols(repoId: string): number {
    const row = this.requireDb()
      .prepare("SELECT COUNT(*) AS count FROM symbols WHERE repo_id = ?")
      .get(repoId) as { count: number } | undefined;
    return row?.count ?? 0;
  }

  /** Whether a repo-relative file path exists in the index. */
  hasIndexedPath(filePath: string): boolean {
    const row = this.requireDb()
      .prepare(
        "SELECT 1 AS present FROM indexed_files WHERE file_path = ? LIMIT 1",
      )
      .get(filePath) as { present: number } | undefined;
    return row !== undefined;
  }

  /** Whether any indexed file lives under a directory prefix. */
  hasIndexedPathPrefix(prefix: string): boolean {
    const pattern = `${prefix.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const row = this.requireDb()
      .prepare(
        "SELECT 1 AS present FROM indexed_files WHERE file_path LIKE ? ESCAPE '\\' LIMIT 1",
      )
      .get(pattern) as { present: number } | undefined;
    return row !== undefined;
  }

  listIndexedFiles(repoId: string): IndexedFileRecord[] {
    const rows = this.requireDb()
      .prepare(
        `SELECT repo_id, file_path, sha256, mtime_ms, language, updated_at
           FROM indexed_files WHERE repo_id = ? ORDER BY file_path`,
      )
      .all(repoId) as Array<{
      repo_id: string;
      file_path: string;
      sha256: string;
      mtime_ms: number;
      language: string;
      updated_at: string;
    }>;
    return rows.map((row) => ({
      repoId: row.repo_id,
      filePath: row.file_path,
      sha256: row.sha256,
      mtimeMs: row.mtime_ms,
      language: row.language,
      updatedAt: row.updated_at,
    }));
  }

  /** Every indexed file across all repositories. */
  listAllIndexedFiles(): IndexedFileRecord[] {
    const rows = this.requireDb()
      .prepare(
        `SELECT repo_id, file_path, sha256, mtime_ms, language, updated_at
           FROM indexed_files ORDER BY repo_id, file_path`,
      )
      .all() as Array<{
      repo_id: string;
      file_path: string;
      sha256: string;
      mtime_ms: number;
      language: string;
      updated_at: string;
    }>;
    return rows.map((row) => ({
      repoId: row.repo_id,
      filePath: row.file_path,
      sha256: row.sha256,
      mtimeMs: row.mtime_ms,
      language: row.language,
      updatedAt: row.updated_at,
    }));
  }

  /** Remove a file and every derived row (symbols, edges) atomically. */
  deleteIndexedFile(repoId: string, filePath: string): void {
    const db = this.requireDb();
    db.transaction(() => {
      db.prepare(
        "DELETE FROM indexed_files WHERE repo_id = ? AND file_path = ?",
      ).run(repoId, filePath);
      db.prepare("DELETE FROM symbols WHERE repo_id = ? AND file_path = ?").run(
        repoId,
        filePath,
      );
      db.prepare("DELETE FROM edges WHERE from_repo = ? AND from_file = ?").run(
        repoId,
        filePath,
      );
    })();
  }

  upsertMemoryIndex(entry: MemoryIndexRecord): void {
    const db = this.requireDb();
    db.transaction(() => {
      db.prepare("DELETE FROM memory_fts WHERE id = ?").run(entry.id);
      db.prepare(
        `INSERT INTO memory_fts (id, tier, title, body, tags)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(entry.id, entry.tier, entry.title, entry.body, entry.tags);
    })();
  }

  searchMemory(query: string, limit = 10): MemorySearchResult[] {
    const ftsQuery = sanitizeFtsQuery(query);
    if (ftsQuery === "") {
      return [];
    }
    const rows = this.requireDb()
      .prepare(
        `SELECT id, tier, title, body, tags, bm25(memory_fts) AS rank
           FROM memory_fts WHERE memory_fts MATCH ?
          ORDER BY rank LIMIT ?`,
      )
      .all(ftsQuery, limit) as Array<{
      id: string;
      tier: string;
      title: string;
      body: string;
      tags: string;
      rank: number;
    }>;
    return rows;
  }
}
