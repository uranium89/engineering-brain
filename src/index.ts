import { fileURLToPath } from "node:url";
import { MCP_LAYER } from "./mcp/index.js";
import { SERVICES_LAYER } from "./services/index.js";
import { STORAGE_LAYER } from "./storage/index.js";

/**
 * Package entry point used by programmatic consumers.
 *
 * The CLI lives in `src/cli/index.ts` and is exposed through the
 * `engineering-brain` bin, never re-exported here (importing it would start
 * the command dispatcher).
 */
export const ENGINEERING_BRAIN = {
  name: "@engineering-brain/mcp",
  version: "0.1.0",
  layers: [STORAGE_LAYER, SERVICES_LAYER, MCP_LAYER],
} as const;

export function packageRoot(): string {
  return fileURLToPath(new URL("..", import.meta.url));
}
