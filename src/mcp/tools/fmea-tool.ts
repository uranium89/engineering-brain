import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  type FmeaRiskContext,
  type FmeaSubmission,
  fmeaSubmissionSchema,
} from "../../domain/distributed/fmea-rules.js";
import type { FmeaService } from "../../services/fmea-service.js";
import { jsonResult } from "./tool-result.js";

export const fmeaInputShape = {
  sessionId: z.string().min(1),
  submission: fmeaSubmissionSchema,
  riskContext: z
    .object({
      touchesDatabase: z.boolean().optional(),
      touchesMessageBroker: z.boolean().optional(),
      mutatesMoneyOrLedger: z.boolean().optional(),
      usesDistributedLock: z.boolean().optional(),
    })
    .optional()
    .describe("What the task actually touches; decides which invariants apply"),
};

type RiskContextArgs = {
  touchesDatabase?: boolean | undefined;
  touchesMessageBroker?: boolean | undefined;
  mutatesMoneyOrLedger?: boolean | undefined;
  usesDistributedLock?: boolean | undefined;
};

type FmeaArgs = {
  sessionId: string;
  submission: FmeaSubmission;
  riskContext?: RiskContextArgs | undefined;
};

function toRiskContext(args: RiskContextArgs): FmeaRiskContext {
  return {
    ...(args.touchesDatabase !== undefined
      ? { touchesDatabase: args.touchesDatabase }
      : {}),
    ...(args.touchesMessageBroker !== undefined
      ? { touchesMessageBroker: args.touchesMessageBroker }
      : {}),
    ...(args.mutatesMoneyOrLedger !== undefined
      ? { mutatesMoneyOrLedger: args.mutatesMoneyOrLedger }
      : {}),
    ...(args.usesDistributedLock !== undefined
      ? { usesDistributedLock: args.usesDistributedLock }
      : {}),
  };
}

/** Register the `brain_fmea_gate` MCP tool. */
export function registerFmeaTool(
  server: McpServer,
  service: FmeaService,
): void {
  server.registerTool(
    "brain_fmea_gate",
    {
      title: "FMEA distributed invariants gate",
      description:
        "Hard gate for Tier 2 work: rejects dual-write, retry-storm, missing-idempotency, split-brain and placeholder-evasion patterns; advances FMEA only on PASS.",
      inputSchema: fmeaInputShape,
    },
    async (args: FmeaArgs) =>
      jsonResult(
        await service.evaluate({
          sessionId: args.sessionId,
          submission: args.submission,
          ...(args.riskContext !== undefined
            ? { riskContext: toRiskContext(args.riskContext) }
            : {}),
        }),
      ),
  );
}
