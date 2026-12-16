import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ContractService } from "../../services/contract-service.js";
import { jsonResult } from "./tool-result.js";

export const contractInputShape = {
  files: z
    .array(
      z.object({
        path: z.string().min(1),
        before: z
          .string()
          .optional()
          .describe("Baseline content (or omit for gitBaseline)"),
        after: z
          .string()
          .optional()
          .describe("New content (or omit to read the working tree)"),
      }),
    )
    .min(1),
  sessionId: z.string().optional(),
  gitBaseline: z
    .string()
    .optional()
    .describe('Git ref to diff against, e.g. "HEAD" or "origin/main"'),
  includeTopologyImpact: z.boolean().optional(),
};

type ContractArgs = {
  files: Array<{
    path: string;
    before?: string | undefined;
    after?: string | undefined;
  }>;
  sessionId?: string | undefined;
  gitBaseline?: string | undefined;
  includeTopologyImpact?: boolean | undefined;
};

/** Register the `brain_contract_check` MCP tool. */
export function registerContractTool(
  server: McpServer,
  service: ContractService,
): void {
  server.registerTool(
    "brain_contract_check",
    {
      title: "Contract compatibility check",
      description:
        "Detect breaking Protobuf/OpenAPI/AsyncAPI/JSON-Schema/SQL changes, prescribe expand-and-contract rollouts and update the BOUNDARY_CONTRACT gate.",
      inputSchema: contractInputShape,
    },
    async (args: ContractArgs) =>
      jsonResult(
        await service.check({
          files: args.files.map((file) => ({
            path: file.path,
            ...(file.before !== undefined ? { before: file.before } : {}),
            ...(file.after !== undefined ? { after: file.after } : {}),
          })),
          ...(args.sessionId !== undefined
            ? { sessionId: args.sessionId }
            : {}),
          ...(args.gitBaseline !== undefined
            ? { gitBaseline: args.gitBaseline }
            : {}),
          ...(args.includeTopologyImpact !== undefined
            ? { includeTopologyImpact: args.includeTopologyImpact }
            : {}),
        }),
      ),
  );
}
