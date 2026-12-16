import { randomUUID } from "node:crypto";
import type { WorkflowStage } from "../domain/types.js";
import {
  applyWaiver,
  type WaiverRecord,
  type WorkflowSession,
} from "../domain/workflow/state-machine.js";
import type { SessionStore } from "./session-store.js";

export interface GrantWaiverInput {
  sessionId: string;
  gate: WorkflowStage;
  reason: string;
  scope: string;
  expiresAfterStage: WorkflowStage;
  grantedBy: string;
  /** When true, VERIFY can never be waived. */
  buildTestFailures?: boolean;
}

export interface GrantWaiverResult {
  session: WorkflowSession;
  waiver: WaiverRecord;
}

/** Grants scoped, expiring waivers on non-VERIFY gates. */
export class WaiverService {
  private readonly sessionStore: SessionStore;
  private readonly now: () => Date;

  constructor(sessionStore: SessionStore, now: () => Date = () => new Date()) {
    this.sessionStore = sessionStore;
    this.now = now;
  }

  async grantWaiver(input: GrantWaiverInput): Promise<GrantWaiverResult> {
    if (input.gate === "VERIFY" && input.buildTestFailures === true) {
      throw new Error(
        "Cannot waive VERIFY while build/test failures exist: fix the failures first",
      );
    }
    if (input.reason.trim().length < 15) {
      throw new Error("Waiver reason must be at least 15 characters");
    }
    const session = await this.sessionStore.load(input.sessionId);
    if (session === null) {
      throw new Error(`Unknown session "${input.sessionId}"`);
    }
    const grantedAt = this.now().toISOString();
    const waiver: WaiverRecord = {
      id: `waiver-${randomUUID()}`,
      gate: input.gate,
      reason: input.reason,
      scope: input.scope,
      expiresAfterStage: input.expiresAfterStage,
      grantedBy: input.grantedBy,
      grantedAt,
    };
    const updated = applyWaiver(session, waiver, grantedAt);
    await this.sessionStore.save(updated);
    return { session: updated, waiver };
  }
}
