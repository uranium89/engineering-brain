#!/usr/bin/env node
import { join } from "node:path";
import {
  createBrainRuntime,
  registerGracefulShutdown,
  startStdioServer,
} from "../mcp/server.js";
import { resolveBrainHomeDir } from "../storage/brain-home.js";
import { defaultCacheDbPath } from "../storage/sqlite-store.js";
import {
  computeWorkspaceHash,
  WorkspaceRegistry,
} from "../storage/workspace-registry.js";
import { runEvalCommand } from "./eval-command.js";
import { runInitCommand } from "./init-command.js";
import { runLinkRepoCommand } from "./link-repo-command.js";

export const CLI_NAME = "engineering-brain";
export const CLI_VERSION = "0.1.0";

const USAGE = `${CLI_NAME} <command> [options]

Commands:
  serve             Start the MCP stdio server (default)
  init [options]    Initialize .engineering-brain/ and agent instruction snippets
    --repo <path>   Repository to initialize (default: current directory)
    --system <name> System/workspace name (default: repository folder name)
    --agents <list> all|agents-md|claude|cursor|copilot (default: all)
  link-repo <system-name> <repo-path...>
                    Bind repositories into one shared System Workspace index
  eval --offline    Run the deterministic agent benchmark harness
  --help            Show this help
  --version         Show the version
`;

async function runServeCommand(): Promise<number> {
  const repoRoot = process.cwd();
  const brainHomeDir = resolveBrainHomeDir();
  const registry = new WorkspaceRegistry(join(brainHomeDir, "workspaces.json"));
  const workspace = await registry.resolveWorkspaceForPath(repoRoot);
  const workspaceHash =
    workspace?.workspaceHash ?? computeWorkspaceHash([repoRoot]);
  const runtime = createBrainRuntime({
    repoRoot,
    cacheDbPath: defaultCacheDbPath(workspaceHash, brainHomeDir),
    globalRoot: brainHomeDir,
  });
  const server = await startStdioServer(runtime.context);
  registerGracefulShutdown({
    server,
    closeStore: () => runtime.close(),
  });
  return 0;
}

export async function main(argv: readonly string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    process.stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }
  const [command = "serve", ...rest] = argv;
  switch (command) {
    case "serve":
      return runServeCommand();
    case "init":
      return runInitCommand(rest);
    case "link-repo":
      return runLinkRepoCommand(rest);
    case "eval":
      return runEvalCommand(rest);
    default:
      process.stderr.write(`Unknown command "${command}"\n\n${USAGE}`);
      return 1;
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(
    `${CLI_NAME} failed: ${
      error instanceof Error ? error.message : String(error)
    }\n`,
  );
  process.exitCode = 1;
}
