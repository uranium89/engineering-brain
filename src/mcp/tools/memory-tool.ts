import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MemoryService } from "../../services/memory-service.js";
import { jsonResult } from "./tool-result.js";

const entryShape = z.object({
  id: z.string().min(1),
  kind: z.enum(["adr", "invariant", "lesson"]),
  title: z.string().min(1),
  body: z.string(),
  tags: z.array(z.string()).default([]),
  referencedPaths: z.array(z.string()).default([]),
});

export const memoryInputShape = {
  action: z.enum(["search", "propose", "list", "promote"]),
  query: z.string().optional().describe("Required for action=search"),
  limit: z.number().int().min(1).max(50).optional(),
  tier: z.enum(["global", "repo"]).optional(),
  id: z.string().optional().describe("Required for action=promote"),
  approver: z.string().optional().describe("Required for action=promote"),
  kind: z.enum(["adr", "invariant", "lesson"]).optional(),
  status: z.enum(["draft", "active"]).optional(),
  entry: entryShape.optional().describe("Required for action=propose"),
};

type MemoryArgs = {
  action: "search" | "propose" | "list" | "promote";
  query?: string | undefined;
  limit?: number | undefined;
  tier?: "global" | "repo" | undefined;
  id?: string | undefined;
  approver?: string | undefined;
  kind?: "adr" | "invariant" | "lesson" | undefined;
  status?: "draft" | "active" | undefined;
  entry?: z.infer<typeof entryShape> | undefined;
};

/** Register the `brain_memory` MCP tool. */
export function registerMemoryTool(
  server: McpServer,
  service: MemoryService,
): void {
  server.registerTool(
    "brain_memory",
    {
      title: "Project memory",
      description:
        "Search, propose drafts, list or promote ADRs/invariants/lessons in the 3-tier brain.",
      inputSchema: memoryInputShape,
    },
    async (args: MemoryArgs) => {
      switch (args.action) {
        case "search": {
          if (args.query === undefined) {
            throw new Error("action=search requires a query");
          }
          return jsonResult(await service.search(args.query, args.limit));
        }
        case "propose": {
          if (args.entry === undefined) {
            throw new Error("action=propose requires an entry");
          }
          if (args.tier === undefined) {
            throw new Error("action=propose requires a tier (global|repo)");
          }
          return jsonResult(
            await service.proposeDraft({ tier: args.tier, ...args.entry }),
          );
        }
        case "promote": {
          if (args.tier === undefined || args.id === undefined) {
            throw new Error("action=promote requires tier and id");
          }
          if (args.approver === undefined || args.approver.trim() === "") {
            throw new Error("action=promote requires an approver rationale");
          }
          return jsonResult(
            await service.promote(args.tier, args.id, args.approver),
          );
        }
        case "list": {
          return jsonResult(
            await service.list({
              ...(args.tier !== undefined ? { tier: args.tier } : {}),
              ...(args.kind !== undefined ? { kind: args.kind } : {}),
              ...(args.status !== undefined ? { status: args.status } : {}),
            }),
          );
        }
      }
    },
  );
}
