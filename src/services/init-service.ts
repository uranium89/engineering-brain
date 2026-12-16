import { existsSync, realpathSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { ProjectConfig } from "../domain/memory-schemas.js";
import {
  AGENT_BOOTSTRAP_BLOCK,
  AGENT_BOOTSTRAP_MARKER_END,
  AGENT_BOOTSTRAP_MARKER_START,
} from "../knowledge/templates/agent-bootstrap.js";
import { MemoryRepository } from "../storage/memory-repo.js";
import {
  type WorkspaceRecord,
  WorkspaceRegistry,
} from "../storage/workspace-registry.js";

export type AgentTarget = "agents-md" | "claude" | "cursor" | "copilot";

export const ALL_AGENT_TARGETS: readonly AgentTarget[] = [
  "agents-md",
  "claude",
  "cursor",
  "copilot",
] as const;

const AGENT_TARGET_PATHS: Record<AgentTarget, string> = {
  "agents-md": "AGENTS.md",
  claude: "CLAUDE.md",
  cursor: ".cursor/rules/engineering-brain.mdc",
  copilot: ".github/copilot-instructions.md",
};

const SKIP_DIRECTORIES = new Set([
  ".git",
  "node_modules",
  "dist",
  "target",
  "vendor",
  ".engineering-brain",
  "coverage",
]);

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".ts": "typescript",
  ".tsx": "typescript",
  ".js": "javascript",
  ".jsx": "javascript",
  ".go": "go",
  ".py": "python",
  ".rs": "rust",
  ".java": "java",
  ".cs": "csharp",
  ".sql": "sql",
};

function isContractFile(filePath: string): boolean {
  const name = basename(filePath).toLowerCase();
  return (
    /\.(proto|sql)$/.test(name) ||
    /^(openapi|asyncapi).*\.(ya?ml|json)$/.test(name) ||
    /^dockerfile/.test(name) ||
    name.endsWith(".tf")
  );
}

export interface DetectedProjectSignals {
  languages: string[];
  contractFiles: string[];
}

export interface InitOptions {
  repoRoot: string;
  systemName?: string;
  agentTargets: AgentTarget[];
}

export interface InitTargetResult {
  target: AgentTarget;
  path: string;
  action: "created" | "updated" | "unchanged";
}

export interface InitResult {
  repoRoot: string;
  systemName: string;
  brainDir: string;
  workspace: WorkspaceRecord;
  targets: InitTargetResult[];
  detected: DetectedProjectSignals;
  mcpClientSnippet: {
    mcpServers: {
      "engineering-brain": { command: "npx"; args: string[] };
    };
  };
}

export interface InitServiceDeps {
  workspaceRegistry?: WorkspaceRegistry;
  memoryRepository?: MemoryRepository;
  registryPath?: string;
  globalRoot?: string;
}

/** Ready-to-paste MCP client configuration. */
export function buildMcpClientSnippet(): InitResult["mcpClientSnippet"] {
  return {
    mcpServers: {
      "engineering-brain": {
        command: "npx",
        args: ["-y", "@engineering-brain/mcp", "serve"],
      },
    },
  };
}

/**
 * Idempotently insert/update the delimited Engineering Brain block in an
 * instruction file while preserving every byte of user-authored content.
 */
export async function upsertMarkerBlock(
  filePath: string,
  block: string,
): Promise<"created" | "updated" | "unchanged"> {
  await mkdir(dirname(filePath), { recursive: true });
  if (!existsSync(filePath)) {
    await writeFile(filePath, `${block}\n`, "utf8");
    return "created";
  }
  const existing = await readFile(filePath, "utf8");
  const markerPattern = new RegExp(
    `${AGENT_BOOTSTRAP_MARKER_START.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    )}[\\s\\S]*?${AGENT_BOOTSTRAP_MARKER_END.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    )}`,
  );
  if (markerPattern.test(existing)) {
    const next = existing.replace(markerPattern, block);
    if (next === existing) {
      return "unchanged";
    }
    await writeFile(filePath, next, "utf8");
    return "updated";
  }
  const separator = existing.endsWith("\n") ? "\n" : "\n\n";
  await writeFile(filePath, `${existing}${separator}${block}\n`, "utf8");
  return "updated";
}

async function collectFiles(root: string, limit = 5_000): Promise<string[]> {
  const collected: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    if (collected.length >= limit) {
      return;
    }
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (collected.length >= limit) {
        return;
      }
      if (entry.isSymbolicLink()) {
        continue;
      }
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name)) {
          await visit(absolute);
        }
        continue;
      }
      if (entry.isFile()) {
        collected.push(absolute);
      }
    }
  };
  await visit(root);
  return collected;
}

/** Passive language/contract detection by file extension (never executes code). */
export async function detectProjectSignals(
  repoRoot: string,
): Promise<DetectedProjectSignals> {
  const files = await collectFiles(repoRoot);
  const languages = new Set<string>();
  const contractFiles: string[] = [];
  for (const file of files) {
    const language = LANGUAGE_BY_EXTENSION[extname(file).toLowerCase()];
    if (language !== undefined) {
      languages.add(language);
    }
    if (isContractFile(file)) {
      contractFiles.push(file);
    }
  }
  return {
    languages: [...languages].sort(),
    contractFiles: contractFiles.sort(),
  };
}

/** Bootstraps `.engineering-brain/` and agent instruction snippets. */
export class InitService {
  private readonly deps: InitServiceDeps;

  constructor(deps: InitServiceDeps = {}) {
    this.deps = deps;
  }

  async initializeRepo(options: InitOptions): Promise<InitResult> {
    const repoRoot = realpathSync(resolve(options.repoRoot));
    const systemName = options.systemName ?? basename(repoRoot);
    const config: ProjectConfig = {
      version: 1,
      systemName,
      repos: [{ name: systemName, path: repoRoot }],
      riskOverrides: {},
      boundaryRules: [],
    };

    const memoryRepository =
      this.deps.memoryRepository ??
      new MemoryRepository({
        repoRoot,
        ...(this.deps.globalRoot !== undefined
          ? { globalRoot: this.deps.globalRoot }
          : {}),
      });
    await memoryRepository.initRepoBrain(repoRoot, config);

    const registry =
      this.deps.workspaceRegistry ??
      new WorkspaceRegistry(this.deps.registryPath);
    const workspace = await registry.registerWorkspace(systemName, [repoRoot]);

    const targets: InitTargetResult[] = [];
    for (const target of [...new Set(options.agentTargets)]) {
      const path = join(repoRoot, AGENT_TARGET_PATHS[target]);
      const action = await upsertMarkerBlock(path, AGENT_BOOTSTRAP_BLOCK);
      targets.push({ target, path, action });
    }

    return {
      repoRoot,
      systemName,
      brainDir: join(repoRoot, ".engineering-brain"),
      workspace,
      targets,
      detected: await detectProjectSignals(repoRoot),
      mcpClientSnippet: buildMcpClientSnippet(),
    };
  }
}
