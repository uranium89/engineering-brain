import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BoundaryService } from "../../services/boundary-service.js";
import { jsonResult } from "./tool-result.js";

export const boundaryInputShape = {
  sessionId: z
    .string()
    .optional()
    .describe("Workflow session to record the BOUNDARY_CONTRACT gate on"),
};

type BoundaryArgs = { sessionId?: string | undefined };

/** Register the `brain_boundary_check` MCP tool. */
export function registerBoundaryTool(
  server: McpServer,
  service: BoundaryService,
): void {
  server.registerTool(
    "brain_boundary_check",
    {
      title: "Architecture boundary check",
      description:
        "Evaluate declarative layer/service/data-ownership rules against the indexed dependency graph; returns PASS or BLOCKED with exact file-level violations and fixes.",
      inputSchema: boundaryInputShape,
    },
    async (args: BoundaryArgs) =>
      jsonResult(
        await service.check(
          args.sessionId !== undefined ? { sessionId: args.sessionId } : {},
        ),
      ),
  );
}
