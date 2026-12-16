import {
  evaluateFmea,
  type FmeaCheckFailure,
  type FmeaRiskContext,
  type FmeaSubmission,
} from "../domain/distributed/fmea-rules.js";
import {
  advanceTo,
  canAdvanceTo,
  recordGateOutcome,
} from "../domain/workflow/state-machine.js";
import type { SessionStore } from "./session-store.js";

export interface FmeaGateInput {
  sessionId: string;
  submission: FmeaSubmission;
  riskContext?: FmeaRiskContext;
}

export interface FmeaSessionUpdate {
  sessionId: string;
  gate: "FMEA";
  status: "PASS" | "BLOCKED";
  currentStage: string;
  advanced: boolean;
}

export interface FmeaGateResponse {
  status: "PASS" | "BLOCKED";
  failedChecks: FmeaCheckFailure[];
  remediationPrompts: string[];
  session?: FmeaSessionUpdate;
  summary: string;
}

export interface FmeaServiceDeps {
  sessionStore: SessionStore;
}

/**
 * Hard FMEA gate: requires ARCHITECT to be complete, evaluates the structured
 * submission and only advances the session (FMEA -> SPEC) on PASS.
 */
export class FmeaService {
  private readonly deps: FmeaServiceDeps;

  constructor(deps: FmeaServiceDeps) {
    this.deps = deps;
  }

  async evaluate(input: FmeaGateInput): Promise<FmeaGateResponse> {
    const session = await this.deps.sessionStore.load(input.sessionId);
    if (session === null) {
      throw new Error(`Unknown session "${input.sessionId}"`);
    }

    const architectGate = session.gates.find(
      (gate) => gate.gate === "ARCHITECT",
    );
    if (
      architectGate === undefined ||
      (architectGate.status !== "PASS" && architectGate.status !== "WAIVED")
    ) {
      return {
        status: "BLOCKED",
        failedChecks: [
          {
            check: "architect_stage",
            detail:
              "The ARCHITECT stage is not complete; FMEA cannot run before a design is approved.",
            remediation:
              "Run brain_architect (or grant a scoped ARCHITECT waiver) before brain_fmea_gate.",
          },
        ],
        remediationPrompts: [
          "Run brain_architect (or grant a scoped ARCHITECT waiver) before brain_fmea_gate.",
        ],
        summary: "FMEA blocked: ARCHITECT stage is incomplete.",
      };
    }

    const verdict = evaluateFmea(input.submission, {
      ...input.riskContext,
      isTier2: session.riskTier === 2,
    });

    let updated = recordGateOutcome(session, {
      gate: "FMEA",
      status: verdict.status,
      summary:
        verdict.status === "PASS"
          ? "Distributed invariants satisfied"
          : `Blocked: ${verdict.failedChecks
              .map((check) => check.check)
              .join(", ")}`,
    });
    let advanced = false;
    if (
      verdict.status === "PASS" &&
      updated.currentStage === "FMEA" &&
      canAdvanceTo(updated, "SPEC").allowed
    ) {
      updated = advanceTo(updated, "SPEC");
      advanced = true;
    }
    await this.deps.sessionStore.save(updated);

    return {
      status: verdict.status,
      failedChecks: verdict.failedChecks,
      remediationPrompts: verdict.remediationPrompts,
      session: {
        sessionId: input.sessionId,
        gate: "FMEA",
        status: verdict.status,
        currentStage: updated.currentStage,
        advanced,
      },
      summary:
        verdict.status === "PASS"
          ? `FMEA passed; session advanced to ${updated.currentStage}.`
          : `FMEA BLOCKED with ${verdict.failedChecks.length} failed check(s).`,
    };
  }
}
