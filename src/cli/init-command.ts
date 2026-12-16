import { resolve } from "node:path";
import {
  type AgentTarget,
  ALL_AGENT_TARGETS,
  InitService,
} from "../services/init-service.js";

export const INIT_USAGE = `engineering-brain init [options]

Options:
  --repo <path>    Repository to initialize (default: current directory)
  --system <name>  System/workspace name (default: repository folder name)
  --agents <list>  Comma list of all|agents-md|claude|cursor|copilot (default: all)
  --help           Show this help`;

export interface ParsedInitArgs {
  repoRoot: string;
  systemName?: string;
  agentTargets: AgentTarget[];
  help: boolean;
}

/** Map a `--agents` value to concrete instruction-file targets. */
export function parseAgentTargets(value: string): AgentTarget[] {
  if (value === "all") {
    return [...ALL_AGENT_TARGETS];
  }
  const targets: AgentTarget[] = [];
  for (const raw of value.split(",")) {
    const candidate = raw.trim();
    if (candidate === "") {
      continue;
    }
    if (!ALL_AGENT_TARGETS.includes(candidate as AgentTarget)) {
      throw new Error(
        `Unknown agent target "${candidate}". Expected all|agents-md|claude|cursor|copilot`,
      );
    }
    if (!targets.includes(candidate as AgentTarget)) {
      targets.push(candidate as AgentTarget);
    }
  }
  if (targets.length === 0) {
    throw new Error("--agents requires at least one target");
  }
  return targets;
}

export function parseInitArgs(
  argv: readonly string[],
  cwd: string = process.cwd(),
): ParsedInitArgs {
  let repoRoot = cwd;
  let systemName: string | undefined;
  let agentTargets: AgentTarget[] = [...ALL_AGENT_TARGETS];
  let help = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case "--repo": {
        const value = argv[index + 1];
        if (value === undefined) {
          throw new Error("--repo requires a value");
        }
        repoRoot = resolve(cwd, value);
        index += 1;
        break;
      }
      case "--system": {
        const value = argv[index + 1];
        if (value === undefined || value.trim() === "") {
          throw new Error("--system requires a non-empty value");
        }
        systemName = value;
        index += 1;
        break;
      }
      case "--agents": {
        const value = argv[index + 1];
        if (value === undefined) {
          throw new Error("--agents requires a value");
        }
        agentTargets = parseAgentTargets(value);
        index += 1;
        break;
      }
      case "--help":
      case "-h":
        help = true;
        break;
      default:
        throw new Error(`Unknown init option: ${arg}`);
    }
  }
  return {
    repoRoot,
    agentTargets,
    help,
    ...(systemName !== undefined ? { systemName } : {}),
  };
}

export interface InitCommandDeps {
  cwd?: string;
  registryPath?: string;
  globalRoot?: string;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  service?: InitService;
}

/** Execute `engineering-brain init`; returns a process exit code. */
export async function runInitCommand(
  argv: readonly string[],
  deps: InitCommandDeps = {},
): Promise<number> {
  const out =
    deps.stdout ?? ((text: string) => process.stdout.write(`${text}\n`));
  const err =
    deps.stderr ?? ((text: string) => process.stderr.write(`${text}\n`));
  try {
    const parsed = parseInitArgs(argv, deps.cwd ?? process.cwd());
    if (parsed.help) {
      out(INIT_USAGE);
      return 0;
    }
    const service =
      deps.service ??
      new InitService({
        ...(deps.registryPath !== undefined
          ? { registryPath: deps.registryPath }
          : {}),
        ...(deps.globalRoot !== undefined
          ? { globalRoot: deps.globalRoot }
          : {}),
      });
    const result = await service.initializeRepo({
      repoRoot: parsed.repoRoot,
      agentTargets: parsed.agentTargets,
      ...(parsed.systemName !== undefined
        ? { systemName: parsed.systemName }
        : {}),
    });
    out(`Engineering Brain initialized for ${result.systemName}`);
    out(`Repository: ${result.repoRoot}`);
    out(`Brain directory: ${result.brainDir}`);
    out(`Workspace hash: ${result.workspace.workspaceHash}`);
    for (const target of result.targets) {
      out(`- ${target.target}: ${target.action} (${target.path})`);
    }
    out(
      `Detected languages: ${result.detected.languages.join(", ") || "none"}`,
    );
    out(`Contract files detected: ${result.detected.contractFiles.length}`);
    out("MCP client configuration:");
    out(JSON.stringify(result.mcpClientSnippet, null, 2));
    return 0;
  } catch (error) {
    err(
      `engineering-brain init failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return 1;
  }
}
