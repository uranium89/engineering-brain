import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type BranchType,
  type DagValidationResult,
  orderedAssignments,
  validateIssueDag,
} from "../domain/spec/dag-validator.js";
import {
  type RenderableIssue,
  type RenderedPath,
  type RenderedPathStatus,
  renderIssueMarkdown,
  renderSpecDocument,
} from "../domain/spec/issue-renderer.js";
import {
  advanceTo,
  canAdvanceTo,
  recordGateOutcome,
} from "../domain/workflow/state-machine.js";
import { assertPathInsideRoot } from "../storage/path-guard.js";
import type { SqliteCacheStore } from "../storage/sqlite-store.js";
import type { GhBridge, GhIssueSummary } from "./gh-bridge.js";
import type { SessionStore } from "./session-store.js";

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const PATH_TOKEN = /`([^`]+)`/g;
const FILE_EXTENSION =
  /\.(ts|tsx|js|jsx|json|ya?ml|md|sql|proto|go|py|rs|java|cs|toml|sh)$/;

export interface SpecIssueInput {
  number: number;
  title: string;
  branchType?: BranchType | undefined;
  dependsOn?: number[] | undefined;
  goal: string;
  readFiles?: string[] | undefined;
  architectureRules?: string[] | undefined;
  steps?: Array<{ heading: string; bullets: string[] }> | undefined;
  tests?: Array<{ path: string; cases: string[] }> | undefined;
  acceptanceCriteria?: string[] | undefined;
  labels?: string[] | undefined;
  milestone?: string | undefined;
}

export interface SpecInput {
  sessionId?: string | undefined;
  slug: string;
  milestone: { name: string; summary: string };
  epic: { goal: string };
  issues: SpecIssueInput[];
  writeFile?: boolean | undefined;
  publishToGithub?: boolean | undefined;
  importFromGithub?: boolean | undefined;
}

export interface SpecGithubResult {
  published: Array<{ number: number; url: string; title: string }>;
  imported: GhIssueSummary[];
  message?: string;
}

export interface SpecPathCheck {
  issueNumber: number;
  path: string;
  status: RenderedPathStatus;
}

export interface SpecSessionUpdate {
  sessionId: string;
  gate: "SPEC";
  status: "PASS" | "BLOCKED";
  currentStage: string;
  advanced: boolean;
}

export interface SpecResponse {
  status: "PASS" | "BLOCKED";
  markdown: string;
  specPath?: string;
  validation: DagValidationResult;
  pathChecks: SpecPathCheck[];
  session?: SpecSessionUpdate;
  github?: SpecGithubResult;
  summary: string;
}

export interface SpecServiceDeps {
  repoRoot: string;
  cacheStore: SqliteCacheStore;
  sessionStore: SessionStore;
  /** Optional, disabled-by-default GitHub bridge. */
  ghBridge?: GhBridge;
}

function pathsInText(text: string): string[] {
  const paths: string[] = [];
  for (const match of text.matchAll(PATH_TOKEN)) {
    const token = (match[1] ?? "").trim();
    if (token === "" || token.startsWith("-")) {
      continue;
    }
    if (
      FILE_EXTENSION.test(token) ||
      (token.includes("/") && !token.includes(" "))
    ) {
      paths.push(token);
    }
  }
  return paths;
}

/** Generates, validates and persists SF.MD-compliant issue specs. */
export class SpecService {
  private readonly deps: SpecServiceDeps;

  constructor(deps: SpecServiceDeps) {
    this.deps = deps;
  }

  private verifyPath(path: string): RenderedPathStatus {
    const normalized = path.replace(/^\.\//, "").replace(/^\/+/, "");
    if (this.deps.cacheStore.hasIndexedPath(normalized)) {
      return "verified";
    }
    const directory = normalized.includes("/")
      ? normalized.slice(0, normalized.lastIndexOf("/"))
      : "";
    if (
      directory !== "" &&
      this.deps.cacheStore.hasIndexedPathPrefix(`${directory}/`)
    ) {
      return "new";
    }
    return "confirm";
  }

  private async updateSession(
    sessionId: string,
    status: "PASS" | "BLOCKED",
    summary: string,
  ): Promise<SpecSessionUpdate> {
    const session = await this.deps.sessionStore.load(sessionId);
    if (session === null) {
      throw new Error(`Unknown session "${sessionId}"`);
    }
    let updated = recordGateOutcome(session, {
      gate: "SPEC",
      status,
      summary,
    });
    let advanced = false;
    if (
      status === "PASS" &&
      updated.currentStage === "SPEC" &&
      canAdvanceTo(updated, "IMPLEMENT").allowed
    ) {
      updated = advanceTo(updated, "IMPLEMENT");
      advanced = true;
    }
    await this.deps.sessionStore.save(updated);
    return {
      sessionId,
      gate: "SPEC",
      status,
      currentStage: updated.currentStage,
      advanced,
    };
  }

  private async syncGithub(
    input: SpecInput,
    issues: readonly RenderableIssue[],
  ): Promise<SpecGithubResult> {
    const bridge = this.deps.ghBridge;
    if (bridge === undefined) {
      return {
        published: [],
        imported: [],
        message: "GH_NOT_AVAILABLE: gh bridge is not configured",
      };
    }
    const status = await bridge.checkAvailability(this.deps.repoRoot);
    if (!status.available || !status.authenticated) {
      return {
        published: [],
        imported: [],
        message: status.message,
      };
    }
    const published: SpecGithubResult["published"] = [];
    if (input.publishToGithub === true) {
      for (const issue of issues) {
        const created = await bridge.createIssueFromSpec(this.deps.repoRoot, {
          title: issue.title,
          body: renderIssueMarkdown(issue),
          labels: issue.labels,
          ...(issue.milestone !== undefined
            ? { milestone: issue.milestone }
            : {}),
        });
        published.push({ ...created, title: issue.title });
      }
    }
    const imported =
      input.importFromGithub === true
        ? await bridge.listOpenIssues(this.deps.repoRoot)
        : [];
    return { published, imported };
  }

  async generate(input: SpecInput): Promise<SpecResponse> {
    if (!SLUG_PATTERN.test(input.slug)) {
      throw new Error(
        `Invalid spec slug "${input.slug}": use lowercase letters, digits and dashes`,
      );
    }
    if (input.issues.length === 0) {
      throw new Error("brain_spec requires at least one issue");
    }
    const session =
      input.sessionId !== undefined
        ? await this.deps.sessionStore.load(input.sessionId)
        : null;
    if (input.sessionId !== undefined && session === null) {
      throw new Error(`Unknown session "${input.sessionId}"`);
    }
    if (session !== null && session.riskTier === 2) {
      const fmeaGate = session.gates.find((gate) => gate.gate === "FMEA");
      if (
        fmeaGate === undefined ||
        (fmeaGate.status !== "PASS" && fmeaGate.status !== "WAIVED")
      ) {
        return {
          status: "BLOCKED",
          markdown: "",
          validation: {
            valid: false,
            order: [],
            cycles: [],
            assignments: [],
            errors: [
              "FMEA gate is not PASS: Tier 2 specs require a passing FMEA",
            ],
          },
          pathChecks: [],
          summary: "Spec generation blocked: FMEA must pass first.",
        };
      }
    }

    const validation = validateIssueDag(
      input.issues.map((issue) => ({
        number: issue.number,
        title: issue.title,
        ...(issue.branchType !== undefined
          ? { branchType: issue.branchType }
          : {}),
        dependsOn: issue.dependsOn ?? [],
      })),
    );
    if (!validation.valid) {
      return {
        status: "BLOCKED",
        markdown: "",
        validation,
        pathChecks: [],
        summary: `Spec blocked by DAG errors: ${validation.errors.join("; ")}`,
      };
    }

    const assignments = new Map(
      orderedAssignments(validation).map((assignment) => [
        assignment.number,
        assignment,
      ]),
    );
    const pathChecks: SpecPathCheck[] = [];
    const issues: RenderableIssue[] = input.issues.map((issue) => {
      const cited = new Set<string>([
        ...(issue.readFiles ?? []),
        ...(issue.steps ?? []).flatMap((step) =>
          step.bullets.flatMap((bullet) => pathsInText(bullet)),
        ),
        ...(issue.tests ?? []).flatMap((test) =>
          pathsInText(test.path).length > 0
            ? pathsInText(test.path)
            : [test.path],
        ),
      ]);
      const paths: RenderedPath[] = [...cited].map((path) => {
        const status = this.verifyPath(path);
        pathChecks.push({ issueNumber: issue.number, path, status });
        return { path, status };
      });
      const assignment = assignments.get(issue.number);
      if (assignment === undefined) {
        throw new Error(`Missing branch assignment for issue #${issue.number}`);
      }
      return {
        number: issue.number,
        title: issue.title,
        goal: issue.goal,
        readFiles: paths,
        architectureRules: issue.architectureRules ?? [],
        steps: issue.steps ?? [],
        tests: issue.tests ?? [],
        acceptanceCriteria: issue.acceptanceCriteria ?? [],
        labels: issue.labels ?? ["copilot-ready"],
        dependencies: issue.dependsOn ?? [],
        assignment,
        ...(issue.milestone !== undefined
          ? { milestone: issue.milestone }
          : {}),
      };
    });

    const markdown = renderSpecDocument({
      milestone: input.milestone,
      epic: { goal: input.epic.goal, childIssues: validation.order },
      issues,
    });

    let specPath: string | undefined;
    if (input.writeFile !== false) {
      const specsDir = join(this.deps.repoRoot, ".engineering-brain", "specs");
      await mkdir(specsDir, { recursive: true });
      specPath = assertPathInsideRoot(join(specsDir, `${input.slug}.md`), [
        this.deps.repoRoot,
      ]);
      await writeFile(specPath, markdown, "utf8");
    }

    const github =
      input.publishToGithub === true || input.importFromGithub === true
        ? await this.syncGithub(input, issues)
        : undefined;
    const response: SpecResponse = {
      status: "PASS",
      markdown,
      validation,
      pathChecks,
      ...(specPath !== undefined ? { specPath } : {}),
      ...(github !== undefined ? { github } : {}),
      summary: `Spec "${input.slug}" generated with ${issues.length} issue(s) in dependency order (${validation.order.join(
        ", ",
      )})`,
    };
    if (input.sessionId !== undefined) {
      response.session = await this.updateSession(
        input.sessionId,
        "PASS",
        response.summary,
      );
    }
    return response;
  }
}
