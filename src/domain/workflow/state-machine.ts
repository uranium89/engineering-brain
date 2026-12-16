import {
  type GateResult,
  type GateStatus,
  type RiskTier,
  WORKFLOW_STAGES,
  type WorkflowStage,
} from "../types.js";

/** Recorded outcome of a gate evaluation inside a session. */
export interface GateRecord {
  gate: WorkflowStage;
  status: GateStatus;
  summary: string;
  checkedAt: string;
}

/** Scoped, expiring bypass of a single non-VERIFY gate. */
export interface WaiverRecord {
  id: string;
  gate: WorkflowStage;
  reason: string;
  scope: string;
  expiresAfterStage: WorkflowStage;
  grantedBy: string;
  grantedAt: string;
}

/** Free-form audit note attached to a session (e.g. capacity calculations). */
export interface SessionNote {
  kind: string;
  message: string;
  at: string;
}

/** Durable workflow session state. */
export interface WorkflowSession {
  sessionId: string;
  riskTier: RiskTier;
  currentStage: WorkflowStage;
  gates: GateRecord[];
  waivers: WaiverRecord[];
  notes?: SessionNote[];
  createdAt: string;
  updatedAt: string;
}

/** Append an audit note without touching gate state. */
export function appendSessionNote(
  state: WorkflowSession,
  note: SessionNote,
): WorkflowSession {
  return {
    ...state,
    notes: [...(state.notes ?? []), note],
    updatedAt: note.at,
  };
}

/** Result of asking whether a stage transition is legal. */
export interface TransitionCheckResult {
  allowed: boolean;
  missingGates: string[];
  remediation: string;
}

/** The VERIFY gate can never be waived. */
export const UNWAIVABLE_GATES: readonly WorkflowStage[] = [
  "VERIFY",
  "DONE",
] as const;

const TIER_0_STAGES: readonly WorkflowStage[] = [
  "TRIAGE",
  "IMPLEMENT",
  "VERIFY",
  "DONE",
];

const TIER_1_STAGES: readonly WorkflowStage[] = [
  "TRIAGE",
  "TOPOLOGY",
  "IMPLEMENT",
  "BOUNDARY_CONTRACT",
  "VERIFY",
  "DONE",
];

const TIER_2_STAGES: readonly WorkflowStage[] = WORKFLOW_STAGES;

/** Required stages (in order) for a risk tier. */
export function requiredStagesForTier(tier: RiskTier): WorkflowStage[] {
  switch (tier) {
    case 0:
      return [...TIER_0_STAGES];
    case 1:
      return [...TIER_1_STAGES];
    case 2:
      return [...TIER_2_STAGES];
  }
}

/** Index of a stage in the global order (used for ordering checks). */
export function stageIndex(stage: WorkflowStage): number {
  return WORKFLOW_STAGES.indexOf(stage);
}

export interface CreateSessionInput {
  sessionId: string;
  riskTier: RiskTier;
  now?: string;
}

/** Create a fresh session sitting at the TRIAGE stage. */
export function createSessionState(input: CreateSessionInput): WorkflowSession {
  const now = input.now ?? new Date().toISOString();
  return {
    sessionId: input.sessionId,
    riskTier: input.riskTier,
    currentStage: "TRIAGE",
    gates: [],
    waivers: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Record (or replace) a gate outcome. Returns a new immutable session state.
 */
export function recordGateOutcome(
  state: WorkflowSession,
  outcome: GateResult,
  now = new Date().toISOString(),
): WorkflowSession {
  const record: GateRecord = {
    gate: outcome.gate,
    status: outcome.status,
    summary: outcome.summary,
    checkedAt: outcome.checkedAt ?? now,
  };
  const gates = [
    ...state.gates.filter((gate) => gate.gate !== outcome.gate),
    record,
  ];
  return { ...state, gates, updatedAt: now };
}

/**
 * Grant a scoped waiver. Waivers are only valid for a single non-VERIFY
 * gate, must carry a reason/scope, and expire after a named stage.
 */
export function applyWaiver(
  state: WorkflowSession,
  waiver: WaiverRecord,
  now = new Date().toISOString(),
): WorkflowSession {
  if (UNWAIVABLE_GATES.includes(waiver.gate)) {
    throw new Error(`Gate ${waiver.gate} cannot be waived`);
  }
  if (waiver.reason.trim().length < 15) {
    throw new Error("Waiver reason must be at least 15 characters");
  }
  if (waiver.scope.trim() === "") {
    throw new Error("Waiver scope must be non-empty");
  }
  if (stageIndex(waiver.expiresAfterStage) <= stageIndex(waiver.gate)) {
    throw new Error("Waiver expiresAfterStage must come after the waived gate");
  }
  const waivers = [
    ...state.waivers.filter((existing) => existing.gate !== waiver.gate),
    waiver,
  ];
  return { ...state, waivers, updatedAt: now };
}

function gateSatisfied(
  state: WorkflowSession,
  gate: WorkflowStage,
  targetIndex: number,
): boolean {
  const outcome = state.gates.find((record) => record.gate === gate);
  if (outcome?.status === "PASS") {
    return true;
  }
  if (outcome?.status === "WAIVED") {
    return !UNWAIVABLE_GATES.includes(gate);
  }
  const waiver = state.waivers.find((record) => record.gate === gate);
  if (waiver === undefined) {
    return false;
  }
  return targetIndex <= stageIndex(waiver.expiresAfterStage);
}

/**
 * Check whether the session may advance to `targetStage`, enforcing every
 * mandatory stage for the session's risk tier (minus scoped waivers).
 */
export function canAdvanceTo(
  state: WorkflowSession,
  targetStage: WorkflowStage,
): TransitionCheckResult {
  const targetIndex = stageIndex(targetStage);
  const currentIndex = stageIndex(state.currentStage);

  if (targetIndex < currentIndex) {
    return {
      allowed: false,
      missingGates: [],
      remediation: `Cannot move backwards from ${state.currentStage} to ${targetStage}.`,
    };
  }
  if (targetIndex === currentIndex) {
    return {
      allowed: true,
      missingGates: [],
      remediation: `Already at ${targetStage}.`,
    };
  }

  const required = requiredStagesForTier(state.riskTier);
  const missingGates = required
    .filter((stage) => stage !== targetStage)
    .filter((stage) => stageIndex(stage) < targetIndex)
    .filter((stage) => !gateSatisfied(state, stage, targetIndex));

  if (missingGates.length === 0) {
    return {
      allowed: true,
      missingGates: [],
      remediation: `All mandatory gates cleared; proceed to ${targetStage}.`,
    };
  }
  const remediation = [
    `Complete missing gates before ${targetStage}: ${missingGates.join(", ")}.`,
    missingGates.includes("VERIFY")
      ? "VERIFY cannot be waived: attach passing build/test evidence."
      : "Run the matching brain_* tool, or grant a scoped waiver for a specific non-VERIFY gate.",
  ].join(" ");
  return { allowed: false, missingGates, remediation };
}

/** Advance the session when legal, otherwise return it unchanged. */
export function advanceTo(
  state: WorkflowSession,
  targetStage: WorkflowStage,
  now = new Date().toISOString(),
): WorkflowSession {
  const check = canAdvanceTo(state, targetStage);
  if (!check.allowed) {
    throw new Error(check.remediation);
  }
  return { ...state, currentStage: targetStage, updatedAt: now };
}
