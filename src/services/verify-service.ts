import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  type ChaosMatrixResult,
  chaosScenarioIdSchema,
  deriveChaosMatrix,
  subsystemSchema,
} from "../domain/distributed/chaos-matrix.js";
import {
  advanceTo,
  canAdvanceTo,
  recordGateOutcome,
} from "../domain/workflow/state-machine.js";
import { assertPathInsideRoot } from "../storage/path-guard.js";
import type { SqliteCacheStore } from "../storage/sqlite-store.js";
import type { BoundaryService } from "./boundary-service.js";
import type { ContractService } from "./contract-service.js";
import type { SessionStore } from "./session-store.js";

export const buildTestCommandEvidenceSchema = z.object({
  command: z.string().min(1),
  exitCode: z.number().int(),
  skippedAssertions: z.number().int().nonnegative().optional(),
  outputSummary: z.string().optional(),
});
export type BuildTestCommandEvidence = z.infer<
  typeof buildTestCommandEvidenceSchema
>;

export const chaosTestEvidenceSchema = z.object({
  scenarioId: chaosScenarioIdSchema,
  testFilePath: z.string().min(1),
  assertions: z.number().int().nonnegative().optional(),
});
export type ChaosTestEvidence = z.infer<typeof chaosTestEvidenceSchema>;

export const verifyInputSchema = z.object({
  sessionId: z.string().min(1),
  buildAndTestCommands: z.array(buildTestCommandEvidenceSchema).min(1),
  chaosTests: z.array(chaosTestEvidenceSchema).optional(),
  touchedSubsystems: z.array(subsystemSchema).optional(),
  targetQps: z.number().finite().positive().optional(),
});
export type VerifyInput = z.infer<typeof verifyInputSchema>;

export interface VerifyFailedCheck {
  check: string;
  detail: string;
  remediation: string;
}

export interface VerifySessionUpdate {
  sessionId: string;
  gate: "VERIFY";
  status: "PASS" | "BLOCKED";
  currentStage: string;
  advanced: boolean;
}

export interface VerifyResponse {
  status: "PASS" | "BLOCKED";
  failedChecks: VerifyFailedCheck[];
  chaosMatrix?: ChaosMatrixResult;
  boundaryStatus?: "PASS" | "BLOCKED";
  contractStatus?: "PASS" | "BLOCKED" | "SKIPPED";
  receiptPath?: string;
  draftLessonPrompt?: string;
  session?: VerifySessionUpdate;
  summary: string;
}

export interface VerifyServiceDeps {
  repoRoot: string;
  sessionStore: SessionStore;
  cacheStore: SqliteCacheStore;
  boundaryService: BoundaryService;
  contractService: ContractService;
  now?: () => Date;
}

const CONTRACT_FILE_PATTERN =
  /(\.proto|\.sql|openapi[^/]*\.(ya?ml|json)|asyncapi[^/]*\.(ya?ml|json))$/i;

/**
 * Final hard gate: prior gates, fresh static boundary/contract checks, real
 * build/test evidence and Tier 2 chaos coverage must all be sound before the
 * session transitions to DONE.
 */
export class VerifyService {
  private readonly deps: VerifyServiceDeps;
  private readonly now: () => Date;

  constructor(deps: VerifyServiceDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => new Date());
  }

  async verify(input: VerifyInput): Promise<VerifyResponse> {
    const parsed = verifyInputSchema.parse(input);
    const session = await this.deps.sessionStore.load(parsed.sessionId);
    if (session === null) {
      throw new Error(`Unknown session "${parsed.sessionId}"`);
    }
    const failedChecks: VerifyFailedCheck[] = [];

    const transition = canAdvanceTo(session, "VERIFY");
    if (!transition.allowed) {
      failedChecks.push({
        check: "prior_gates",
        detail: `Missing gates: ${transition.missingGates.join(", ")}`,
        remediation: transition.remediation,
      });
    }

    let boundaryStatus: "PASS" | "BLOCKED" | undefined;
    try {
      const boundary = await this.deps.boundaryService.check();
      boundaryStatus = boundary.status;
      if (boundary.status !== "PASS") {
        failedChecks.push({
          check: "boundary_regression",
          detail: `${boundary.violations.length} boundary violation(s) on current repo state`,
          remediation:
            "Run brain_boundary_check, fix every violation (no waivers at VERIFY).",
        });
      }
    } catch (error) {
      failedChecks.push({
        check: "boundary_regression",
        detail: error instanceof Error ? error.message : String(error),
        remediation: "Run brain_boundary_check and fix the reported error.",
      });
    }

    let contractStatus: "PASS" | "BLOCKED" | "SKIPPED" = "SKIPPED";
    const contractFiles = this.deps.cacheStore
      .listAllIndexedFiles()
      .map((file) => file.filePath)
      .filter((filePath) => CONTRACT_FILE_PATTERN.test(filePath))
      .filter((filePath) => existsSync(join(this.deps.repoRoot, filePath)));
    if (contractFiles.length > 0) {
      try {
        const contract = await this.deps.contractService.check({
          files: contractFiles.map((path) => ({ path })),
          gitBaseline: "HEAD",
          includeTopologyImpact: false,
        });
        contractStatus = contract.status;
        if (contract.status !== "PASS") {
          failedChecks.push({
            check: "contract_regression",
            detail: contract.summary,
            remediation:
              "Run brain_contract_check and follow the expand-and-contract plan.",
          });
        }
      } catch (error) {
        contractStatus = "BLOCKED";
        failedChecks.push({
          check: "contract_regression",
          detail: error instanceof Error ? error.message : String(error),
          remediation: "Run brain_contract_check and fix the reported error.",
        });
      }
    }

    for (const command of parsed.buildAndTestCommands) {
      if (command.exitCode !== 0) {
        failedChecks.push({
          check: `build_test:${command.command}`,
          detail: `exit code ${command.exitCode}${
            command.outputSummary !== undefined
              ? ` (${command.outputSummary})`
              : ""
          }`,
          remediation:
            "Fix the failing build/test command and re-submit with a zero exit code.",
        });
      }
      const skipped = command.skippedAssertions ?? 0;
      if (skipped > 0) {
        failedChecks.push({
          check: `skipped_assertions:${command.command}`,
          detail: `${skipped} skipped assertion(s)`,
          remediation:
            "Un-skip or delete the skipped assertions; zero skips are required.",
        });
      }
    }

    const chaosMatrix = deriveChaosMatrix({
      touchedSubsystems: parsed.touchedSubsystems ?? [],
      ...(parsed.targetQps !== undefined
        ? { targetQps: parsed.targetQps }
        : {}),
    });
    if (session.riskTier === 2) {
      const provided = parsed.chaosTests ?? [];
      for (const scenario of chaosMatrix.scenarios) {
        const evidence = provided.find(
          (test) => test.scenarioId === scenario.id,
        );
        if (evidence === undefined) {
          failedChecks.push({
            check: `chaos:${scenario.id}`,
            detail: `Required fault-injection scenario missing: ${scenario.title}`,
            remediation: `Add a test (${scenario.requiredTest}) asserting: ${scenario.assertion}`,
          });
          continue;
        }
        const absolute = assertPathInsideRoot(
          join(this.deps.repoRoot, evidence.testFilePath),
          [this.deps.repoRoot],
        );
        if (!existsSync(absolute)) {
          failedChecks.push({
            check: `chaos:${scenario.id}`,
            detail: `Referenced test file does not exist: ${evidence.testFilePath}`,
            remediation:
              "Point the evidence at a real test file in the workspace.",
          });
        }
        if ((evidence.assertions ?? 0) <= 0) {
          failedChecks.push({
            check: `chaos:${scenario.id}`,
            detail: "Chaos test declares no assertions",
            remediation: "Report the assertion count (must be > 0).",
          });
        }
      }
    }

    const status = failedChecks.length === 0 ? "PASS" : "BLOCKED";
    let updated = recordGateOutcome(session, {
      gate: "VERIFY",
      status,
      summary:
        status === "PASS"
          ? "All verification evidence passed"
          : `Blocked: ${failedChecks
              .map((check) => check.check)
              .slice(0, 6)
              .join(", ")}`,
    });
    let advanced = false;
    if (status === "PASS" && canAdvanceTo(updated, "DONE").allowed) {
      updated = advanceTo(updated, "DONE");
      advanced = true;
    }
    await this.deps.sessionStore.save(updated);

    let receiptPath: string | undefined;
    if (status === "PASS") {
      const sessionsDir = join(
        this.deps.repoRoot,
        ".engineering-brain",
        "sessions",
      );
      await mkdir(sessionsDir, { recursive: true });
      receiptPath = assertPathInsideRoot(
        join(sessionsDir, `${parsed.sessionId}-verify.json`),
        [this.deps.repoRoot],
      );
      await writeFile(
        receiptPath,
        `${JSON.stringify(
          {
            sessionId: parsed.sessionId,
            status: updated.currentStage === "DONE" ? "DONE" : "PASS",
            riskTier: session.riskTier,
            verifiedAt: this.now().toISOString(),
            boundaryStatus,
            contractStatus,
            buildAndTestCommands: parsed.buildAndTestCommands,
            chaosMatrix,
          },
          null,
          2,
        )}\n`,
        "utf8",
      );
    }

    const response: VerifyResponse = {
      status,
      failedChecks,
      chaosMatrix,
      ...(boundaryStatus !== undefined ? { boundaryStatus } : {}),
      contractStatus,
      ...(receiptPath !== undefined ? { receiptPath } : {}),
      ...(status === "BLOCKED"
        ? {
            draftLessonPrompt: `Draft lesson learned: verification caught ${failedChecks.length} defect(s) (${[
              ...new Set(
                failedChecks.map((check) => check.check.split(":")[0]),
              ),
            ].join(
              ", ",
            )}). Propose it with brain_memory action=propose kind=lesson before fixing.`,
          }
        : {}),
      session: {
        sessionId: parsed.sessionId,
        gate: "VERIFY",
        status,
        currentStage: updated.currentStage,
        advanced,
      },
      summary:
        status === "PASS"
          ? `Verification PASS: session ${parsed.sessionId} is ${updated.currentStage}`
          : `Verification BLOCKED with ${failedChecks.length} failed check(s)`,
    };
    return response;
  }
}
