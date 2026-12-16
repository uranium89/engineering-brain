import { parseSql } from "../src/analyzers/contracts/sql-parser.js";
import {
  BUILTIN_HYGIENE_RULES,
  evaluateBoundaries,
} from "../src/domain/architecture/boundary-evaluator.js";
import { checkSqlCompatibility } from "../src/domain/contracts/compat-checker.js";
import {
  calculateFanoutTailLatency,
  calculateWorkloadCapacity,
  type FanoutTailLatencyResult,
  type WorkloadCapacityResult,
} from "../src/domain/distributed/capacity-math.js";
import { deriveChaosMatrix } from "../src/domain/distributed/chaos-matrix.js";
import { evaluateFmea } from "../src/domain/distributed/fmea-rules.js";
import type {
  EvalArtifact,
  RubricCheck,
  RubricCheckResult,
  RubricDimension,
} from "./types.js";

function result(passed: boolean, detail: string): RubricCheckResult {
  return { passed, detail };
}

/** All patterns must be present in the design narrative. */
export function textCheck(
  id: string,
  dimension: RubricDimension,
  description: string,
  patterns: readonly RegExp[],
): RubricCheck {
  return {
    id,
    dimension,
    description,
    evaluate: ({ designDoc }) => {
      const missing = patterns.filter((pattern) => !pattern.test(designDoc));
      return missing.length === 0
        ? result(true, "all required design concepts present")
        : result(false, `design is missing: ${missing.map(String).join(", ")}`);
    },
  };
}

/** Runs the real FMEA engine over the submitted evidence. */
export function fmeaCheck(
  id: string,
  description: string,
  riskContext: Parameters<typeof evaluateFmea>[1],
): RubricCheck {
  return {
    id,
    dimension: "invariants",
    description,
    evaluate: ({ fmea }) => {
      if (fmea === undefined) {
        return result(false, "no FMEA submission attached");
      }
      const verdict = evaluateFmea(fmea, riskContext);
      return verdict.status === "PASS"
        ? result(true, "FMEA PASS")
        : result(
            false,
            `FMEA BLOCKED: ${verdict.failedChecks
              .map((check) => check.check)
              .join(", ")}`,
          );
    },
  };
}

/** Runs the real capacity engine and applies a SLO predicate. */
export function capacityCheck(
  id: string,
  description: string,
  predicate: (result: WorkloadCapacityResult) => boolean,
  expectation: string,
): RubricCheck {
  return {
    id,
    dimension: "capacity",
    description,
    evaluate: ({ capacity }) => {
      if (capacity === undefined) {
        return result(false, "no capacity model attached");
      }
      const computed = calculateWorkloadCapacity(capacity);
      return predicate(computed)
        ? result(true, `capacity within bounds (${expectation})`)
        : result(
            false,
            `capacity violates ${expectation}: pool ${(
              computed.poolUtilization * 100
            ).toFixed(
              1,
            )}%, hot shard ${computed.hotShardMaxQps.toFixed(1)} QPS`,
          );
    },
  };
}

/** Runs the real fan-out tail-latency engine and applies a SLO predicate. */
export function fanoutCheck(
  id: string,
  description: string,
  predicate: (result: FanoutTailLatencyResult) => boolean,
  expectation: string,
): RubricCheck {
  return {
    id,
    dimension: "capacity",
    description,
    evaluate: ({ fanout }) => {
      if (fanout === undefined) {
        return result(false, "no fan-out model attached");
      }
      const computed = calculateFanoutTailLatency(fanout);
      return predicate(computed)
        ? result(true, `fan-out within bounds (${expectation})`)
        : result(
            false,
            `fan-out violates ${expectation}: slow-call probability ${(
              computed.slowCallProbability * 100
            ).toFixed(1)}%`,
          );
    },
  };
}

/** Runs the real boundary evaluator with the built-in hygiene rules. */
export function boundaryCheck(id: string, description: string): RubricCheck {
  return {
    id,
    dimension: "boundary",
    description,
    evaluate: ({ boundaryEdges }) => {
      if (boundaryEdges === undefined) {
        return result(false, "no dependency edges attached");
      }
      const evaluation = evaluateBoundaries(
        BUILTIN_HYGIENE_RULES,
        boundaryEdges,
      );
      return evaluation.passed
        ? result(true, "no boundary violations")
        : result(
            false,
            `boundary violations: ${evaluation.violations
              .map(
                (violation) => `${violation.ruleId} (${violation.sourceFile})`,
              )
              .join(", ")}`,
          );
    },
  };
}

/** SQL migration must be zero-downtime safe (expand-and-contract). */
export function sqlContractCheck(id: string, description: string): RubricCheck {
  return {
    id,
    dimension: "zero_downtime",
    description,
    evaluate: ({ contract }) => {
      if (contract === undefined || contract.kind !== "sql") {
        return result(false, "no SQL contract attached");
      }
      const check = checkSqlCompatibility(
        parseSql(contract.before),
        parseSql(contract.after),
      );
      return check.compatible
        ? result(true, "SQL migration is backward compatible")
        : result(
            false,
            `SQL migration is breaking: ${check.findings
              .map((finding) => finding.id)
              .join(", ")}`,
          );
    },
  };
}

/** The design must name a fault-injection test for every derived scenario. */
export function chaosCoverageCheck(
  id: string,
  description: string,
  inputs: Parameters<typeof deriveChaosMatrix>[0],
): RubricCheck {
  return {
    id,
    dimension: "fault_tests",
    description,
    evaluate: ({ designDoc }) => {
      const matrix = deriveChaosMatrix(inputs);
      const haystack = ` ${designDoc
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()} `;
      const stopwords = new Set(["and", "of", "the", "a", "an"]);
      const missing = matrix.scenarios
        .filter((scenario) => {
          const tokens = scenario.id
            .split("_")
            .filter((token) => !stopwords.has(token));
          return !tokens.every((token) => haystack.includes(` ${token}`));
        })
        .map((scenario) => scenario.id);
      return missing.length === 0
        ? result(
            true,
            `all ${matrix.scenarios.length} required chaos scenario(s) covered`,
          )
        : result(false, `missing chaos coverage: ${missing.join(", ")}`);
    },
  };
}

/** Convenience alias for tests that want to inspect an artifact directly. */
export function evaluateRubric(
  rubric: readonly RubricCheck[],
  artifact: EvalArtifact,
): RubricCheckResult[] {
  return rubric.map((check) => check.evaluate(artifact));
}
