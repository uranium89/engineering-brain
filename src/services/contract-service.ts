import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { parse } from "yaml";
import {
  parseAsyncApi,
  parseJsonSchema,
} from "../analyzers/contracts/asyncapi-parser.js";
import { ContractParseError } from "../analyzers/contracts/contract-error.js";
import { parseOpenApi } from "../analyzers/contracts/openapi-parser.js";
import { parseProto } from "../analyzers/contracts/proto-parser.js";
import { parseSql } from "../analyzers/contracts/sql-parser.js";
import {
  checkJsonSchemaCompatibility,
  checkOpenApiCompatibility,
  checkProtoCompatibility,
  checkSqlCompatibility,
} from "../domain/contracts/compat-checker.js";
import type {
  ContractCheckResult,
  ContractFinding,
  ContractKind,
} from "../domain/contracts/types.js";
import {
  advanceTo,
  canAdvanceTo,
  recordGateOutcome,
} from "../domain/workflow/state-machine.js";
import { assertPathInsideRoot } from "../storage/path-guard.js";
import type { SessionStore } from "./session-store.js";
import type { TopologyService } from "./topology-service.js";

const execFileAsync = promisify(execFile);

const SAFE_GIT_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export interface ContractFileInput {
  path: string;
  before?: string;
  after?: string;
}

export interface ContractCheckInput {
  files: ContractFileInput[];
  sessionId?: string;
  gitBaseline?: string;
  includeTopologyImpact?: boolean;
}

export interface ContractFileReport {
  path: string;
  kind?: ContractKind;
  status: "compatible" | "breaking" | "hazard" | "skipped";
  findings: ContractFinding[];
  error?: string;
}

export interface ContractSessionUpdate {
  sessionId: string;
  gate: "BOUNDARY_CONTRACT";
  status: "PASS" | "BLOCKED";
  currentStage: string;
  advanced: boolean;
}

export interface ContractCheckResponse {
  status: "PASS" | "BLOCKED";
  compatible: boolean;
  files: ContractFileReport[];
  findings: ContractFinding[];
  impactedRepos?: string[];
  session?: ContractSessionUpdate;
  summary: string;
}

export interface ContractServiceDeps {
  repoRoot: string;
  sessionStore: SessionStore;
  topologyService?: TopologyService;
}

function detectKind(filePath: string, content: string): ContractKind {
  const extension = extname(filePath).toLowerCase();
  if (extension === ".proto") {
    return "protobuf";
  }
  if (extension === ".sql") {
    return "sql";
  }
  if ([".yaml", ".yml", ".json"].includes(extension)) {
    let parsed: unknown;
    try {
      parsed = parse(content);
    } catch {
      throw new ContractParseError(`Invalid YAML/JSON in ${filePath}`);
    }
    if (typeof parsed === "object" && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      if ("openapi" in record || "swagger" in record) {
        return "openapi";
      }
      if ("asyncapi" in record) {
        return "asyncapi";
      }
    }
    return "json-schema";
  }
  throw new ContractParseError(`Unsupported contract file type: ${filePath}`);
}

function checkContracts(
  kind: ContractKind,
  before: string,
  after: string,
  filePath: string,
  repoRoot: string,
): ContractCheckResult {
  const context = { filePath, repoRoot };
  switch (kind) {
    case "protobuf":
      return checkProtoCompatibility(parseProto(before), parseProto(after));
    case "openapi":
      return checkOpenApiCompatibility(
        parseOpenApi(before, context),
        parseOpenApi(after, context),
      );
    case "asyncapi": {
      const beforeSchemas = parseAsyncApi(before, context);
      const afterSchemas = parseAsyncApi(after, context);
      const findings = afterSchemas.flatMap((schema) => {
        const previous = beforeSchemas.find(
          (candidate) => candidate.name === schema.name,
        );
        return previous === undefined
          ? []
          : checkJsonSchemaCompatibility(previous, schema).findings;
      });
      return {
        compatible: findings.every(
          (finding) => finding.severity !== "breaking",
        ),
        findings,
      };
    }
    case "json-schema": {
      const beforeSchema = parseJsonSchema(before, filePath);
      const afterSchema = parseJsonSchema(after, filePath);
      return checkJsonSchemaCompatibility(beforeSchema, afterSchema);
    }
    case "sql":
      return checkSqlCompatibility(parseSql(before), parseSql(after));
  }
}

/** Diffs contract files (raw strings or git baseline vs working tree). */
export class ContractService {
  private readonly deps: ContractServiceDeps;

  constructor(deps: ContractServiceDeps) {
    this.deps = deps;
  }

  private async readGitBaseline(
    baseline: string,
    repoRelativePath: string,
  ): Promise<string | undefined> {
    if (!SAFE_GIT_REF.test(baseline)) {
      throw new Error(`Unsafe git baseline ref: ${baseline}`);
    }
    try {
      const { stdout } = await execFileAsync(
        "git",
        ["show", `${baseline}:${repoRelativePath}`],
        { cwd: this.deps.repoRoot },
      );
      return stdout;
    } catch {
      return undefined;
    }
  }

  private async updateSession(
    sessionId: string,
    status: "PASS" | "BLOCKED",
    summary: string,
  ): Promise<ContractSessionUpdate> {
    const session = await this.deps.sessionStore.load(sessionId);
    if (session === null) {
      throw new Error(`Unknown session "${sessionId}"`);
    }
    let updated = recordGateOutcome(session, {
      gate: "BOUNDARY_CONTRACT",
      status,
      summary,
    });
    let advanced = false;
    if (
      status === "PASS" &&
      updated.currentStage === "BOUNDARY_CONTRACT" &&
      canAdvanceTo(updated, "VERIFY").allowed
    ) {
      updated = advanceTo(updated, "VERIFY");
      advanced = true;
    }
    await this.deps.sessionStore.save(updated);
    return {
      sessionId,
      gate: "BOUNDARY_CONTRACT",
      status,
      currentStage: updated.currentStage,
      advanced,
    };
  }

  async check(input: ContractCheckInput): Promise<ContractCheckResponse> {
    if (input.files.length === 0) {
      throw new Error("brain_contract_check requires at least one file");
    }
    const reports: ContractFileReport[] = [];
    for (const file of input.files) {
      const absolute = assertPathInsideRoot(
        resolve(this.deps.repoRoot, file.path),
        [this.deps.repoRoot],
      );
      const repoRelative = relative(this.deps.repoRoot, absolute)
        .split(sep)
        .join("/");
      const after =
        file.after ??
        (existsSync(absolute) ? await readFile(absolute, "utf8") : undefined);
      const before =
        file.before ??
        (input.gitBaseline !== undefined
          ? await this.readGitBaseline(input.gitBaseline, repoRelative)
          : undefined);
      if (after === undefined) {
        reports.push({
          path: repoRelative,
          status: "skipped",
          findings: [],
          error: "No after/before content could be read",
        });
        continue;
      }
      try {
        const kind = detectKind(repoRelative, after);
        if (before === undefined) {
          reports.push({
            path: repoRelative,
            kind,
            status: "compatible",
            findings: [],
          });
          continue;
        }
        const result = checkContracts(
          kind,
          before,
          after,
          absolute,
          this.deps.repoRoot,
        );
        const hasBreaking = result.findings.some(
          (finding) => finding.severity === "breaking",
        );
        const hasHazard = result.findings.some(
          (finding) => finding.severity === "hazard",
        );
        reports.push({
          path: repoRelative,
          kind,
          status: hasBreaking
            ? "breaking"
            : hasHazard
              ? "hazard"
              : "compatible",
          findings: result.findings,
        });
      } catch (error) {
        reports.push({
          path: repoRelative,
          status: "skipped",
          findings: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const findings = reports.flatMap((report) => report.findings);
    const compatible = !reports.some((report) => report.status === "breaking");

    let impactedRepos: string[] | undefined;
    if (
      input.includeTopologyImpact !== false &&
      !compatible &&
      this.deps.topologyService !== undefined
    ) {
      try {
        const impact = await this.deps.topologyService.query({
          action: "impact",
          targetPaths: input.files.map((file) => file.path),
        });
        impactedRepos = impact.blastRadius?.affectedRepos;
      } catch {
        impactedRepos = undefined;
      }
    }

    const response: ContractCheckResponse = {
      status: compatible ? "PASS" : "BLOCKED",
      compatible,
      files: reports,
      findings,
      ...(impactedRepos !== undefined ? { impactedRepos } : {}),
      summary: compatible
        ? `Contract check passed across ${reports.length} file(s)${
            findings.length > 0
              ? ` with ${findings.length} non-breaking note(s)`
              : ""
          }`
        : `Contract check BLOCKED: ${findings.filter((finding) => finding.severity === "breaking").length} breaking change(s) across ${reports.length} file(s)`,
    };
    if (input.sessionId !== undefined) {
      response.session = await this.updateSession(
        input.sessionId,
        compatible ? "PASS" : "BLOCKED",
        response.summary,
      );
    }
    return response;
  }
}
