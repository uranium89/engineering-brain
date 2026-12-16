import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { findLayerViolations } from "./layer-boundary-checker.js";

function readTree(root: string, base = root): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const absolute = join(root, entry.name);
    if (entry.isDirectory()) {
      for (const [path, source] of readTree(absolute, base)) {
        files.set(path, source);
      }
    } else if (entry.name.endsWith(".ts")) {
      const path = relative(base, absolute).split("\\").join("/");
      files.set(path, readFileSync(absolute, "utf8"));
    }
  }
  return files;
}

describe("layer boundaries", () => {
  it("passes on the real repository source tree", () => {
    const files = readTree(join(process.cwd(), "src"));
    expect(findLayerViolations(files)).toEqual([]);
  });

  it("detects a domain layer importing node:fs", () => {
    const files = new Map([
      [
        "src/domain/bad.ts",
        'import { readFileSync } from "node:fs";\nexport const x = readFileSync;',
      ],
    ]);
    expect(findLayerViolations(files)).toMatchObject([
      { file: "src/domain/bad.ts", layer: "domain", specifier: "node:fs" },
    ]);
  });

  it("detects a domain layer importing the MCP SDK and storage", () => {
    const files = new Map([
      [
        "src/domain/bad.ts",
        [
          'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
          'import { store } from "../storage/sqlite-store.js";',
          "export const x = [McpServer, store];",
        ].join("\n"),
      ],
    ]);
    const violations = findLayerViolations(files);
    expect(violations).toHaveLength(2);
    expect(violations.map((violation) => violation.specifier)).toEqual([
      "@modelcontextprotocol/sdk/server/mcp.js",
      "../storage/sqlite-store.js",
    ]);
  });

  it("detects storage importing services, and services importing mcp", () => {
    const files = new Map([
      [
        "src/storage/bad.ts",
        'export { x } from "../services/triage-service.js";',
      ],
      ["src/services/bad.ts", 'export { y } from "../mcp/server.js";'],
    ]);
    const violations = findLayerViolations(files);
    expect(violations.map((violation) => violation.reason)).toEqual([
      'layer "storage" must not import layer "services"',
      'layer "services" must not import layer "mcp"',
    ]);
  });

  it("detects storage and analyzers cross-importing each other", () => {
    const files = new Map([
      ["src/storage/a.ts", 'import { p } from "../analyzers/parser.js";'],
      ["src/analyzers/b.ts", 'import { q } from "../storage/store.js";'],
    ]);
    expect(findLayerViolations(files)).toHaveLength(2);
  });

  it("allows legal dependencies", () => {
    const files = new Map([
      ["src/domain/types.ts", "export type A = 1;"],
      ["src/storage/store.ts", 'import type { A } from "../domain/types.js";'],
      ["src/services/service.ts", 'import { s } from "../storage/store.js";'],
      ["src/mcp/server.ts", 'import { s } from "../services/service.js";'],
      ["src/cli/index.ts", 'import { s } from "../mcp/server.js";'],
    ]);
    expect(findLayerViolations(files)).toEqual([]);
  });
});
