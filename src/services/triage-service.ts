import { randomUUID } from "node:crypto";
import type { MemoryDocument } from "../domain/memory-schemas.js";
import type { RiskTier, WorkflowStage } from "../domain/types.js";
import {
  classifyTaskRisk,
  type TriageInput,
} from "../domain/workflow/risk-classifier.js";
import {
  advanceTo,
  createSessionState,
  recordGateOutcome,
} from "../domain/workflow/state-machine.js";
import type { MemoryRepository } from "../storage/memory-repo.js";
import type { SessionStore } from "./session-store.js";

export interface TriageRequest extends TriageInput {
  sessionId?: string;
}

export interface TriageResponse {
  sessionId: string;
  riskTier: RiskTier;
  requiredGates: WorkflowStage[];
  activeInvariantsSummary: string[];
  nextToolToCall: string;
}

function nextToolForTier(tier: RiskTier): string {
  switch (tier) {
    case 0:
      return "brain_verify_gate";
    case 1:
      return "brain_topology";
    case 2:
      return "brain_topology";
  }
}

function summarizeMatchingInvariants(
  documents: readonly MemoryDocument[],
  haystack: string,
): string[] {
  return documents
    .filter((document) => {
      const terms = [document.id, document.title, ...document.tags].map(
        (term) => term.toLowerCase(),
      );
      return terms.some((term) => term.length >= 3 && haystack.includes(term));
    })
    .slice(0, 5)
    .map((document) => `[${document.id}] ${document.title}`);
}

/** Starts a triage session: classifies risk, persists the session, surfaces invariants. */
export class TriageService {
  private readonly sessionStore: SessionStore;
  private readonly memoryRepository: MemoryRepository;
  private readonly now: () => Date;

  constructor(
    sessionStore: SessionStore,
    memoryRepository: MemoryRepository,
    now: () => Date = () => new Date(),
  ) {
    this.sessionStore = sessionStore;
    this.memoryRepository = memoryRepository;
    this.now = now;
  }

  async runTriage(request: TriageRequest): Promise<TriageResponse> {
    const classification = classifyTaskRisk(request);
    const sessionId = request.sessionId ?? `ses-${randomUUID()}`;
    const isoNow = this.now().toISOString();

    let session = createSessionState({
      sessionId,
      riskTier: classification.tier,
      now: isoNow,
    });
    session = recordGateOutcome(
      session,
      {
        gate: "TRIAGE",
        status: "PASS",
        summary:
          classification.reasons.join("; ") ||
          `Tier ${classification.tier} classification`,
      },
      isoNow,
    );
    const firstNextStage: WorkflowStage =
      classification.tier === 0 ? "IMPLEMENT" : "TOPOLOGY";
    session = advanceTo(session, firstNextStage, isoNow);
    await this.sessionStore.save(session);

    const activeInvariants = await this.memoryRepository.listEntries({
      kind: "invariant",
      status: "active",
    });
    const haystack = [request.summary, ...request.touchedPaths]
      .join(" ")
      .toLowerCase();

    return {
      sessionId,
      riskTier: classification.tier,
      requiredGates: classification.requiredGates,
      activeInvariantsSummary: summarizeMatchingInvariants(
        activeInvariants,
        haystack,
      ),
      nextToolToCall: nextToolForTier(classification.tier),
    };
  }
}
