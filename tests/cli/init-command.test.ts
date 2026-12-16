import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  parseAgentTargets,
  parseInitArgs,
  runInitCommand,
} from "../../src/cli/init-command.js";

let repoRoot: string;
let registryPath: string;
let output: string[];
let errors: string[];

beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "eb-cli-"));
  registryPath = join(repoRoot, "..", `registry-${Date.now()}.json`);
  output = [];
  errors = [];
});

afterEach(() => {
  rmSync(repoRoot, { recursive: true, force: true });
  rmSync(registryPath, { force: true });
});

function run(argv: string[]): Promise<number> {
  return runInitCommand(argv, {
    cwd: repoRoot,
    registryPath,
    globalRoot: join(repoRoot, ".global"),
    stdout: (text) => output.push(text),
    stderr: (text) => errors.push(text),
  });
}

function markerCounts(file: string): { start: number; end: number } {
  const content = readFileSync(file, "utf8");
  return {
    start: content.split("<!-- engineering-brain:start -->").length - 1,
    end: content.split("<!-- engineering-brain:end -->").length - 1,
  };
}

describe("engineering-brain init", () => {
  it("creates the brain layout, registers the workspace and prints MCP config", async () => {
    const code = await run(["--system", "payments", "--agents", "all"]);
    expect(code).toBe(0);
    expect(errors).toEqual([]);
    for (const directory of ["adrs", "invariants", "specs", "sessions"]) {
      expect(existsSync(join(repoRoot, ".engineering-brain", directory))).toBe(
        true,
      );
    }
    expect(existsSync(join(repoRoot, "AGENTS.md"))).toBe(true);
    expect(existsSync(join(repoRoot, "CLAUDE.md"))).toBe(true);
    expect(
      existsSync(join(repoRoot, ".cursor", "rules", "engineering-brain.mdc")),
    ).toBe(true);
    expect(
      existsSync(join(repoRoot, ".github", "copilot-instructions.md")),
    ).toBe(true);

    const registry = JSON.parse(readFileSync(registryPath, "utf8")) as {
      workspaces: Array<{ systemName: string }>;
    };
    expect(registry.workspaces[0]?.systemName).toBe("payments");

    const printed = output.join("\n");
    expect(printed).toContain('"command": "npx"');
    expect(printed).toContain('"@engineering-brain/mcp"');
    expect(printed).toContain('"serve"');
  });

  it("is idempotent and preserves pre-existing instructions", async () => {
    const customClaude = "# Team rules\n\nAlways write tests first.\n";
    const customAgents = "# Agents\n\nUse conventional commits.\n";
    writeFileSync(join(repoRoot, "CLAUDE.md"), customClaude);
    writeFileSync(join(repoRoot, "AGENTS.md"), customAgents);

    expect(await run(["--agents", "claude,agents-md"])).toBe(0);
    expect(await run(["--agents", "claude,agents-md"])).toBe(0);

    for (const file of [
      join(repoRoot, "CLAUDE.md"),
      join(repoRoot, "AGENTS.md"),
    ]) {
      expect(markerCounts(file)).toEqual({ start: 1, end: 1 });
    }
    expect(readFileSync(join(repoRoot, "CLAUDE.md"), "utf8")).toContain(
      "Always write tests first.",
    );
    expect(readFileSync(join(repoRoot, "AGENTS.md"), "utf8")).toContain(
      "Use conventional commits.",
    );
    expect(output.join("\n")).toContain("unchanged");
  });

  it("parses flags and agent targets", () => {
    expect(parseAgentTargets("all")).toHaveLength(4);
    expect(parseAgentTargets("claude,cursor")).toEqual(["claude", "cursor"]);
    expect(() => parseAgentTargets("nope")).toThrow("Unknown agent target");
    expect(() => parseAgentTargets("")).toThrow();
    const parsed = parseInitArgs(
      ["--repo", "sub", "--system", "svc", "--agents", "claude"],
      repoRoot,
    );
    expect(parsed.repoRoot).toBe(join(repoRoot, "sub"));
    expect(parsed.systemName).toBe("svc");
    expect(parsed.agentTargets).toEqual(["claude"]);
    expect(() => parseInitArgs(["--wat"], repoRoot)).toThrow(
      "Unknown init option",
    );
    expect(() => parseInitArgs(["--repo"], repoRoot)).toThrow(
      "requires a value",
    );
  });

  it("prints help without touching the repository", async () => {
    expect(await run(["--help"])).toBe(0);
    expect(output.join("\n")).toContain("engineering-brain init");
    expect(existsSync(join(repoRoot, ".engineering-brain"))).toBe(false);
  });

  it("returns exit code 1 on invalid flags", async () => {
    expect(await run(["--agents", "bogus"])).toBe(1);
    expect(errors.join("\n")).toContain("Unknown agent target");
  });
});
