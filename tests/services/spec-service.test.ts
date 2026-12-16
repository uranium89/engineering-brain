import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  advanceTo,
  recordGateOutcome,
} from "../../src/domain/workflow/state-machine.js";
import { type CommandRunner, GhBridge } from "../../src/services/gh-bridge.js";
import { SessionStore } from "../../src/services/session-store.js";
import {
  type SpecInput,
  SpecService,
} from "../../src/services/spec-service.js";
import { TriageService } from "../../src/services/triage-service.js";
import { MemoryRepository } from "../../src/storage/memory-repo.js";
import { SqliteCacheStore } from "../../src/storage/sqlite-store.js";

let sandbox: string;
let repoRoot: string;
let store: SqliteCacheStore;
let sessionStore: SessionStore;
let triage: TriageService;
let service: SpecService;

function baseSpec(overrides: Partial<SpecInput> = {}): SpecInput {
  return {
    slug: "m3-distributed",
    milestone: { name: "M3 - Distributed Rigor", summary: "Ships the gates." },
    epic: { goal: "Give agents distributed-systems rigor." },
    issues: [
      {
        number: 12,
        title: "Add token refresh",
        branchType: "feat",
        goal: "Refresh tokens without logout.",
        readFiles: ["src/domain/types.ts", "src/domain/new-thing.ts"],
        architectureRules: ["Keep the domain pure."],
        steps: [
          {
            heading: "Classifier",
            bullets: [
              "Implement `src/domain/workflow/risk-classifier.ts`.",
              "Never import `node:fs` in the domain.",
            ],
          },
        ],
        tests: [
          {
            path: "tests/domain/workflow/risk-classifier.test.ts",
            cases: ["tier 0", "tier 2"],
          },
        ],
        acceptanceCriteria: ["Tiers are deterministic"],
      },
      {
        number: 2,
        title: "Wire the MCP tool",
        dependsOn: [12],
        goal: "Expose it over MCP.",
      },
    ],
    ...overrides,
  };
}

async function prepareSessionAtFmea(): Promise<string> {
  const triaged = await triage.runTriage({
    summary: "Cross-service spec work",
    touchedPaths: ["src/domain/types.ts"],
    crossesServiceBoundary: true,
  });
  let session = await sessionStore.load(triaged.sessionId);
  if (session === null) {
    throw new Error("missing session");
  }
  session = recordGateOutcome(session, {
    gate: "TOPOLOGY",
    status: "PASS",
    summary: "reviewed",
  });
  session = advanceTo(session, "ARCHITECT");
  session = recordGateOutcome(session, {
    gate: "ARCHITECT",
    status: "PASS",
    summary: "ADR accepted",
  });
  session = advanceTo(session, "FMEA");
  await sessionStore.save(session);
  return triaged.sessionId;
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "eb-spec-"));
  repoRoot = join(sandbox, "app");
  store = new SqliteCacheStore();
  store.open(join(sandbox, "cache", "index.sqlite"));
  for (const filePath of [
    "src/domain/types.ts",
    "src/domain/workflow/risk-classifier.ts",
    "src/services/spec-service.ts",
  ]) {
    store.upsertIndexedFile({
      repoId: "app-12345678",
      filePath,
      sha256: "hash",
      mtimeMs: 1,
      language: "typescript",
    });
  }
  sessionStore = new SessionStore(repoRoot);
  const memoryRepository = new MemoryRepository({
    repoRoot,
    globalRoot: join(sandbox, "global"),
    cacheStore: store,
  });
  triage = new TriageService(sessionStore, memoryRepository);
  service = new SpecService({ repoRoot, cacheStore: store, sessionStore });
});

afterEach(() => {
  store.close();
  rmSync(sandbox, { recursive: true, force: true });
});

describe("SpecService", () => {
  it("renders a create-issue.md-compliant document and writes it", async () => {
    const response = await service.generate(baseSpec());
    expect(response.status).toBe("PASS");
    expect(response.validation.order).toEqual([12, 2]);
    const markdown = response.markdown;
    for (const section of [
      "# Milestone",
      "## Epic",
      "## Issues",
      "### Issue #12: Add token refresh",
      "**Title:** Add token refresh",
      "## Goal",
      "## Read These Existing Files First",
      "## Architecture & Safety Rules (Must-Follow)",
      "## Step-by-Step Implementation Plan",
      "### Step 1: Classifier",
      "### Final Step: Tests",
      "## Acceptance Criteria",
      "## Metadata",
    ]) {
      expect(markdown, section).toContain(section);
    }
    expect(markdown).toContain("Branch: `feat/12-add-token-refresh`");
    expect(markdown).toContain("Dependencies: #12");
    expect(markdown).toContain("`npm run check` passes with 0 warnings");
    expect(response.specPath).toBe(
      realpathSync(
        join(repoRoot, ".engineering-brain", "specs", "m3-distributed.md"),
      ),
    );
    expect(existsSync(response.specPath ?? "")).toBe(true);
  });

  it("verifies indexed paths and annotates unknown/new ones", async () => {
    const response = await service.generate(baseSpec());
    const byPath = new Map(
      response.pathChecks.map((check) => [check.path, check.status]),
    );
    expect(byPath.get("src/domain/types.ts")).toBe("verified");
    expect(byPath.get("src/domain/workflow/risk-classifier.ts")).toBe(
      "verified",
    );
    // Directory exists in the index but the file does not -> NEW FILE.
    expect(byPath.get("src/domain/new-thing.ts")).toBe("new");
    // Unknown directory -> CONFIRM PATH.
    expect(byPath.get("tests/domain/workflow/risk-classifier.test.ts")).toBe(
      "confirm",
    );
    expect(response.markdown).toContain("[NEW FILE]");
    expect(response.markdown).toContain("[CONFIRM PATH]");
  });

  it("rejects circular dependencies without writing a spec", async () => {
    const spec = baseSpec({ slug: "cyclic" });
    const firstIssue = spec.issues[0];
    if (firstIssue === undefined) {
      throw new Error("fixture missing first issue");
    }
    firstIssue.dependsOn = [2];
    const response = await service.generate(spec);
    expect(response.status).toBe("BLOCKED");
    expect(response.validation.errors.join(" ")).toContain(
      "Circular dependency",
    );
    expect(
      existsSync(join(repoRoot, ".engineering-brain", "specs", "cyclic.md")),
    ).toBe(false);
  });

  it("requires a passing FMEA before Tier 2 specs and then advances the session", async () => {
    const sessionId = await prepareSessionAtFmea();
    const blocked = await service.generate(baseSpec({ sessionId }));
    expect(blocked.status).toBe("BLOCKED");
    expect(blocked.summary).toContain("FMEA");

    let session = await sessionStore.load(sessionId);
    if (session === null) {
      throw new Error("missing session");
    }
    session = recordGateOutcome(session, {
      gate: "FMEA",
      status: "PASS",
      summary: "invariants satisfied",
    });
    session = advanceTo(session, "SPEC");
    await sessionStore.save(session);

    const passed = await service.generate(baseSpec({ sessionId }));
    expect(passed.status).toBe("PASS");
    expect(passed.session?.status).toBe("PASS");
    expect(passed.session?.advanced).toBe(true);
    expect(passed.session?.currentStage).toBe("IMPLEMENT");
  });

  it("publishes to GitHub only when opted in and falls back gracefully", async () => {
    const unavailable = new SpecService({
      repoRoot,
      cacheStore: store,
      sessionStore,
      ghBridge: new GhBridge({
        runner: async () => ({ stdout: "", stderr: "missing", exitCode: 127 }),
      }),
    });
    const fallback = await unavailable.generate(
      baseSpec({ slug: "gh-fallback", publishToGithub: true }),
    );
    expect(fallback.status).toBe("PASS");
    expect(fallback.github?.published).toEqual([]);
    expect(fallback.github?.message).toContain("GH_NOT_AVAILABLE");
    expect(existsSync(fallback.specPath ?? "")).toBe(true);

    const calls: string[][] = [];
    const runner: CommandRunner = async (_command, args) => {
      calls.push([...args]);
      if (args[0] === "version") {
        return { stdout: "gh version 2.60.0", stderr: "", exitCode: 0 };
      }
      if (args[0] === "auth") {
        return { stdout: "", stderr: "", exitCode: 0 };
      }
      if (args[0] === "issue" && args[1] === "list") {
        return { stdout: "[]", stderr: "", exitCode: 0 };
      }
      return {
        stdout: `https://github.com/o/r/issues/${calls.length}\n`,
        stderr: "",
        exitCode: 0,
      };
    };
    const publishing = new SpecService({
      repoRoot,
      cacheStore: store,
      sessionStore,
      ghBridge: new GhBridge({ runner }),
    });
    const result = await publishing.generate(
      baseSpec({
        slug: "gh-publish",
        publishToGithub: true,
        importFromGithub: true,
      }),
    );
    expect(result.github?.published).toHaveLength(2);
    expect(result.github?.published[0]?.url).toContain("github.com");
    expect(result.github?.imported).toEqual([]);
    const issueCreates = calls.filter(
      (args) => args[0] === "issue" && args[1] === "create",
    );
    expect(issueCreates).toHaveLength(2);
    expect(issueCreates[0]).toEqual(
      expect.arrayContaining(["--body-file", "-"]),
    );
    expect(
      calls.some((args) => args[0] === "issue" && args[1] === "list"),
    ).toBe(true);
  });

  it("rejects invalid slugs and empty issue lists", async () => {
    await expect(
      service.generate(baseSpec({ slug: "../escape" })),
    ).rejects.toThrow("Invalid spec slug");
    await expect(service.generate(baseSpec({ issues: [] }))).rejects.toThrow(
      "at least one issue",
    );
  });
});
