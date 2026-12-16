import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runOfflineEval } from "./grader.js";
import { renderJsonReport, renderMarkdownReport } from "./report.js";

export interface EvalCliDeps {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
}

/**
 * `engineering-brain eval --offline`: deterministic, developer-only harness.
 * Live-model runs are intentionally out of scope for CI.
 */
export async function runEvalCli(
  argv: readonly string[],
  deps: EvalCliDeps = {},
): Promise<number> {
  const out =
    deps.stdout ?? ((text: string) => process.stdout.write(`${text}\n`));
  const err =
    deps.stderr ?? ((text: string) => process.stderr.write(`${text}\n`));
  if (!argv.includes("--offline")) {
    err(
      "engineering-brain eval requires --offline (deterministic harness; live model runs are developer-only)",
    );
    return 1;
  }
  const outIndex = argv.indexOf("--out");
  const outDir = outIndex === -1 ? undefined : argv[outIndex + 1];
  if (outIndex !== -1 && outDir === undefined) {
    err("--out requires a directory");
    return 1;
  }

  const report = runOfflineEval();
  const markdown = renderMarkdownReport(report);
  const json = renderJsonReport(report);

  if (outDir !== undefined) {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "scorecard.json"), `${json}\n`, "utf8");
    await writeFile(join(outDir, "scorecard.md"), markdown, "utf8");
    out(
      `Wrote ${join(outDir, "scorecard.json")} and ${join(outDir, "scorecard.md")}`,
    );
  }
  out(argv.includes("--json") ? json : markdown);

  const expectationsHold =
    report.summary.baselinePassRate < 1 && report.summary.mcpPassRate === 1;
  if (!expectationsHold) {
    err(
      "Eval expectations failed: the baseline must fail at least one trap and MCP-guided must pass every check",
    );
    return 1;
  }
  return 0;
}
