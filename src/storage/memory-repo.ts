import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import {
  type MemoryDocument,
  memoryDocumentSchema,
  type ProjectConfig,
  projectConfigSchema,
} from "../domain/memory-schemas.js";
import type { MemoryStatus, MemoryTier } from "../domain/types.js";
import { resolveBrainHomeDir } from "./brain-home.js";
import { assertPathInsideRoot } from "./path-guard.js";
import type { SqliteCacheStore } from "./sqlite-store.js";

const KIND_DIRECTORIES: Record<MemoryDocument["kind"], string> = {
  adr: "adrs",
  invariant: "invariants",
  lesson: "invariants",
};

export interface MemoryRepositoryOptions {
  /** Root of the current repository (enables the `repo` tier). */
  repoRoot?: string;
  /**
   * Root of the global user brain. Defaults to `ENGINEERING_BRAIN_HOME`
   * when set, otherwise `~/.engineering-brain`.
   */
  globalRoot?: string;
  /** Shared FTS5 index. When omitted entries are not indexed. */
  cacheStore?: SqliteCacheStore;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

export interface MemoryFilter {
  tier?: MemoryTier;
  kind?: MemoryDocument["kind"];
  status?: MemoryStatus;
}

interface ParsedMemoryFile {
  data: Record<string, unknown>;
  body: string;
}

function parseMemoryFile(raw: string): ParsedMemoryFile {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (match === null) {
    throw new Error("Memory file is missing YAML frontmatter");
  }
  const yamlSource = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const data = parse(yamlSource) as unknown;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error("Memory frontmatter must be a YAML mapping");
  }
  return { data: data as Record<string, unknown>, body };
}

function renderMemoryFile(doc: MemoryDocument): string {
  const frontmatter = stringify({
    id: doc.id,
    kind: doc.kind,
    status: doc.status,
    tier: doc.tier,
    title: doc.title,
    createdAt: doc.createdAt,
    referencedPaths: doc.referencedPaths,
    tags: doc.tags,
  });
  return `---\n${frontmatter}---\n\n${doc.body.trim()}\n`;
}

/**
 * Three-tier knowledge repository: built-in playbooks (read-only),
 * `~/.engineering-brain/` (global) and `<repo>/.engineering-brain/` (repo).
 * Every disk access is contained by `assertPathInsideRoot`.
 */
export class MemoryRepository {
  private readonly repoRoot: string | undefined;
  private readonly globalRoot: string;
  private readonly cacheStore: SqliteCacheStore | undefined;
  private readonly now: () => Date;

  constructor(options: MemoryRepositoryOptions = {}) {
    this.repoRoot = options.repoRoot;
    this.globalRoot = options.globalRoot ?? resolveBrainHomeDir();
    this.cacheStore = options.cacheStore;
    this.now = options.now ?? (() => new Date());
  }

  private requireRepoRoot(): string {
    if (this.repoRoot === undefined) {
      throw new Error("This operation requires a repository root");
    }
    return this.repoRoot;
  }

  private rootFor(tier: MemoryTier): string {
    switch (tier) {
      case "repo":
        return this.requireRepoRoot();
      case "global":
        return this.globalRoot;
      case "builtin":
        throw new Error("Built-in playbooks are read-only");
    }
  }

  private brainDirFor(tier: Exclude<MemoryTier, "builtin">): string {
    return tier === "repo"
      ? join(this.requireRepoRoot(), ".engineering-brain")
      : this.globalRoot;
  }

  /** Create the repo brain layout and persist the project config. */
  async initRepoBrain(repoRoot: string, config: ProjectConfig): Promise<void> {
    const parsedConfig = projectConfigSchema.parse(config);
    const brainDir = join(repoRoot, ".engineering-brain");
    for (const directory of [
      brainDir,
      join(brainDir, "adrs"),
      join(brainDir, "invariants"),
      join(brainDir, "specs"),
      join(brainDir, "sessions"),
    ]) {
      await mkdir(directory, { recursive: true });
    }
    const configPath = assertPathInsideRoot(join(brainDir, "config.yaml"), [
      repoRoot,
    ]);
    await writeFile(configPath, stringify(parsedConfig), "utf8");
    const topologyPath = assertPathInsideRoot(join(brainDir, "topology.yaml"), [
      repoRoot,
    ]);
    if (!existsSync(topologyPath)) {
      await writeFile(
        topologyPath,
        stringify({ version: 1, services: [], boundaries: [] }),
        "utf8",
      );
    }
  }

  /** Read `.engineering-brain/config.yaml` for a repository. */
  async readProjectConfig(repoRoot: string): Promise<ProjectConfig> {
    const configPath = assertPathInsideRoot(
      join(repoRoot, ".engineering-brain", "config.yaml"),
      [repoRoot],
    );
    const raw = await readFile(configPath, "utf8");
    return projectConfigSchema.parse(parse(raw));
  }

  /**
   * Persist an entry as `draft` (regardless of the input status), with YAML
   * frontmatter, and sync it into the FTS5 index.
   */
  async writeDraftEntry(
    tier: "global" | "repo",
    doc: MemoryDocument,
  ): Promise<string> {
    const root = this.rootFor(tier);
    const draft = memoryDocumentSchema.parse({
      ...doc,
      tier,
      status: "draft",
      createdAt: doc.createdAt || this.now().toISOString(),
    });
    const directory = join(
      this.brainDirFor(tier),
      KIND_DIRECTORIES[draft.kind],
    );
    await mkdir(directory, { recursive: true });
    const filePath = assertPathInsideRoot(join(directory, `${draft.id}.md`), [
      root,
    ]);
    await writeFile(filePath, renderMemoryFile(draft), "utf8");
    this.cacheStore?.upsertMemoryIndex({
      id: draft.id,
      tier,
      title: draft.title,
      body: draft.body,
      tags: draft.tags.join(" "),
    });
    return filePath;
  }

  /**
   * Promote a draft to `active` after validating the approver, referenced
   * paths and the absence of a conflicting active entry with the same id.
   */
  async promoteEntry(
    tier: "global" | "repo",
    id: string,
    approver: string,
  ): Promise<MemoryDocument> {
    if (approver.trim() === "") {
      throw new Error(
        "Promotion requires a non-empty approver/rationale record",
      );
    }
    const doc = (await this.listEntries({ tier })).find(
      (entry) => entry.id === id,
    );
    if (doc === undefined) {
      throw new Error(`Memory entry "${id}" not found in tier "${tier}"`);
    }
    if (doc.status === "active") {
      throw new Error(`Memory entry "${id}" is already active`);
    }
    await this.validateReferencedPaths(tier, doc);
    const conflicting = await this.findConflictingActive(tier, id);
    if (conflicting !== undefined) {
      throw new Error(
        `Conflicting active entry with id "${id}" already exists in tier "${conflicting}"`,
      );
    }
    const promoted: MemoryDocument = { ...doc, status: "active" };
    const filePath = assertPathInsideRoot(
      join(
        this.brainDirFor(tier),
        KIND_DIRECTORIES[promoted.kind],
        `${promoted.id}.md`,
      ),
      [this.rootFor(tier)],
    );
    await writeFile(filePath, renderMemoryFile(promoted), "utf8");
    this.cacheStore?.upsertMemoryIndex({
      id: promoted.id,
      tier,
      title: promoted.title,
      body: promoted.body,
      tags: promoted.tags.join(" "),
    });
    return promoted;
  }

  private async findConflictingActive(
    tier: "global" | "repo",
    id: string,
  ): Promise<"global" | "repo" | undefined> {
    const tiers: ("global" | "repo")[] = ["repo", "global"];
    for (const candidate of tiers) {
      if (candidate === tier) {
        continue;
      }
      if (candidate === "repo" && this.repoRoot === undefined) {
        continue;
      }
      const entries = await this.listEntries({
        tier: candidate,
        status: "active",
      });
      if (entries.some((entry) => entry.id === id)) {
        return candidate;
      }
    }
    return undefined;
  }

  private async validateReferencedPaths(
    tier: "global" | "repo",
    doc: MemoryDocument,
  ): Promise<void> {
    const root = this.rootFor(tier);
    for (const referenced of doc.referencedPaths) {
      const candidate = isAbsolute(referenced)
        ? referenced
        : resolve(root, referenced);
      assertPathInsideRoot(candidate, [root]);
      if (!existsSync(candidate)) {
        throw new Error(
          `Referenced path "${referenced}" does not exist inside the workspace`,
        );
      }
    }
  }

  /** List entries across tiers, optionally filtered. */
  async listEntries(filter: MemoryFilter = {}): Promise<MemoryDocument[]> {
    const tiers: MemoryTier[] =
      filter.tier !== undefined
        ? [filter.tier]
        : [
            ...(this.repoRoot !== undefined ? (["repo"] as const) : []),
            "global",
          ];
    const entries: MemoryDocument[] = [];
    for (const tier of tiers) {
      if (tier === "builtin") {
        continue;
      }
      const brainDir = this.brainDirFor(tier);
      if (!existsSync(brainDir)) {
        continue;
      }
      for (const directoryName of new Set(Object.values(KIND_DIRECTORIES))) {
        const directory = join(brainDir, directoryName);
        if (!existsSync(directory)) {
          continue;
        }
        for (const fileName of await readdir(directory)) {
          if (!fileName.endsWith(".md")) {
            continue;
          }
          const raw = await readFile(join(directory, fileName), "utf8");
          const { data, body } = parseMemoryFile(raw);
          const doc = memoryDocumentSchema.parse({ ...data, body });
          if (filter.kind !== undefined && doc.kind !== filter.kind) {
            continue;
          }
          if (filter.status !== undefined && doc.status !== filter.status) {
            continue;
          }
          entries.push(doc);
        }
      }
    }
    return entries.sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }
}
