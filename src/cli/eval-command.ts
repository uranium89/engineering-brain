import { runEvalCli } from "../../evals/cli.js";

/** CLI adapter for the developer-only eval harness (never imported by the server). */
export function runEvalCommand(argv: readonly string[]): Promise<number> {
  return runEvalCli(argv);
}
