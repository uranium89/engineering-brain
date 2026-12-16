import { execFile } from "node:child_process";

/** Result of one external command invocation. */
export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface CommandOptions {
  cwd: string;
  /** Data written to the child's stdin (never passed as a shell argument). */
  input?: string;
}

/** Injectable command runner (mocked in unit tests). */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  options: CommandOptions,
) => Promise<CommandResult>;

/** Default runner: `execFile` with `shell: false` and stdin support. */
export const defaultCommandRunner: CommandRunner = (command, args, options) =>
  new Promise((resolvePromise) => {
    const child = execFile(
      command,
      [...args],
      {
        cwd: options.cwd,
        shell: false,
        maxBuffer: 10 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const exitCode =
          error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        resolvePromise({
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? "") || error?.message || "",
          exitCode,
        });
      },
    );
    child.stdin?.end(options.input ?? "");
  });

export class GhBridgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "GhBridgeError";
    this.code = code;
  }
}

export interface GhStatus {
  available: boolean;
  authenticated: boolean;
  version?: string;
  message: string;
}

export interface GhIssueSummary {
  number: number;
  title: string;
  state: string;
  labels: string[];
  url: string;
}

export interface GhRenderedIssue {
  title: string;
  body: string;
  labels?: string[];
  milestone?: string;
}

export interface GhCreatedIssue {
  number: number;
  url: string;
}

export interface PrChecksSummary {
  prNumber: number;
  state: "pass" | "fail" | "pending" | "unknown";
  total: number;
  failing: string[];
  pending: string[];
}

export interface GhBridgeOptions {
  runner?: CommandRunner;
}

/** Subcommands the bridge is ever allowed to invoke. */
const ALLOWED_SUBCOMMANDS = new Set([
  "issue",
  "pr",
  "label",
  "api",
  "milestone",
  "auth",
  "version",
]);

/** Exposed for tests: allowlist enforcement for every gh invocation. */
export function assertAllowedGhArgs(args: readonly string[]): void {
  const [subcommand] = args;
  if (subcommand === undefined || !ALLOWED_SUBCOMMANDS.has(subcommand)) {
    throw new GhBridgeError(
      "GH_ARGUMENT_NOT_ALLOWED",
      `gh subcommand not allowed: ${subcommand ?? "(none)"}`,
    );
  }
  for (const arg of args) {
    if (arg.includes("\u0000")) {
      throw new GhBridgeError(
        "GH_ARGUMENT_NOT_ALLOWED",
        "gh arguments must not contain NUL bytes",
      );
    }
  }
}

/**
 * Optional GitHub CLI adapter. Disabled by default at the call site; every
 * invocation uses `execFile("gh", args, { shell: false })`, an allowlisted
 * subcommand and stdin for untrusted Markdown bodies.
 */
export class GhBridge {
  private readonly runner: CommandRunner;

  constructor(options: GhBridgeOptions = {}) {
    this.runner = options.runner ?? defaultCommandRunner;
  }

  private async run(
    repoRoot: string,
    args: readonly string[],
    input?: string,
  ): Promise<CommandResult> {
    assertAllowedGhArgs(args);
    try {
      return await this.runner("gh", args, {
        cwd: repoRoot,
        ...(input !== undefined ? { input } : {}),
      });
    } catch (error) {
      return {
        stdout: "",
        stderr: error instanceof Error ? error.message : String(error),
        exitCode: 127,
      };
    }
  }

  async checkAvailability(repoRoot: string): Promise<GhStatus> {
    const version = await this.run(repoRoot, ["version"]);
    if (version.exitCode !== 0) {
      return {
        available: false,
        authenticated: false,
        message:
          "GH_NOT_AVAILABLE: the gh CLI is not installed (local .engineering-brain/ specs still work)",
      };
    }
    const auth = await this.run(repoRoot, ["auth", "status"]);
    return {
      available: true,
      authenticated: auth.exitCode === 0,
      version: version.stdout.trim(),
      message:
        auth.exitCode === 0
          ? "gh is available and authenticated"
          : "GH_NOT_AUTHENTICATED: run `gh auth login` (local specs still work)",
    };
  }

  async listOpenIssues(repoRoot: string): Promise<GhIssueSummary[]> {
    const result = await this.run(repoRoot, [
      "issue",
      "list",
      "--state",
      "open",
      "--limit",
      "200",
      "--json",
      "number,title,state,labels,url",
    ]);
    if (result.exitCode !== 0) {
      throw new GhBridgeError(
        "GH_LIST_FAILED",
        result.stderr || "gh issue list failed",
      );
    }
    const parsed = JSON.parse(result.stdout) as Array<{
      number: number;
      title: string;
      state: string;
      labels: Array<{ name: string }>;
      url: string;
    }>;
    return parsed.map((issue) => ({
      number: issue.number,
      title: issue.title,
      state: issue.state,
      labels: issue.labels.map((label) => label.name),
      url: issue.url,
    }));
  }

  /** Create a GitHub issue, passing the Markdown body via stdin. */
  async createIssueFromSpec(
    repoRoot: string,
    issue: GhRenderedIssue,
  ): Promise<GhCreatedIssue> {
    const args = [
      "issue",
      "create",
      "--title",
      issue.title,
      "--body-file",
      "-",
    ];
    for (const label of issue.labels ?? []) {
      args.push("--label", label);
    }
    if (issue.milestone !== undefined) {
      args.push("--milestone", issue.milestone);
    }
    const result = await this.run(repoRoot, args, issue.body);
    if (result.exitCode !== 0) {
      throw new GhBridgeError(
        "GH_CREATE_FAILED",
        result.stderr || "gh issue create failed",
      );
    }
    const url =
      result.stdout
        .split("\n")
        .map((line) => line.trim())
        .find((line) => /^https?:\/\//.test(line)) ?? "";
    const number = Number(/(\d+)$/.exec(url)?.[1] ?? 0);
    return { number, url };
  }

  async getPrChecksStatus(
    repoRoot: string,
    prNumber: number,
  ): Promise<PrChecksSummary> {
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
      throw new GhBridgeError(
        "GH_INVALID_PR",
        "prNumber must be a positive integer",
      );
    }
    const result = await this.run(repoRoot, [
      "pr",
      "checks",
      String(prNumber),
      "--json",
      "name,state,bucket",
    ]);
    if (result.exitCode !== 0) {
      throw new GhBridgeError(
        "GH_CHECKS_FAILED",
        result.stderr || "gh pr checks failed",
      );
    }
    const checks = JSON.parse(result.stdout) as Array<{
      name: string;
      state: string;
      bucket: string;
    }>;
    const failing = checks
      .filter((check) => check.bucket === "fail")
      .map((check) => check.name);
    const pending = checks
      .filter((check) => check.bucket === "pending")
      .map((check) => check.name);
    return {
      prNumber,
      state:
        failing.length > 0
          ? "fail"
          : pending.length > 0
            ? "pending"
            : checks.length > 0
              ? "pass"
              : "unknown",
      total: checks.length,
      failing,
      pending,
    };
  }
}
