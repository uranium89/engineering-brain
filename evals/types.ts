import type { BoundaryEdge } from "../src/domain/architecture/boundary-evaluator.js";
import type {
  FanoutTailLatencyInput,
  WorkloadCapacityInput,
} from "../src/domain/distributed/capacity-math.js";
import type { SubsystemKind } from "../src/domain/distributed/chaos-matrix.js";
import type {
  FmeaRiskContext,
  FmeaSubmission,
} from "../src/domain/distributed/fmea-rules.js";

/** Candidate solution artifact produced by a model (or scripted fixture). */
export interface EvalArtifact {
  designDoc: string;
  fmea?: FmeaSubmission;
  fmeaRiskContext?: FmeaRiskContext;
  capacity?: WorkloadCapacityInput;
  fanout?: FanoutTailLatencyInput;
  boundaryEdges?: BoundaryEdge[];
  chaosSubsystems?: SubsystemKind[];
  contract?: {
    kind: "sql" | "protobuf";
    before: string;
    after: string;
  };
}

export type RubricDimension =
  "invariants" | "zero_downtime" | "boundary" | "capacity" | "fault_tests";

export interface RubricCheckResult {
  passed: boolean;
  detail: string;
}

export interface RubricCheck {
  id: string;
  dimension: RubricDimension;
  description: string;
  evaluate(artifact: EvalArtifact): RubricCheckResult;
}

/** One distributed-systems trap with baseline and MCP-guided artifacts. */
export interface EvalScenario {
  id: string;
  name: string;
  trap: string;
  prompt: string;
  baseline: EvalArtifact;
  mcpGuided: EvalArtifact;
  rubric: RubricCheck[];
}

export interface CheckScore {
  id: string;
  dimension: RubricDimension;
  passed: boolean;
  detail: string;
}

export interface DimensionTally {
  passed: number;
  total: number;
}

export interface ScenarioScore {
  scenarioId: string;
  mode: "baseline" | "mcp";
  passed: number;
  failed: number;
  total: number;
  passRate: number;
  dimensions: Partial<Record<RubricDimension, DimensionTally>>;
  checks: CheckScore[];
}

export interface ScenarioComparison {
  scenarioId: string;
  name: string;
  trap: string;
  baseline: ScenarioScore;
  mcp: ScenarioScore;
}

export interface EvalReport {
  mode: "offline";
  scenarios: ScenarioComparison[];
  summary: {
    baselinePassRate: number;
    mcpPassRate: number;
    baseline: Partial<Record<RubricDimension, DimensionTally>>;
    mcp: Partial<Record<RubricDimension, DimensionTally>>;
  };
}
