/**
 * Foundational shared types for Engineering Brain.
 *
 * This module is part of Layer 0 (pure domain): it must stay free of Node
 * built-ins, SQLite, MCP SDK and any sibling layer imports.
 */

/** Risk tier assigned to a task by the triage classifier. */
export type RiskTier = 0 | 1 | 2;

/** Ordered stages of a workflow session. */
export type WorkflowStage =
  | "TRIAGE"
  | "TOPOLOGY"
  | "ARCHITECT"
  | "FMEA"
  | "SPEC"
  | "IMPLEMENT"
  | "BOUNDARY_CONTRACT"
  | "VERIFY"
  | "DONE";

/** Knowledge tier a memory document belongs to. */
export type MemoryTier = "builtin" | "global" | "repo";

/** Promotion status of a memory document. */
export type MemoryStatus = "draft" | "active";

/** Outcome of a single hard gate evaluation. */
export type GateStatus = "PASS" | "FAIL" | "BLOCKED" | "WAIVED" | "PENDING";

export interface GateResult {
  gate: WorkflowStage;
  status: GateStatus;
  summary: string;
  details?: Record<string, unknown>;
  checkedAt?: string;
}

/** Ordered list of every workflow stage. */
export const WORKFLOW_STAGES: readonly WorkflowStage[] = [
  "TRIAGE",
  "TOPOLOGY",
  "ARCHITECT",
  "FMEA",
  "SPEC",
  "IMPLEMENT",
  "BOUNDARY_CONTRACT",
  "VERIFY",
  "DONE",
] as const;
