import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse } from "yaml";
import type {
  OpenApiContract,
  OpenApiOperation,
} from "../../domain/contracts/types.js";
import { ContractParseError } from "./contract-error.js";
import { assertAnalyzerPathInsideRoot } from "./path-safety.js";

export interface ContractParseContext {
  filePath?: string;
  repoRoot?: string;
}

const HTTP_METHODS = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
] as const;

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/** Parse YAML or JSON (YAML is a superset of JSON). */
export function parseYamlOrJson(content: string): unknown {
  try {
    return parse(content);
  } catch (error) {
    throw new ContractParseError(
      `Invalid YAML/JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function resolvePointer(document: unknown, pointer: string): unknown {
  if (pointer === "" || pointer === "/") {
    return document;
  }
  let current: unknown = document;
  for (const rawSegment of pointer.split("/").slice(1)) {
    const segment = rawSegment.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(current)) {
      current = current[Number(segment)];
    } else {
      const record = asRecord(current);
      if (record === undefined) {
        return undefined;
      }
      current = record[segment];
    }
  }
  return current;
}

/**
 * Resolve `$ref`s in memory. Remote HTTP refs are rejected before any network
 * access (SSRF protection); only local workspace files may be loaded.
 */
export function dereference(
  node: unknown,
  document: unknown,
  context: ContractParseContext,
  seen: ReadonlySet<string> = new Set(),
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => dereference(item, document, context, seen));
  }
  const record = asRecord(node);
  if (record === undefined) {
    return node;
  }
  const ref = record.$ref;
  if (typeof ref === "string") {
    if (/^https?:\/\//i.test(ref) || /^\/\//.test(ref)) {
      throw new ContractParseError(
        `Remote $ref is not allowed (SSRF protection): ${ref}`,
      );
    }
    const [filePart = "", pointer = ""] = ref.split("#");
    let targetDocument = document;
    let targetContext = context;
    if (filePart !== "") {
      if (context.filePath === undefined || context.repoRoot === undefined) {
        throw new ContractParseError(
          `Cannot resolve external $ref without workspace context: ${ref}`,
        );
      }
      const absolute = assertAnalyzerPathInsideRoot(
        context.repoRoot,
        resolve(dirname(context.filePath), filePart),
      );
      targetDocument = parseYamlOrJson(readFileSync(absolute, "utf8"));
      targetContext = { filePath: absolute, repoRoot: context.repoRoot };
    }
    if (seen.has(ref)) {
      throw new ContractParseError(`Circular $ref: ${ref}`);
    }
    const target = resolvePointer(targetDocument, pointer);
    if (target === undefined) {
      throw new ContractParseError(`Unresolvable $ref: ${ref}`);
    }
    return dereference(
      target,
      targetDocument,
      targetContext,
      new Set([...seen, ref]),
    );
  }
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    resolved[key] = dereference(value, document, context, seen);
  }
  return resolved;
}

function collectEnums(
  value: unknown,
  output: Record<string, string[]>,
  propertyName = "",
): void {
  const record = asRecord(value);
  if (record === undefined) {
    if (Array.isArray(value)) {
      for (const item of value) {
        collectEnums(item, output, propertyName);
      }
    }
    return;
  }
  if (
    propertyName !== "" &&
    Array.isArray(record.enum) &&
    record.enum.every(
      (item) => typeof item === "string" || typeof item === "number",
    )
  ) {
    output[propertyName] = record.enum.map(String);
  }
  for (const [key, child] of Object.entries(record)) {
    if (key === "enum") {
      continue;
    }
    collectEnums(child, output, key);
  }
}

/** Parse an OpenAPI 3.x document (YAML or JSON) into the normalized model. */
export function parseOpenApi(
  content: string,
  context: ContractParseContext = {},
): OpenApiContract {
  const raw = parseYamlOrJson(content);
  const document = asRecord(dereference(raw, raw, context));
  if (document === undefined) {
    throw new ContractParseError("OpenAPI document must be a mapping");
  }
  if (document.openapi === undefined && document.swagger === undefined) {
    throw new ContractParseError(
      "Not an OpenAPI document (missing openapi/swagger)",
    );
  }
  const paths = asRecord(document.paths ?? {}) ?? {};
  const operations: OpenApiOperation[] = [];
  for (const [path, itemRaw] of Object.entries(paths)) {
    const item = asRecord(itemRaw) ?? {};
    for (const method of HTTP_METHODS) {
      const operation = asRecord(item[method]);
      if (operation === undefined) {
        continue;
      }
      const requestSchema = asRecord(
        asRecord(asRecord(operation.requestBody)?.content)?.[
          "application/json"
        ],
      )?.schema;
      const responses = asRecord(operation.responses ?? {}) ?? {};
      const successKey =
        Object.keys(responses).find((code) => code.startsWith("2")) ?? "200";
      const responseSchema = asRecord(
        asRecord(asRecord(responses[successKey])?.content)?.[
          "application/json"
        ],
      )?.schema;
      const enums: Record<string, string[]> = {};
      collectEnums(requestSchema, enums);
      collectEnums(responseSchema, enums);
      operations.push({
        path,
        method,
        requestRequired: stringArray(asRecord(requestSchema)?.required),
        responseFields: Object.keys(
          asRecord(asRecord(responseSchema)?.properties ?? {}) ?? {},
        ),
        enums,
      });
    }
  }
  const version =
    typeof document.openapi === "string"
      ? document.openapi
      : typeof document.swagger === "string"
        ? document.swagger
        : undefined;
  return {
    ...(version !== undefined ? { version } : {}),
    operations,
  };
}
