import type { RiskTier, WorkflowStage } from "../types.js";
import { requiredStagesForTier } from "./state-machine.js";

/** Structured signal set submitted to the risk classifier. */
export interface TriageInput {
  summary: string;
  touchedPaths: readonly string[];
  affectsContracts?: boolean;
  affectsDatabaseSchema?: boolean;
  affectsConcurrencyOrState?: boolean;
  crossesServiceBoundary?: boolean;
  affectsInfra?: boolean;
}

/** Deterministic classification returned to the caller. */
export interface RiskClassification {
  tier: RiskTier;
  reasons: string[];
  requiredGates: WorkflowStage[];
  nextStepInstruction: string;
}

/** Distributed-systems keywords that force a fail-safe Tier 2 escalation. */
export const DISTRIBUTED_RISK_KEYWORDS: readonly string[] = [
  "kafka",
  "outbox",
  "saga",
  "migration",
  "proto",
  "lock",
  "shard",
  "retry",
  "idempoten",
  "payment",
  "ledger",
];

const DISTRIBUTED_KEYWORD_PATTERN = new RegExp(
  `\\b(${DISTRIBUTED_RISK_KEYWORDS.join("|")})\\w*`,
  "i",
);

/** Paths whose changes are trivially safe (docs, comments, tests, typo fixes). */
const TRIVIAL_PATH_PATTERNS: readonly RegExp[] = [
  /(^|\/)docs?\//i,
  /(^|\/)README(\.[^/]*)?$/i,
  /(^|\/)(LICENSE|CHANGELOG|CONTRIBUTING)(\.[^/]*)?$/i,
  /\.(md|mdx|txt|rst)$/i,
  /(^|\/)tests?\//i,
  /\.(test|spec)\.[cm]?[jt]sx?$/i,
  /(^|\/)\.gitignore$/i,
];

function isTrivialPath(path: string): boolean {
  return TRIVIAL_PATH_PATTERNS.some((pattern) => pattern.test(path));
}

function findDistributedKeyword(text: string): string | undefined {
  return DISTRIBUTED_KEYWORD_PATTERN.exec(text)?.[1]?.toLowerCase();
}

function countTouchedFiles(paths: readonly string[]): number {
  return new Set(paths.map((path) => path.trim()).filter(Boolean)).size;
}

/**
 * Classify an incoming task into Risk Tier 0 (trivial), 1 (service-local) or
 * 2 (cross-service/distributed). Ambiguous or unknown signals escalate to a
 * higher tier (fail-safe).
 */
export function classifyTaskRisk(input: TriageInput): RiskClassification {
  const reasons: string[] = [];
  const touchedPaths = input.touchedPaths.filter((path) => path.trim() !== "");
  const fileCount = countTouchedFiles(touchedPaths);
  const allTrivial =
    touchedPaths.length > 0 && touchedPaths.every(isTrivialPath);

  const flagReasons: string[] = [];
  if (input.affectsContracts === true) {
    flagReasons.push("task affects shared contracts (proto/OpenAPI/events)");
  }
  if (input.affectsDatabaseSchema === true) {
    flagReasons.push("task affects the database schema or migrations");
  }
  if (input.affectsConcurrencyOrState === true) {
    flagReasons.push("task affects concurrency, distributed state or locking");
  }
  if (input.crossesServiceBoundary === true) {
    flagReasons.push("task crosses a service boundary");
  }
  if (input.affectsInfra === true) {
    flagReasons.push("task affects infrastructure or deployment topology");
  }

  const keywordHaystack = [input.summary, ...touchedPaths].join(" ");
  const keyword = findDistributedKeyword(keywordHaystack);
  if (keyword !== undefined) {
    reasons.push(
      `summary/paths mention distributed concern "${keyword}" (fail-safe escalation)`,
    );
  }

  let tier: RiskTier;
  if (flagReasons.length > 0 || keyword !== undefined) {
    tier = 2;
    reasons.unshift(...flagReasons);
  } else if (allTrivial && fileCount <= 2 && input.summary.trim().length > 0) {
    tier = 0;
    reasons.push(
      `only ${fileCount} trivial file(s) touched (docs/comments/tests) and no distributed flags set`,
    );
  } else {
    tier = 1;
    reasons.push(
      "service-local change without contract, schema, concurrency, cross-service or infra signals",
    );
    if (touchedPaths.length === 0) {
      reasons.push(
        "no touched paths supplied: defaulting upward to Tier 1 (fail-safe)",
      );
    }
  }

  return {
    tier,
    reasons,
    requiredGates: requiredStagesForTier(tier),
    nextStepInstruction: nextStepForTier(tier),
  };
}

function nextStepForTier(tier: RiskTier): string {
  switch (tier) {
    case 0:
      return "Tier 0: proceed to IMPLEMENT, then run brain_verify_gate and advance to DONE.";
    case 1:
      return "Tier 1: call brain_topology for blast radius, IMPLEMENT, then brain_boundary_check before brain_verify_gate.";
    case 2:
      return "Tier 2: call brain_topology, brain_architect, brain_fmea_gate, brain_capacity and brain_contract_check, then brain_spec before IMPLEMENT and brain_verify_gate.";
  }
}
