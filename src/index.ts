import { fileURLToPath } from "node:url";
import { CLI_LAYER } from "./cli/index.js";
import { MCP_LAYER } from "./mcp/index.js";
import { SERVICES_LAYER } from "./services/index.js";
import { STORAGE_LAYER } from "./storage/index.js";

/** Package entry point used by programmatic consumers. */
export const ENGINEERING_BRAIN = {
  name: "@engineering-brain/mcp",
  version: "0.1.0",
  layers: [STORAGE_LAYER, SERVICES_LAYER, MCP_LAYER, CLI_LAYER],
} as const;

export function packageRoot(): string {
  return fileURLToPath(new URL("..", import.meta.url));
}
