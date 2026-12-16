import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SpecService } from "../../services/spec-service.js";
import { jsonResult } from "./tool-result.js";

const branchTypeSchema = z.enum([
  "feat",
  "bug",
  "hotfix",
  "ci",
  "build",
  "infra",
  "refactor",
  "perf",
  "test",
  "docs",
  "chore",
  "release",
]);

const specIssueShape = z.object({
  number: z.number().int().positive(),
  title: z.string().min(1),
  branchType: branchTypeSchema.optional(),
  dependsOn: z.array(z.number().int().positive()).optional(),
  goal: z.string().min(1),
  readFiles: z.array(z.string()).optional(),
  architectureRules: z.array(z.string()).optional(),
  steps: z
    .array(
      z.object({
        heading: z.string().min(1),
        bullets: z.array(z.string()),
      }),
    )
    .optional(),
  tests: z
    .array(
      z.object({
        path: z.string().min(1),
        cases: z.array(z.string()),
      }),
    )
    .optional(),
  acceptanceCriteria: z.array(z.string()).optional(),
  labels: z.array(z.string()).optional(),
  milestone: z.string().optional(),
});

export const specInputShape = {
  sessionId: z.string().optional(),
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/)
    .describe("File name under .engineering-brain/specs/"),
  milestone: z.object({
    name: z.string().min(1),
    summary: z.string().min(1),
  }),
  epic: z.object({ goal: z.string().min(1) }),
  issues: z.array(specIssueShape).min(1),
  writeFile: z.boolean().optional(),
  publishToGithub: z
    .boolean()
    .optional()
    .describe("Opt-in: create GitHub issues for the rendered spec"),
  importFromGithub: z
    .boolean()
    .optional()
    .describe("Opt-in: list open GitHub issues alongside the spec"),
};

type SpecArgs = {
  sessionId?: string | undefined;
  slug: string;
  milestone: { name: string; summary: string };
  epic: { goal: string };
  issues: Array<z.infer<typeof specIssueShape>>;
  writeFile?: boolean | undefined;
  publishToGithub?: boolean | undefined;
  importFromGithub?: boolean | undefined;
};

/** Register the `brain_spec` MCP tool. */
export function registerSpecTool(
  server: McpServer,
  service: SpecService,
): void {
  server.registerTool(
    "brain_spec",
    {
      title: "Issue spec generator & DAG validator",
      description:
        "Render create-issue.md-compliant Milestone/Epic/Issues, verify cited paths against the workspace index, validate the dependency DAG and assign SF.MD branch metadata.",
      inputSchema: specInputShape,
    },
    async (args: SpecArgs) =>
      jsonResult(
        await service.generate({
          slug: args.slug,
          milestone: args.milestone,
          epic: args.epic,
          issues: args.issues,
          ...(args.sessionId !== undefined
            ? { sessionId: args.sessionId }
            : {}),
          ...(args.writeFile !== undefined
            ? { writeFile: args.writeFile }
            : {}),
          ...(args.publishToGithub !== undefined
            ? { publishToGithub: args.publishToGithub }
            : {}),
          ...(args.importFromGithub !== undefined
            ? { importFromGithub: args.importFromGithub }
            : {}),
        }),
      ),
  );
}
