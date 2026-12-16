import { describe, expect, it } from "vitest";
import {
  assertAllowedGhArgs,
  type CommandOptions,
  type CommandResult,
  type CommandRunner,
  GhBridge,
  GhBridgeError,
} from "../../src/services/gh-bridge.js";

interface RecordedCall {
  command: string;
  args: string[];
  options: CommandOptions;
}

function scriptedRunner(results: Array<Partial<CommandResult>>): {
  runner: CommandRunner;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const runner: CommandRunner = async (command, args, options) => {
    calls.push({ command, args: [...args], options });
    const next = results.shift() ?? {};
    return { stdout: "", stderr: "", exitCode: 0, ...next };
  };
  return { runner, calls };
}

describe("GhBridge", () => {
  it("reports availability and authentication", async () => {
    const { runner, calls } = scriptedRunner([
      { stdout: "gh version 2.60.0\n" },
      { exitCode: 0 },
    ]);
    const status = await new GhBridge({ runner }).checkAvailability("/repo");
    expect(status.available).toBe(true);
    expect(status.authenticated).toBe(true);
    expect(status.version).toContain("gh version");
    expect(calls.map((call) => call.args)).toEqual([
      ["version"],
      ["auth", "status"],
    ]);
    expect(calls.every((call) => call.command === "gh")).toBe(true);
  });

  it("degrades gracefully when gh is missing or unauthenticated", async () => {
    const missing = await new GhBridge({
      runner: scriptedRunner([{ exitCode: 127, stderr: "not found" }]).runner,
    }).checkAvailability("/repo");
    expect(missing.available).toBe(false);
    expect(missing.message).toContain("GH_NOT_AVAILABLE");

    const unauthenticated = await new GhBridge({
      runner: scriptedRunner([{ exitCode: 0 }, { exitCode: 1 }]).runner,
    }).checkAvailability("/repo");
    expect(unauthenticated.available).toBe(true);
    expect(unauthenticated.authenticated).toBe(false);
    expect(unauthenticated.message).toContain("GH_NOT_AUTHENTICATED");
  });

  it("treats a throwing runner as unavailable", async () => {
    const runner: CommandRunner = async () => {
      throw new Error("spawn gh ENOENT");
    };
    const status = await new GhBridge({ runner }).checkAvailability("/repo");
    expect(status.available).toBe(false);
  });

  it("lists open issues with an exact allowlisted argv", async () => {
    const { runner, calls } = scriptedRunner([
      {
        stdout: JSON.stringify([
          {
            number: 7,
            title: "Fix crash",
            state: "OPEN",
            labels: [{ name: "bug" }],
            url: "https://github.com/o/r/issues/7",
          },
        ]),
      },
    ]);
    const issues = await new GhBridge({ runner }).listOpenIssues("/repo");
    expect(issues).toEqual([
      {
        number: 7,
        title: "Fix crash",
        state: "OPEN",
        labels: ["bug"],
        url: "https://github.com/o/r/issues/7",
      },
    ]);
    expect(calls[0]?.args).toEqual([
      "issue",
      "list",
      "--state",
      "open",
      "--limit",
      "200",
      "--json",
      "number,title,state,labels,url",
    ]);
  });

  it("creates issues with the body on stdin and title as a single argv entry", async () => {
    const { runner, calls } = scriptedRunner([
      { stdout: "https://github.com/o/r/issues/42\n" },
    ]);
    const maliciousTitle = 'Fix crash; rm -rf / && echo "pwned"';
    const created = await new GhBridge({ runner }).createIssueFromSpec(
      "/repo",
      {
        title: maliciousTitle,
        body: "# Body\n\nwith `code` and $(subshell)",
        labels: ["bug", "copilot-ready"],
        milestone: "M1",
      },
    );
    expect(created).toEqual({
      number: 42,
      url: "https://github.com/o/r/issues/42",
    });
    const call = calls[0];
    expect(call?.args.slice(0, 6)).toEqual([
      "issue",
      "create",
      "--title",
      maliciousTitle,
      "--body-file",
      "-",
    ]);
    expect(call?.args).toContain("--label");
    expect(call?.args).toContain("--milestone");
    expect(call?.options.input).toBe("# Body\n\nwith `code` and $(subshell)");
    // The runner contract has no shell option at all.
    expect(Object.keys(call?.options ?? {})).toEqual(["cwd", "input"]);
  });

  it("raises a structured error when issue creation fails", async () => {
    const bridge = new GhBridge({
      runner: scriptedRunner([{ exitCode: 1, stderr: "not logged in" }]).runner,
    });
    await expect(
      bridge.createIssueFromSpec("/repo", { title: "t", body: "b" }),
    ).rejects.toMatchObject({ code: "GH_CREATE_FAILED" });
  });

  it("summarizes PR check buckets", async () => {
    const { runner } = scriptedRunner([
      {
        stdout: JSON.stringify([
          { name: "build", state: "SUCCESS", bucket: "pass" },
          { name: "test", state: "FAILURE", bucket: "fail" },
          { name: "lint", state: "PENDING", bucket: "pending" },
        ]),
      },
    ]);
    const summary = await new GhBridge({ runner }).getPrChecksStatus(
      "/repo",
      29,
    );
    expect(summary).toMatchObject({
      prNumber: 29,
      state: "fail",
      total: 3,
      failing: ["test"],
      pending: ["lint"],
    });

    const passing = new GhBridge({
      runner: scriptedRunner([
        {
          stdout: JSON.stringify([
            { name: "build", state: "SUCCESS", bucket: "pass" },
          ]),
        },
      ]).runner,
    });
    expect((await passing.getPrChecksStatus("/repo", 1)).state).toBe("pass");
  });

  it("rejects invalid PR numbers before invoking gh", async () => {
    const { runner, calls } = scriptedRunner([]);
    const bridge = new GhBridge({ runner });
    for (const invalid of [0, -5, 1.5]) {
      await expect(bridge.getPrChecksStatus("/repo", invalid)).rejects.toThrow(
        GhBridgeError,
      );
    }
    expect(calls).toEqual([]);
  });

  it("allowlists gh subcommands", () => {
    expect(() => assertAllowedGhArgs(["issue", "list"])).not.toThrow();
    expect(() => assertAllowedGhArgs(["pr", "checks", "1"])).not.toThrow();
    expect(() => assertAllowedGhArgs(["rm", "-rf", "/"])).toThrow(
      GhBridgeError,
    );
    expect(() => assertAllowedGhArgs([])).toThrow(GhBridgeError);
    expect(() => assertAllowedGhArgs(["issue", "a\u0000b"])).toThrow(
      GhBridgeError,
    );
  });
});
