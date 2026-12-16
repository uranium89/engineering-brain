import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { workflowStageSchema } from "../../domain/memory-schemas.js";
import type { WaiverService } from "../../services/waiver-service.js";
import { jsonResult } from "./tool-result.js";

export const waiverInputShape = {
  sessionId: z.string().min(1),
  gate: workflowStageSchema.describe("Gate to waive (never VERIFY/DONE)"),
  reason: z.string().min(15).describe("Why the gate is being waived"),
  scope: z.string().min(1).describe("What the waiver covers"),
  expiresAfterStage: workflowStageSchema,
  grantedBy: z.string().min(1),
  buildTestFailures: z
    .boolean()
    .optional()
    .describe("Set when build/test failures exist: blocks a VERIFY waiver"),
};

type WaiverArgs = {
  sessionId: string;
  gate: Parameters<WaiverService["grantWaiver"]>[0]["gate"];
  reason: string;
  scope: string;
  expiresAfterStage: Parameters<
    WaiverService["grantWaiver"]
  >[0]["expiresAfterStage"];
  grantedBy: string;
  buildTestFailures?: boolean | undefined;
};

/** Register the `brain_waiver` MCP tool. */
export function registerWaiverTool(
  server: McpServer,
  service: WaiverService,
): void {
  server.registerTool(
    "brain_waiver",
    {
      title: "Scoped gate waiver",
      description:
        "Grant a scoped, expiring waiver for one non-VERIFY gate, recorded in the session audit trail.",
      inputSchema: waiverInputShape,
    },
    async (args: WaiverArgs) =>
      jsonResult(
        await service.grantWaiver({
          sessionId: args.sessionId,
          gate: args.gate,
          reason: args.reason,
          scope: args.scope,
          expiresAfterStage: args.expiresAfterStage,
          grantedBy: args.grantedBy,
          ...(args.buildTestFailures !== undefined
            ? { buildTestFailures: args.buildTestFailures }
            : {}),
        }),
      ),
  );
}
