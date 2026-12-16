import { z } from "zod";
import { findDependencyCycles, type GraphEdge } from "./blast-radius.js";

/**
 * Declarative architecture rules. Glob matching is implemented with a
 * dynamic-programming wildcard matcher (no user-supplied RegExp), so a
 * malicious pattern can never cause catastrophic backtracking.
 */

export const forbidRuleSchema = z.object({
  type: z.literal("forbid"),
  id: z.string().optional(),
  fromGlob: z.string().min(1),
  toGlob: z.string().min(1),
  reason: z.string().default(""),
});

export const allowOnlyRuleSchema = z.object({
  type: z.literal("allow_only"),
  id: z.string().optional(),
  fromGlob: z.string().min(1),
  allowedToGlobs: z.array(z.string().min(1)).min(1),
  reason: z.string().default(""),
});

export const noCyclesRuleSchema = z.object({
  type: z.literal("no_cycles"),
  id: z.string().optional(),
  scopeGlob: z.string().min(1),
});

export const singleWriterRuleSchema = z.object({
  type: z.literal("single_writer"),
  id: z.string().optional(),
  resourceName: z.string().min(1),
  ownerService: z.string().min(1),
  writePatterns: z.array(z.string().min(1)).min(1),
});

export const boundaryRuleSchema = z.discriminatedUnion("type", [
  forbidRuleSchema,
  allowOnlyRuleSchema,
  noCyclesRuleSchema,
  singleWriterRuleSchema,
]);

export type BoundaryRule = z.infer<typeof boundaryRuleSchema>;

export interface BoundaryEdge {
  fromFile: string;
  toFile: string;
  fromService?: string;
  toService?: string;
  edgeKind?: string;
  /** Resource touched by the edge (DB table, topic, bucket...). */
  resource?: string;
  access?: "read" | "write";
}

export interface BoundaryTopology {
  services?: Array<{ name: string; repoPath?: string }>;
  resources?: Array<{ name: string; ownerService?: string }>;
}

export interface BoundaryViolation {
  ruleId: string;
  severity: "error" | "warning";
  sourceFile: string;
  targetFile: string;
  explanation: string;
  suggestedFix: string;
}

export interface BoundaryCheckResult {
  passed: boolean;
  violations: BoundaryViolation[];
  checkedRules: number;
  checkedEdges: number;
  invalidPatterns: string[];
}

const MAX_PATTERN_LENGTH = 512;

/** Validate a user-supplied glob before matching (length + charset). */
export function validateGlobPattern(pattern: string): {
  valid: boolean;
  reason?: string;
} {
  if (pattern.length === 0) {
    return { valid: false, reason: "pattern is empty" };
  }
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return {
      valid: false,
      reason: `pattern exceeds ${MAX_PATTERN_LENGTH} characters`,
    };
  }
  for (const char of pattern) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      return { valid: false, reason: "pattern contains control characters" };
    }
  }
  return { valid: true };
}

type GlobToken =
  | { kind: "literal"; char: string }
  | { kind: "any" }
  | { kind: "star" }
  | { kind: "globstar" };

function tokenizeGlob(pattern: string): GlobToken[] {
  const tokens: GlobToken[] = [];
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] as string;
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        tokens.push({ kind: "globstar" });
        index += 1;
      } else {
        tokens.push({ kind: "star" });
      }
    } else if (char === "?") {
      tokens.push({ kind: "any" });
    } else {
      tokens.push({ kind: "literal", char });
    }
  }
  return tokens;
}

/**
 * Linear-time wildcard match: `*` matches any run without `/`, `**` matches
 * any run including `/`, `?` matches one character. O(tokens * length).
 */
export function matchGlob(pattern: string, value: string): boolean {
  const tokens = tokenizeGlob(pattern);
  let previous = new Array<boolean>(value.length + 1).fill(false);
  previous[0] = true;
  for (const token of tokens) {
    const current = new Array<boolean>(value.length + 1).fill(false);
    switch (token.kind) {
      case "globstar": {
        current[0] = previous[0] ?? false;
        for (let index = 1; index <= value.length; index += 1) {
          current[index] =
            (previous[index] ?? false) || (current[index - 1] ?? false);
        }
        break;
      }
      case "star": {
        current[0] = previous[0] ?? false;
        for (let index = 1; index <= value.length; index += 1) {
          current[index] =
            (previous[index] ?? false) ||
            ((current[index - 1] ?? false) && value[index - 1] !== "/");
        }
        break;
      }
      case "any": {
        for (let index = 1; index <= value.length; index += 1) {
          current[index] = previous[index - 1] ?? false;
        }
        break;
      }
      case "literal": {
        for (let index = 1; index <= value.length; index += 1) {
          current[index] =
            (previous[index - 1] ?? false) && value[index - 1] === token.char;
        }
        break;
      }
    }
    previous = current;
  }
  return previous[value.length] ?? false;
}

/** Default layer-hygiene rules mirroring docs/architecture.md section 2. */
export const BUILTIN_HYGIENE_RULES: readonly BoundaryRule[] = [
  ...(["storage", "analyzers", "services", "mcp", "cli"] as const).map(
    (target): BoundaryRule => ({
      type: "forbid",
      id: `builtin:domain-purity-${target}`,
      fromGlob: "src/domain/**",
      toGlob: `src/${target}/**`,
      reason: "Layer 0 (domain) must stay pure: no imports from higher layers.",
    }),
  ),
  {
    type: "forbid",
    id: "builtin:storage-isolation",
    fromGlob: "src/storage/**",
    toGlob: "src/services/**",
    reason: "Storage must not depend on the application service layer.",
  },
  {
    type: "forbid",
    id: "builtin:storage-no-mcp",
    fromGlob: "src/storage/**",
    toGlob: "src/mcp/**",
    reason: "Storage must not depend on transport adapters.",
  },
  {
    type: "forbid",
    id: "builtin:storage-no-cli",
    fromGlob: "src/storage/**",
    toGlob: "src/cli/**",
    reason: "Storage must not depend on transport adapters.",
  },
  {
    type: "forbid",
    id: "builtin:analyzers-no-services",
    fromGlob: "src/analyzers/**",
    toGlob: "src/services/**",
    reason: "Analyzers must not depend on services.",
  },
  {
    type: "forbid",
    id: "builtin:analyzers-no-transport",
    fromGlob: "src/analyzers/**",
    toGlob: "src/mcp/**",
    reason: "Analyzers must not depend on transport adapters.",
  },
  {
    type: "forbid",
    id: "builtin:services-no-mcp",
    fromGlob: "src/services/**",
    toGlob: "src/mcp/**",
    reason: "Services must not depend on transport adapters.",
  },
  {
    type: "forbid",
    id: "builtin:services-no-cli",
    fromGlob: "src/services/**",
    toGlob: "src/cli/**",
    reason: "Services must not depend on transport adapters.",
  },
];

function ruleIdOf(rule: BoundaryRule, fallback: string): string {
  return "id" in rule && rule.id !== undefined ? rule.id : fallback;
}

function matchesAny(patterns: readonly string[], value: string): boolean {
  return patterns.some((pattern) => matchGlob(pattern, value));
}

/** Evaluate every declarative rule against the dependency edges. */
export function evaluateBoundaries(
  rules: readonly BoundaryRule[],
  edges: readonly BoundaryEdge[],
  topology: BoundaryTopology = {},
): BoundaryCheckResult {
  const violations: BoundaryViolation[] = [];
  const invalidPatterns: string[] = [];
  const patternsOf = (rule: BoundaryRule): string[] => {
    switch (rule.type) {
      case "forbid":
        return [rule.fromGlob, rule.toGlob];
      case "allow_only":
        return [rule.fromGlob, ...rule.allowedToGlobs];
      case "no_cycles":
        return [rule.scopeGlob];
      case "single_writer":
        return [rule.resourceName, ...rule.writePatterns];
    }
  };
  for (const rule of rules) {
    for (const pattern of patternsOf(rule)) {
      const validation = validateGlobPattern(pattern);
      if (!validation.valid) {
        invalidPatterns.push(pattern);
      }
    }
  }

  for (const rule of rules) {
    switch (rule.type) {
      case "forbid": {
        const ruleId = ruleIdOf(
          rule,
          `forbid:${rule.fromGlob}->${rule.toGlob}`,
        );
        for (const edge of edges) {
          if (edge.fromFile === edge.toFile) {
            continue;
          }
          if (
            matchGlob(rule.fromGlob, edge.fromFile) &&
            matchGlob(rule.toGlob, edge.toFile)
          ) {
            violations.push({
              ruleId,
              severity: "error",
              sourceFile: edge.fromFile,
              targetFile: edge.toFile,
              explanation: `${edge.fromFile} must not depend on ${edge.toFile}${
                rule.reason !== "" ? `: ${rule.reason}` : ""
              }`,
              suggestedFix:
                "Remove this dependency, or move the shared code into an allowed lower layer (e.g. src/domain).",
            });
          }
        }
        break;
      }
      case "allow_only": {
        const ruleId = ruleIdOf(rule, `allow_only:${rule.fromGlob}`);
        for (const edge of edges) {
          if (edge.fromFile === edge.toFile) {
            continue;
          }
          if (!matchGlob(rule.fromGlob, edge.fromFile)) {
            continue;
          }
          if (matchesAny(rule.allowedToGlobs, edge.toFile)) {
            continue;
          }
          violations.push({
            ruleId,
            severity: "error",
            sourceFile: edge.fromFile,
            targetFile: edge.toFile,
            explanation: `${edge.fromFile} may only depend on [${rule.allowedToGlobs.join(
              ", ",
            )}] but imports ${edge.toFile}${
              rule.reason !== "" ? `: ${rule.reason}` : ""
            }`,
            suggestedFix: `Move ${edge.toFile} behind one of the allowed modules, or invert the dependency.`,
          });
        }
        break;
      }
      case "no_cycles": {
        const ruleId = ruleIdOf(rule, `no_cycles:${rule.scopeGlob}`);
        const scopedEdges: GraphEdge[] = edges
          .filter(
            (edge) =>
              matchGlob(rule.scopeGlob, edge.fromFile) &&
              matchGlob(rule.scopeGlob, edge.toFile),
          )
          .map((edge) => ({ from: edge.fromFile, to: edge.toFile }));
        for (const cycle of findDependencyCycles(scopedEdges)) {
          violations.push({
            ruleId,
            severity: "error",
            sourceFile: cycle[0] ?? "",
            targetFile: cycle[cycle.length - 1] ?? "",
            explanation: `Dependency cycle detected: ${[
              ...cycle,
              cycle[0],
            ].join(" -> ")}`,
            suggestedFix:
              "Break the cycle by extracting shared code into a lower layer or inverting one dependency.",
          });
        }
        break;
      }
      case "single_writer": {
        const ruleId = ruleIdOf(rule, `single_writer:${rule.resourceName}`);
        for (const edge of edges) {
          const isWrite = edge.access === "write" || edge.edgeKind === "write";
          if (!isWrite) {
            continue;
          }
          const resource = edge.resource ?? edge.toFile;
          const ownsResource =
            matchGlob(rule.resourceName, resource) ||
            matchesAny(rule.writePatterns, edge.toFile);
          if (!ownsResource) {
            continue;
          }
          if (
            edge.fromService === undefined ||
            edge.fromService === rule.ownerService
          ) {
            continue;
          }
          violations.push({
            ruleId,
            severity: "error",
            sourceFile: edge.fromFile,
            targetFile: resource,
            explanation: `${edge.fromService} writes ${resource}, which is owned by ${rule.ownerService} (single-writer rule)`,
            suggestedFix: `Route the write through ${rule.ownerService}'s API, or publish an event it consumes instead of writing directly.`,
          });
        }
        break;
      }
    }
  }

  // Topology-declared ownership is informational: flag duplicate owners.
  for (const resource of topology.resources ?? []) {
    if (resource.ownerService === undefined) {
      continue;
    }
    const writers = edges.filter(
      (edge) =>
        edge.access === "write" &&
        (edge.resource ?? edge.toFile) === resource.name &&
        edge.fromService !== undefined &&
        edge.fromService !== resource.ownerService,
    );
    for (const edge of writers) {
      const alreadyReported = violations.some(
        (violation) =>
          violation.sourceFile === edge.fromFile &&
          violation.targetFile === resource.name,
      );
      if (!alreadyReported) {
        violations.push({
          ruleId: `topology:single_writer:${resource.name}`,
          severity: "error",
          sourceFile: edge.fromFile,
          targetFile: resource.name,
          explanation: `${edge.fromService} writes ${resource.name}, owned by ${resource.ownerService} in topology.yaml`,
          suggestedFix: `Remove the direct write or transfer ownership explicitly in topology.yaml.`,
        });
      }
    }
  }

  return {
    passed: violations.length === 0,
    violations,
    checkedRules: rules.length,
    checkedEdges: edges.length,
    invalidPatterns,
  };
}
