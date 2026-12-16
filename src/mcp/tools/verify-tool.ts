import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { subsystemSchema } from "../../domain/distributed/chaos-matrix.js";
import {
  buildTestCommandEvidenceSchema,
  chaosTestEvidenceSchema,
  type VerifyService,
} from "../../services/verify-service.js";
import { jsonResult } from "./tool-result.js";

export const verifyInputShape = {
  sessionId: z.string().min(1),
  buildAndTestCommands: z
    .array(buildTestCommandEvidenceSchema)
    .min(1)
    .describe("Reported evidence; commands are evaluated, never executed"),
  chaosTests: z.array(chaosTestEvidenceSchema).optional(),
  touchedSubsystems: z.array(subsystemSchema).optional(),
  targetQps: z.number().finite().positive().optional(),
};

type VerifyArgs = {
  sessionId: string;
  buildAndTestCommands: z.infer<typeof buildTestCommandEvidenceSchema>[];
  chaosTests?: z.infer<typeof chaosTestEvidenceSchema>[] | undefined;
  touchedSubsystems?: Array<z.infer<typeof subsystemSchema>> | undefined;
  targetQps?: number | undefined;
};

/** Register the `brain_verify_gate` MCP tool (final mandatory gate). */
export function registerVerifyTool(
  server: McpServer,
  service: VerifyService,
): void {
  server.registerTool(
    "brain_verify_gate",
    {
      title: "Final verification gate",
      description:
        "Hard gate before DONE: re-runs boundary/contract checks, requires zero-exit build/test evidence with no skipped assertions and Tier 2 chaos coverage, then writes a verification receipt.",
      inputSchema: verifyInputShape,
    },
    async (args: VerifyArgs) =>
      jsonResult(
        await service.verify({
          sessionId: args.sessionId,
          buildAndTestCommands: args.buildAndTestCommands,
          ...(args.chaosTests !== undefined
            ? { chaosTests: args.chaosTests }
            : {}),
          ...(args.touchedSubsystems !== undefined
            ? { touchedSubsystems: args.touchedSubsystems }
            : {}),
          ...(args.targetQps !== undefined
            ? { targetQps: args.targetQps }
            : {}),
        }),
      ),
  );
}
