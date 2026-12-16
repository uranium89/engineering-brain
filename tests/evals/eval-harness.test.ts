import { describe, expect, it } from "vitest";
import { runEvalCli } from "../../evals/cli.js";
import { runOfflineEval } from "../../evals/grader.js";
import { renderJsonReport, renderMarkdownReport } from "../../evals/report.js";
import { ALL_SCENARIOS } from "../../evals/scenarios/index.js";

describe("offline eval harness", () => {
  it("defines five trap scenarios with rubrics and both candidate artifacts", () => {
    expect(ALL_SCENARIOS).toHaveLength(5);
    expect(new Set(ALL_SCENARIOS.map((scenario) => scenario.id)).size).toBe(5);
    for (const scenario of ALL_SCENARIOS) {
      expect(scenario.rubric.length, scenario.id).toBeGreaterThanOrEqual(3);
      expect(scenario.baseline.designDoc.length, scenario.id).toBeGreaterThan(
        0,
      );
      expect(scenario.mcpGuided.designDoc.length, scenario.id).toBeGreaterThan(
        0,
      );
      expect(scenario.trap.length, scenario.id).toBeGreaterThan(0);
    }
  });

  it("proves the naive baseline fails every trap while the MCP-guided artifact passes every gate", () => {
    const report = runOfflineEval();
    expect(report.summary.baselinePassRate).toBeLessThan(1);
    expect(report.summary.mcpPassRate).toBe(1);
    for (const scenario of report.scenarios) {
      expect(scenario.baseline.passRate, scenario.scenarioId).toBeLessThan(1);
      expect(scenario.baseline.failed, scenario.scenarioId).toBeGreaterThan(0);
      expect(scenario.mcp.passRate, scenario.scenarioId).toBe(1);
      expect(scenario.mcp.failed, scenario.scenarioId).toBe(0);
    }
  });

  it("is deterministic across runs", () => {
    expect(renderJsonReport(runOfflineEval())).toBe(
      renderJsonReport(runOfflineEval()),
    );
  });

  it("renders a side-by-side Markdown scorecard", () => {
    const markdown = renderMarkdownReport(runOfflineEval());
    expect(markdown).toContain("# Engineering Brain Agent Benchmark");
    expect(markdown).toContain("| Scenario | Trap | Baseline | MCP-guided |");
    expect(markdown).toContain("01-payment-double-spend");
    expect(markdown).toContain("## Rubric dimensions");
    expect(markdown).toContain("## Totals");
  });

  it("CLI requires --offline and returns 0 when the harness expectations hold", async () => {
    const lines: string[] = [];
    const errors: string[] = [];
    expect(
      await runEvalCli([], {
        stdout: (line) => lines.push(line),
        stderr: (line) => errors.push(line),
      }),
    ).toBe(1);
    expect(errors.join("\n")).toContain("--offline");

    lines.length = 0;
    expect(
      await runEvalCli(["--offline"], {
        stdout: (line) => lines.push(line),
        stderr: (line) => errors.push(line),
      }),
    ).toBe(0);
    expect(lines.join("\n")).toContain("Baseline pass rate");
  });
});
