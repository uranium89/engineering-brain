import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  fanoutTailLatencyInputSchema,
  queueOutageInputSchema,
  workloadCapacityInputSchema,
} from "../../domain/distributed/capacity-math.js";
import type { CapacityService } from "../../services/capacity-service.js";
import { jsonResult } from "./tool-result.js";

export const capacityInputShape = {
  workload: workloadCapacityInputSchema
    .optional()
    .describe("QPS/bandwidth/storage/pool/hot-shard inputs"),
  fanout: fanoutTailLatencyInputSchema
    .optional()
    .describe("Parallel fan-out tail-latency inputs"),
  queue: queueOutageInputSchema
    .optional()
    .describe("Queue backlog/recovery inputs"),
  sessionId: z
    .string()
    .optional()
    .describe("Attach a capacity note to a session"),
};

type CapacityArgs = {
  workload?: z.infer<typeof workloadCapacityInputSchema> | undefined;
  fanout?: z.infer<typeof fanoutTailLatencyInputSchema> | undefined;
  queue?: z.infer<typeof queueOutageInputSchema> | undefined;
  sessionId?: string | undefined;
};

/** Register the `brain_capacity` MCP tool. */
export function registerCapacityTool(
  server: McpServer,
  service: CapacityService,
): void {
  server.registerTool(
    "brain_capacity",
    {
      title: "Capacity & tail-latency calculator",
      description:
        "Deterministic QPS/bandwidth/storage math, Little's Law pool saturation, hot-shard skew, p99 fan-out amplification and queue outage lag.",
      inputSchema: capacityInputShape,
    },
    async (args: CapacityArgs) =>
      jsonResult(
        await service.calculate({
          ...(args.workload !== undefined ? { workload: args.workload } : {}),
          ...(args.fanout !== undefined ? { fanout: args.fanout } : {}),
          ...(args.queue !== undefined ? { queue: args.queue } : {}),
          ...(args.sessionId !== undefined
            ? { sessionId: args.sessionId }
            : {}),
        }),
      ),
  );
}
