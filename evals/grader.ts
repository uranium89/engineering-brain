import { ALL_SCENARIOS } from "./scenarios/index.js";
import type {
  DimensionTally,
  EvalArtifact,
  EvalReport,
  EvalScenario,
  RubricDimension,
  ScenarioScore,
} from "./types.js";

/** Score one artifact against a scenario's deterministic rubric. */
export function gradeArtifact(
  scenario: EvalScenario,
  artifact: EvalArtifact,
  mode: "baseline" | "mcp",
): ScenarioScore {
  const checks = scenario.rubric.map((check) => {
    let outcome: { passed: boolean; detail: string };
    try {
      outcome = check.evaluate(artifact);
    } catch (error) {
      outcome = {
        passed: false,
        detail: `check crashed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
    return {
      id: check.id,
      dimension: check.dimension,
      ...outcome,
    };
  });
  const dimensions: Partial<Record<RubricDimension, DimensionTally>> = {};
  for (const check of checks) {
    const tally = dimensions[check.dimension] ?? { passed: 0, total: 0 };
    tally.total += 1;
    if (check.passed) {
      tally.passed += 1;
    }
    dimensions[check.dimension] = tally;
  }
  const passed = checks.filter((check) => check.passed).length;
  return {
    scenarioId: scenario.id,
    mode,
    passed,
    failed: checks.length - passed,
    total: checks.length,
    passRate: checks.length === 0 ? 0 : passed / checks.length,
    dimensions,
    checks,
  };
}

function aggregateDimensions(
  scores: readonly ScenarioScore[],
): Partial<Record<RubricDimension, DimensionTally>> {
  const aggregate: Partial<Record<RubricDimension, DimensionTally>> = {};
  for (const score of scores) {
    for (const [dimension, tally] of Object.entries(score.dimensions)) {
      if (tally === undefined) {
        continue;
      }
      const key = dimension as RubricDimension;
      const current = aggregate[key] ?? { passed: 0, total: 0 };
      current.passed += tally.passed;
      current.total += tally.total;
      aggregate[key] = current;
    }
  }
  return aggregate;
}

function overallPassRate(scores: readonly ScenarioScore[]): number {
  const total = scores.reduce((sum, score) => sum + score.total, 0);
  const passed = scores.reduce((sum, score) => sum + score.passed, 0);
  return total === 0 ? 0 : passed / total;
}

/**
 * Deterministic offline benchmark: no clocks, no randomness, no network.
 * Identical inputs always produce byte-identical reports.
 */
export function runOfflineEval(
  scenarios: readonly EvalScenario[] = ALL_SCENARIOS,
): EvalReport {
  const comparisons = scenarios.map((scenario) => ({
    scenarioId: scenario.id,
    name: scenario.name,
    trap: scenario.trap,
    baseline: gradeArtifact(scenario, scenario.baseline, "baseline"),
    mcp: gradeArtifact(scenario, scenario.mcpGuided, "mcp"),
  }));
  const baselines = comparisons.map((comparison) => comparison.baseline);
  const mcpScores = comparisons.map((comparison) => comparison.mcp);
  return {
    mode: "offline",
    scenarios: comparisons,
    summary: {
      baselinePassRate: overallPassRate(baselines),
      mcpPassRate: overallPassRate(mcpScores),
      baseline: aggregateDimensions(baselines),
      mcp: aggregateDimensions(mcpScores),
    },
  };
}
