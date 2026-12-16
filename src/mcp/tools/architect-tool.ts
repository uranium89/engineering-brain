import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ArchitectService } from "../../services/architect-service.js";
import { jsonResult } from "./tool-result.js";

const singleWriterOwnerShape = z.object({
  resource: z.string().min(1),
  owner: z.string().min(1),
});

export const architectInputShape = {
  sessionId: z.string().optional(),
  problemStatement: z
    .string()
    .min(1)
    .describe("What is being designed and why"),
  consistencyChoice: z
    .string()
    .optional()
    .describe("CP, AP, or PACELC (PC/EC) with justification"),
  singleWriterOwners: z
    .array(singleWriterOwnerShape)
    .optional()
    .describe("resource -> owning service"),
  selectedPatterns: z.array(z.string()).optional(),
  rejectedAlternatives: z
    .array(z.string())
    .optional()
    .describe("Required for Tier 2 designs"),
  tradeoffs: z.array(z.string()).optional(),
  affectedPaths: z
    .array(z.string())
    .optional()
    .describe("Files that must exist in the workspace index"),
  riskTier: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
};

type ArchitectArgs = {
  sessionId?: string | undefined;
  problemStatement: string;
  consistencyChoice?: string | undefined;
  singleWriterOwners?: Array<{ resource: string; owner: string }> | undefined;
  selectedPatterns?: string[] | undefined;
  rejectedAlternatives?: string[] | undefined;
  tradeoffs?: string[] | undefined;
  affectedPaths?: string[] | undefined;
  riskTier?: 0 | 1 | 2 | undefined;
};

/** Register the `brain_architect` MCP tool. */
export function registerArchitectTool(
  server: McpServer,
  service: ArchitectService,
): void {
  server.registerTool(
    "brain_architect",
    {
      title: "Architecture decision & ADR",
      description:
        "Validate a distributed design (consistency, ownership, rejected alternatives), attach matching playbooks and write a draft ADR.",
      inputSchema: architectInputShape,
    },
    async (args: ArchitectArgs) =>
      jsonResult(
        await service.architect({
          problemStatement: args.problemStatement,
          ...(args.sessionId !== undefined
            ? { sessionId: args.sessionId }
            : {}),
          ...(args.consistencyChoice !== undefined
            ? { consistencyChoice: args.consistencyChoice }
            : {}),
          ...(args.singleWriterOwners !== undefined
            ? { singleWriterOwners: args.singleWriterOwners }
            : {}),
          ...(args.selectedPatterns !== undefined
            ? { selectedPatterns: args.selectedPatterns }
            : {}),
          ...(args.rejectedAlternatives !== undefined
            ? { rejectedAlternatives: args.rejectedAlternatives }
            : {}),
          ...(args.tradeoffs !== undefined
            ? { tradeoffs: args.tradeoffs }
            : {}),
          ...(args.affectedPaths !== undefined
            ? { affectedPaths: args.affectedPaths }
            : {}),
          ...(args.riskTier !== undefined ? { riskTier: args.riskTier } : {}),
        }),
      ),
  );
}
