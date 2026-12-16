import type { MemoryDocument } from "../domain/memory-schemas.js";
import type { MemoryStatus, MemoryTier } from "../domain/types.js";
import type { MemoryRepository } from "../storage/memory-repo.js";
import type {
  MemorySearchResult,
  SqliteCacheStore,
} from "../storage/sqlite-store.js";

export interface ProposeDraftInput {
  tier: "global" | "repo";
  id: string;
  kind: MemoryDocument["kind"];
  title: string;
  body: string;
  tags?: string[];
  referencedPaths?: string[];
}

export interface ProposeDraftResult {
  document: MemoryDocument;
  filePath: string;
}

export interface ListMemoryInput {
  tier?: MemoryTier;
  kind?: MemoryDocument["kind"];
  status?: MemoryStatus;
}

/** Orchestrates the 3-tier memory store and its FTS index. */
export class MemoryService {
  private readonly repository: MemoryRepository;
  private readonly cacheStore: SqliteCacheStore;
  private readonly now: () => Date;

  constructor(
    repository: MemoryRepository,
    cacheStore: SqliteCacheStore,
    now: () => Date = () => new Date(),
  ) {
    this.repository = repository;
    this.cacheStore = cacheStore;
    this.now = now;
  }

  async search(query: string, limit = 10): Promise<MemorySearchResult[]> {
    if (query.trim() === "") {
      throw new Error("search requires a non-empty query");
    }
    return this.cacheStore.searchMemory(query, limit);
  }

  async proposeDraft(input: ProposeDraftInput): Promise<ProposeDraftResult> {
    const document: MemoryDocument = {
      id: input.id,
      kind: input.kind,
      status: "draft",
      tier: input.tier,
      title: input.title,
      createdAt: this.now().toISOString(),
      referencedPaths: input.referencedPaths ?? [],
      body: input.body,
      tags: input.tags ?? [],
    };
    const filePath = await this.repository.writeDraftEntry(
      input.tier,
      document,
    );
    return { document, filePath };
  }

  async promote(
    tier: "global" | "repo",
    id: string,
    approver: string,
  ): Promise<MemoryDocument> {
    return this.repository.promoteEntry(tier, id, approver);
  }

  async list(filter: ListMemoryInput = {}): Promise<MemoryDocument[]> {
    return this.repository.listEntries(filter);
  }
}
