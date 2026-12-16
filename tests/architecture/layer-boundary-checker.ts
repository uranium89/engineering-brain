/**
 * Architectural layer-boundary scanner used by
 * `tests/architecture/layer-boundaries.test.ts`.
 *
 * Rules (see docs/architecture.md section 2):
 * - `src/domain/**` and `src/knowledge/**` are pure: no Node built-ins, no
 *   MCP SDK, no SQLite, no tree-sitter, no sibling layers.
 * - `src/storage/**` and `src/analyzers/**` may use layer 0 but never
 *   services/mcp/cli or each other.
 * - `src/services/**` may orchestrate lower layers but never mcp/cli.
 * - `src/mcp/**` and `src/cli/**` are thin adapters.
 */

const LAYERS = [
  "domain",
  "knowledge",
  "storage",
  "analyzers",
  "services",
  "mcp",
  "cli",
] as const;

type Layer = (typeof LAYERS)[number];

interface Rule {
  forbiddenLayers: readonly Layer[];
  forbiddenModules: readonly string[];
}

const ALL_LAYERS: readonly Layer[] = LAYERS;

const RULES: Record<Layer, Rule> = {
  domain: {
    forbiddenLayers: ALL_LAYERS.filter((layer) => layer !== "domain"),
    forbiddenModules: [
      "node:",
      "@modelcontextprotocol/sdk",
      "better-sqlite3",
      "web-tree-sitter",
    ],
  },
  knowledge: {
    forbiddenLayers: ALL_LAYERS.filter(
      (layer) => layer !== "knowledge" && layer !== "domain",
    ),
    forbiddenModules: [
      "node:",
      "@modelcontextprotocol/sdk",
      "better-sqlite3",
      "web-tree-sitter",
    ],
  },
  storage: {
    forbiddenLayers: ["analyzers", "services", "mcp", "cli"],
    forbiddenModules: ["@modelcontextprotocol/sdk", "web-tree-sitter"],
  },
  analyzers: {
    forbiddenLayers: ["storage", "services", "mcp", "cli"],
    forbiddenModules: ["@modelcontextprotocol/sdk", "better-sqlite3"],
  },
  services: {
    forbiddenLayers: ["mcp", "cli"],
    forbiddenModules: [],
  },
  mcp: {
    forbiddenLayers: ["storage", "analyzers", "cli"],
    forbiddenModules: [],
  },
  cli: {
    forbiddenLayers: [],
    forbiddenModules: [],
  },
};

export interface LayerViolation {
  file: string;
  layer: Layer;
  specifier: string;
  reason: string;
}

/** Extract module specifiers referenced by a TypeScript source file. */
export function extractImportSpecifiers(source: string): string[] {
  const specifiers = new Set<string>();
  const staticImport = /(?:import|export)\s[^;"']*?from\s*["']([^"']+)["']/g;
  const sideEffectImport = /import\s*["']([^"']+)["']/g;
  const dynamicImport = /import\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const pattern of [staticImport, sideEffectImport, dynamicImport]) {
    for (const match of source.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier !== undefined) {
        specifiers.add(specifier);
      }
    }
  }
  return [...specifiers];
}

function layerOfPath(posixPath: string): Layer | undefined {
  const match = /^src\/([^/]+)\//.exec(posixPath);
  const candidate = match?.[1];
  return LAYERS.find((layer) => layer === candidate);
}

/** Resolve a relative specifier to a repo-relative posix path. */
function resolveSpecifier(
  fromFile: string,
  specifier: string,
): string | undefined {
  if (!specifier.startsWith(".")) {
    return undefined;
  }
  const fromDir = fromFile.includes("/")
    ? fromFile.slice(0, fromFile.lastIndexOf("/"))
    : "";
  const segments = `${fromDir}/${specifier}`.split("/");
  const resolved: string[] = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }
  return resolved.join("/");
}

/** Check a virtual file map (`repo relative posix path` -> source). */
export function findLayerViolations(
  files: ReadonlyMap<string, string>,
): LayerViolation[] {
  const violations: LayerViolation[] = [];
  for (const [file, source] of files) {
    const layer = layerOfPath(file);
    if (layer === undefined) {
      continue;
    }
    const rule = RULES[layer];
    for (const specifier of extractImportSpecifiers(source)) {
      const forbiddenModule = rule.forbiddenModules.find((moduleName) =>
        moduleName.endsWith(":")
          ? specifier.startsWith(moduleName)
          : specifier === moduleName || specifier.startsWith(`${moduleName}/`),
      );
      if (forbiddenModule !== undefined) {
        violations.push({
          file,
          layer,
          specifier,
          reason: `layer "${layer}" must not import "${forbiddenModule}"`,
        });
        continue;
      }
      const target = resolveSpecifier(file, specifier);
      if (target === undefined) {
        continue;
      }
      const targetLayer = layerOfPath(target);
      if (
        targetLayer !== undefined &&
        rule.forbiddenLayers.includes(targetLayer)
      ) {
        violations.push({
          file,
          layer,
          specifier,
          reason: `layer "${layer}" must not import layer "${targetLayer}"`,
        });
      }
    }
  }
  return violations;
}
