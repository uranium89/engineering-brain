import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type {
  TopologyAction,
  TopologyQuery,
  TopologyService,
} from "../../services/topology-service.js";
import { jsonResult } from "./tool-result.js";

export const topologyInputShape = {
  action: z
    .enum(["overview", "impact", "symbol_search", "cycles"])
    .default("overview")
    .describe("What to inspect in the workspace topology"),
  sessionId: z
    .string()
    .optional()
    .describe("Workflow session to mark TOPOLOGY complete on"),
  targetPaths: z
    .array(z.string())
    .optional()
    .describe("Changed file paths for action=impact"),
  query: z.string().optional().describe("Symbol name for action=symbol_search"),
  maxDepth: z.number().int().min(1).max(20).optional(),
  maxNodes: z.number().int().min(1).max(500).optional(),
};

type TopologyArgs = {
  action: TopologyAction;
  sessionId?: string | undefined;
  targetPaths?: string[] | undefined;
  query?: string | undefined;
  maxDepth?: number | undefined;
  maxNodes?: number | undefined;
};

function toQuery(args: TopologyArgs): TopologyQuery {
  return {
    action: args.action,
    ...(args.sessionId !== undefined ? { sessionId: args.sessionId } : {}),
    ...(args.targetPaths !== undefined
      ? { targetPaths: args.targetPaths }
      : {}),
    ...(args.query !== undefined ? { query: args.query } : {}),
    ...(args.maxDepth !== undefined ? { maxDepth: args.maxDepth } : {}),
    ...(args.maxNodes !== undefined ? { maxNodes: args.maxNodes } : {}),
  };
}

/** Register the `brain_topology` MCP tool. */
export function registerTopologyTool(
  server: McpServer,
  service: TopologyService,
): void {
  server.registerTool(
    "brain_topology",
    {
      title: "Workspace topology & blast radius",
      description:
        "Incrementally refresh the workspace index, then answer overview, impact (blast radius), symbol search or dependency-cycle queries.",
      inputSchema: topologyInputShape,
    },
    async (args) => jsonResult(await service.query(toQuery(args))),
  );
}
