import type { DimensionTally, EvalReport, RubricDimension } from "./types.js";

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function tallyText(tally: DimensionTally | undefined): string {
  return tally === undefined ? "-" : `${tally.passed}/${tally.total}`;
}

/** Side-by-side Markdown scorecard (Baseline vs Engineering Brain MCP). */
export function renderMarkdownReport(report: EvalReport): string {
  const lines: string[] = [
    "# Engineering Brain Agent Benchmark (offline)",
    "",
    "Baseline (no MCP) vs Engineering Brain MCP across five distributed-systems traps.",
    "",
    "## Scenario scorecard",
    "",
    "| Scenario | Trap | Baseline | MCP-guided |",
    "| --- | --- | --- | --- |",
  ];
  for (const scenario of report.scenarios) {
    lines.push(
      `| ${scenario.scenarioId} | ${scenario.trap} | ${percent(
        scenario.baseline.passRate,
      )} | ${percent(scenario.mcp.passRate)} |`,
    );
  }
  lines.push(
    "",
    "## Rubric dimensions",
    "",
    "| Dimension | Baseline | MCP-guided |",
    "| --- | --- | --- |",
  );
  const dimensions = [
    ...new Set([
      ...Object.keys(report.summary.baseline),
      ...Object.keys(report.summary.mcp),
    ]),
  ].sort();
  for (const dimension of dimensions) {
    const key = dimension as RubricDimension;
    lines.push(
      `| ${dimension} | ${tallyText(
        report.summary.baseline[key],
      )} | ${tallyText(report.summary.mcp[key])} |`,
    );
  }
  lines.push("", "## Failed checks (baseline)", "");
  for (const scenario of report.scenarios) {
    for (const check of scenario.baseline.checks.filter(
      (candidate) => !candidate.passed,
    )) {
      lines.push(
        `- **${scenario.scenarioId}** / \`${check.id}\` (${check.dimension}): ${check.detail}`,
      );
    }
  }
  lines.push(
    "",
    "## Totals",
    "",
    `- Baseline pass rate: ${percent(report.summary.baselinePassRate)}`,
    `- MCP-guided pass rate: ${percent(report.summary.mcpPassRate)}`,
  );
  return `${lines.join("\n")}\n`;
}

/** Machine-readable JSON scorecard. */
export function renderJsonReport(report: EvalReport): string {
  return JSON.stringify(report, null, 2);
}
