import { isAbsolute, relative, resolve, sep } from "node:path";
import type { MemoryDocument } from "../domain/memory-schemas.js";
import type { RiskTier } from "../domain/types.js";
import {
  advanceTo,
  canAdvanceTo,
  recordGateOutcome,
  type WorkflowSession,
} from "../domain/workflow/state-machine.js";
import type { Playbook } from "../knowledge/playbooks/catalog.js";
import { matchPlaybooks } from "../knowledge/registry.js";
import type { MemoryRepository } from "../storage/memory-repo.js";
import type { SqliteCacheStore } from "../storage/sqlite-store.js";
import type { SessionStore } from "./session-store.js";

export interface SingleWriterOwner {
  resource: string;
  owner: string;
}

export interface ArchitectInput {
  sessionId?: string;
  problemStatement: string;
  consistencyChoice?: string;
  singleWriterOwners?: SingleWriterOwner[];
  selectedPatterns?: string[];
  rejectedAlternatives?: string[];
  tradeoffs?: string[];
  affectedPaths?: string[];
  riskTier?: RiskTier;
}

export interface ArchitectPlaybookSummary {
  id: string;
  title: string;
  summary: string;
  invariants: string[];
}

export interface ArchitectAdrSummary {
  id: string;
  filePath: string;
  status: "draft";
  title: string;
}

export interface ArchitectSessionUpdate {
  sessionId: string;
  gate: "ARCHITECT";
  status: "PASS";
  currentStage: string;
  advanced: boolean;
}

export interface ArchitectResponse {
  status: "PASS" | "NEEDS_INPUT";
  clarifyingQuestions: string[];
  playbooks: ArchitectPlaybookSummary[];
  adr?: ArchitectAdrSummary;
  session?: ArchitectSessionUpdate;
  summary: string;
}

export interface ArchitectServiceDeps {
  repoRoot: string;
  memoryRepository: MemoryRepository;
  sessionStore: SessionStore;
  cacheStore: SqliteCacheStore;
  now?: () => Date;
}

function slugify(value: string, max = 40): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
  return slug === "" ? "design" : slug;
}

function summarizePlaybook(playbook: Playbook): ArchitectPlaybookSummary {
  return {
    id: playbook.id,
    title: playbook.title,
    summary: playbook.summary,
    invariants: playbook.invariants,
  };
}

function renderAdrBody(
  input: ArchitectInput,
  playbooks: readonly Playbook[],
): string {
  const list = (items: readonly string[] | undefined): string =>
    items === undefined || items.length === 0
      ? "- (none recorded)"
      : items.map((item) => `- ${item}`).join("\n");
  return `# ADR: ${input.problemStatement}

## Context
${input.problemStatement}

## Decision
- Consistency model: ${input.consistencyChoice ?? "(unspecified)"}
- Selected patterns: ${
    input.selectedPatterns === undefined || input.selectedPatterns.length === 0
      ? "(none recorded)"
      : input.selectedPatterns.join(", ")
  }
- Single-writer ownership:
${
  input.singleWriterOwners === undefined ||
  input.singleWriterOwners.length === 0
    ? "  - (none recorded)"
    : input.singleWriterOwners
        .map((owner) => `  - ${owner.resource} -> ${owner.owner}`)
        .join("\n")
}

## Rejected alternatives
${list(input.rejectedAlternatives)}

## Trade-offs
${list(input.tradeoffs)}

## Playbook invariants to enforce
${playbooks
  .flatMap((playbook) =>
    playbook.invariants.map((invariant) => `- [${playbook.id}] ${invariant}`),
  )
  .join("\n")}

## Affected paths
${list(input.affectedPaths)}
`;
}

/** Produces architecture decisions: playbook lookup, validation, draft ADR. */
export class ArchitectService {
  private readonly deps: ArchitectServiceDeps;
  private readonly now: () => Date;

  constructor(deps: ArchitectServiceDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => new Date());
  }

  private normalizeAffectedPath(path: string): string {
    const absolute = isAbsolute(path)
      ? path
      : resolve(this.deps.repoRoot, path);
    const repoRelative = relative(this.deps.repoRoot, absolute)
      .split(sep)
      .join("/");
    return repoRelative;
  }

  private validateAffectedPaths(paths: readonly string[]): string[] {
    const questions: string[] = [];
    for (const path of paths) {
      const normalized = this.normalizeAffectedPath(path);
      if (
        normalized.startsWith("../") ||
        !this.deps.cacheStore.hasIndexedPath(normalized)
      ) {
        questions.push(
          `Affected path "${path}" is not an indexed workspace file; index the repository first or correct the path.`,
        );
      }
    }
    return questions;
  }

  async architect(input: ArchitectInput): Promise<ArchitectResponse> {
    const session: WorkflowSession | null =
      input.sessionId !== undefined
        ? await this.deps.sessionStore.load(input.sessionId)
        : null;
    if (input.sessionId !== undefined && session === null) {
      throw new Error(`Unknown session "${input.sessionId}"`);
    }
    const riskTier: RiskTier = session?.riskTier ?? input.riskTier ?? 1;

    const clarifyingQuestions: string[] = [];
    if (input.problemStatement.trim().length < 10) {
      clarifyingQuestions.push(
        "Describe the problem in more detail: what breaks, what must stay consistent, and for which users?",
      );
    }
    if (
      input.consistencyChoice === undefined ||
      input.consistencyChoice.trim() === ""
    ) {
      clarifyingQuestions.push(
        "Choose a consistency model (CP, AP, or PACELC with PC/EC) and state why.",
      );
    }
    if (riskTier === 2) {
      if (
        input.rejectedAlternatives === undefined ||
        input.rejectedAlternatives.length === 0
      ) {
        clarifyingQuestions.push(
          "List the rejected alternatives and why they were rejected (Tier 2 requires explicit trade-off analysis).",
        );
      }
      if (
        input.singleWriterOwners === undefined ||
        input.singleWriterOwners.length === 0
      ) {
        clarifyingQuestions.push(
          "Declare single-writer ownership for each stateful resource (resource -> owner service).",
        );
      }
    }
    if (input.affectedPaths !== undefined) {
      clarifyingQuestions.push(
        ...this.validateAffectedPaths(input.affectedPaths),
      );
    }

    const playbookQuery = [
      input.problemStatement,
      ...(input.selectedPatterns ?? []),
    ].join(" ");
    const matchedPlaybooks = matchPlaybooks(playbookQuery, { limit: 3 });
    const playbooks = matchedPlaybooks.map(summarizePlaybook);

    if (clarifyingQuestions.length > 0) {
      return {
        status: "NEEDS_INPUT",
        clarifyingQuestions,
        playbooks,
        summary: `Design needs input: ${clarifyingQuestions.length} clarifying question(s) before an ADR can be written.`,
      };
    }

    const now = this.now();
    const stamp = now
      .toISOString()
      .replace(/[:]/g, "")
      .replace(/\..+$/, "")
      .replace("T", "-");
    const id = `adr-${stamp}-${slugify(input.problemStatement)}`;
    const title = input.problemStatement.trim().slice(0, 120);
    const document: MemoryDocument = {
      id,
      kind: "adr",
      status: "draft",
      tier: "repo",
      title,
      createdAt: now.toISOString(),
      referencedPaths: input.affectedPaths ?? [],
      body: renderAdrBody(input, matchedPlaybooks),
      tags: [
        ...new Set(matchedPlaybooks.flatMap((playbook) => playbook.tags)),
      ].slice(0, 12),
    };
    const filePath = await this.deps.memoryRepository.writeDraftEntry(
      "repo",
      document,
    );

    const response: ArchitectResponse = {
      status: "PASS",
      clarifyingQuestions: [],
      playbooks,
      adr: { id, filePath, status: "draft", title },
      summary: `Draft ADR "${id}" written with ${playbooks.length} playbook(s) attached.`,
    };

    if (input.sessionId !== undefined && session !== null) {
      let updated = recordGateOutcome(session, {
        gate: "ARCHITECT",
        status: "PASS",
        summary: `ADR ${id} accepted`,
      });
      let advanced = false;
      if (
        updated.currentStage === "ARCHITECT" &&
        canAdvanceTo(updated, "FMEA").allowed
      ) {
        updated = advanceTo(updated, "FMEA");
        advanced = true;
      }
      await this.deps.sessionStore.save(updated);
      response.session = {
        sessionId: input.sessionId,
        gate: "ARCHITECT",
        status: "PASS",
        currentStage: updated.currentStage,
        advanced,
      };
    }
    return response;
  }
}
