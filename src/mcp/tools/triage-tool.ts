import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { TriageInput } from "../../domain/workflow/risk-classifier.js";
import type { TriageService } from "../../services/triage-service.js";
import { jsonResult } from "./tool-result.js";

export const triageInputShape = {
  summary: z
    .string()
    .min(1)
    .describe("Short description of the engineering task"),
  touchedPaths: z
    .array(z.string())
    .default([])
    .describe("Repository-relative paths the task will touch"),
  affectsContracts: z.boolean().optional(),
  affectsDatabaseSchema: z.boolean().optional(),
  affectsConcurrencyOrState: z.boolean().optional(),
  crossesServiceBoundary: z.boolean().optional(),
  affectsInfra: z.boolean().optional(),
  sessionId: z
    .string()
    .optional()
    .describe("Reuse an existing session id instead of creating one"),
};

type TriageArgs = {
  summary: string;
  touchedPaths: string[];
  affectsContracts?: boolean | undefined;
  affectsDatabaseSchema?: boolean | undefined;
  affectsConcurrencyOrState?: boolean | undefined;
  crossesServiceBoundary?: boolean | undefined;
  affectsInfra?: boolean | undefined;
  sessionId?: string | undefined;
};

function toTriageInput(args: TriageArgs): TriageInput & { sessionId?: string } {
  return {
    summary: args.summary,
    touchedPaths: args.touchedPaths,
    ...(args.affectsContracts !== undefined
      ? { affectsContracts: args.affectsContracts }
      : {}),
    ...(args.affectsDatabaseSchema !== undefined
      ? { affectsDatabaseSchema: args.affectsDatabaseSchema }
      : {}),
    ...(args.affectsConcurrencyOrState !== undefined
      ? { affectsConcurrencyOrState: args.affectsConcurrencyOrState }
      : {}),
    ...(args.crossesServiceBoundary !== undefined
      ? { crossesServiceBoundary: args.crossesServiceBoundary }
      : {}),
    ...(args.affectsInfra !== undefined
      ? { affectsInfra: args.affectsInfra }
      : {}),
    ...(args.sessionId !== undefined ? { sessionId: args.sessionId } : {}),
  };
}

/** Register the `brain_triage` MCP tool. */
export function registerTriageTool(
  server: McpServer,
  service: TriageService,
): void {
  server.registerTool(
    "brain_triage",
    {
      title: "Risk-tiered triage",
      description:
        "Classify a task into Risk Tier 0/1/2, start a persistent workflow session and surface relevant active invariants.",
      inputSchema: triageInputShape,
    },
    async (args) => jsonResult(await service.runTriage(toTriageInput(args))),
  );
}
