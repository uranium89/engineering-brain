import type { BranchAssignment } from "./dag-validator.js";

/** Deterministic GitHub-flavored Markdown spec renderer (create-issue.md). */

export type RenderedPathStatus = "verified" | "confirm" | "new";

export interface RenderedPath {
  path: string;
  status: RenderedPathStatus;
  note?: string;
}

export interface RenderableIssue {
  number: number;
  title: string;
  epicNumber?: number;
  goal: string;
  readFiles: RenderedPath[];
  architectureRules: string[];
  steps: Array<{ heading: string; bullets: string[] }>;
  tests: Array<{ path: string; cases: string[] }>;
  acceptanceCriteria: string[];
  labels: string[];
  milestone?: string;
  dependencies: number[];
  assignment: BranchAssignment;
}

export interface RenderableSpec {
  milestone: { name: string; summary: string };
  epic: { goal: string; childIssues: number[] };
  issues: RenderableIssue[];
}

function renderPath(entry: RenderedPath): string {
  const annotation =
    entry.status === "verified"
      ? ""
      : entry.status === "new"
        ? " [NEW FILE]"
        : " [CONFIRM PATH]";
  return `- \`${entry.path}\`${annotation}${
    entry.note !== undefined ? ` (${entry.note})` : ""
  }`;
}

export function renderIssueMarkdown(issue: RenderableIssue): string {
  const lines: string[] = [];
  lines.push(`### Issue #${issue.number}: ${issue.title}`, "");
  lines.push(`**Title:** ${issue.title}`, "");
  if (issue.epicNumber !== undefined) {
    lines.push(`**Epic:** #${issue.epicNumber}`, "");
  }
  lines.push("## Goal", "", issue.goal, "");
  lines.push("## Read These Existing Files First", "");
  if (issue.readFiles.length === 0) {
    lines.push("- (none cited)", "");
  } else {
    for (const file of issue.readFiles) {
      lines.push(renderPath(file));
    }
    lines.push("");
  }
  lines.push("## Architecture & Safety Rules (Must-Follow)", "");
  const rules =
    issue.architectureRules.length > 0
      ? issue.architectureRules
      : ["Keep the change inside this issue's scope."];
  rules.forEach((rule, index) => {
    lines.push(`${index + 1}. ${rule}`);
  });
  lines.push("");
  lines.push("## Step-by-Step Implementation Plan", "");
  issue.steps.forEach((step, index) => {
    lines.push(`### Step ${index + 1}: ${step.heading}`, "");
    for (const bullet of step.bullets) {
      lines.push(`- ${bullet}`);
    }
    lines.push("");
  });
  lines.push("### Final Step: Tests", "");
  if (issue.tests.length === 0) {
    lines.push("- Add unit tests for the new behavior.", "");
  } else {
    for (const test of issue.tests) {
      lines.push(
        `- \`${test.path}\`: ${test.cases.join("; ") || "cover the new behavior"}`,
      );
    }
    lines.push("");
  }
  lines.push("## Acceptance Criteria", "");
  const criteria = [...issue.acceptanceCriteria];
  if (!criteria.some((item) => /npm run check|0 warnings/i.test(item))) {
    criteria.push("`npm run check` passes with 0 warnings");
  }
  for (const criterion of criteria) {
    lines.push(`- [ ] ${criterion}`);
  }
  lines.push("");
  lines.push("## Metadata", "");
  lines.push(`- Labels: ${issue.labels.join(", ") || "copilot-ready"}`);
  lines.push(`- Milestone: ${issue.milestone ?? "unassigned"}`);
  lines.push(
    `- Dependencies: ${
      issue.dependencies.length === 0
        ? "None"
        : issue.dependencies.map((number) => `#${number}`).join(", ")
    }`,
  );
  lines.push(
    `- Branch: \`${issue.assignment.branchName}\` (commit type \`${issue.assignment.commitType}\`, merge: ${issue.assignment.mergePermission})`,
  );
  return lines.join("\n");
}

/** Render the full Milestone + Epic + Issues document. */
export function renderSpecDocument(spec: RenderableSpec): string {
  const lines: string[] = [];
  lines.push("# Milestone", "");
  lines.push(`- Name: "${spec.milestone.name}"`);
  lines.push(`- ${spec.milestone.summary}`, "");
  lines.push("## Epic", "");
  lines.push(`- ${spec.epic.goal}`);
  lines.push(
    `- Child issues in dependency order: ${
      spec.epic.childIssues.length === 0
        ? "(none)"
        : spec.epic.childIssues.map((number) => `#${number}`).join(", ")
    }`,
    "",
  );
  lines.push("## Issues", "");
  for (const issue of spec.issues) {
    lines.push(renderIssueMarkdown(issue), "", "---", "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
