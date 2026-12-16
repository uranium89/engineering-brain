import type { JsonSchemaContract } from "../../domain/contracts/types.js";
import {
  asRecord,
  type ContractParseContext,
  dereference,
  parseYamlOrJson,
  stringArray,
} from "./openapi-parser.js";

function toJsonSchemaContract(
  name: string,
  schema: unknown,
): JsonSchemaContract {
  const record = asRecord(schema) ?? {};
  const properties: JsonSchemaContract["properties"] = {};
  for (const [property, value] of Object.entries(
    asRecord(record.properties ?? {}) ?? {},
  )) {
    const propertyRecord = asRecord(value) ?? {};
    properties[property] = {
      ...(typeof propertyRecord.type === "string"
        ? { type: propertyRecord.type }
        : {}),
      ...(Array.isArray(propertyRecord.enum)
        ? { enum: propertyRecord.enum.map(String) }
        : {}),
    };
  }
  return {
    name,
    required: stringArray(record.required),
    properties,
  };
}

/** Parse an AsyncAPI document into its event payload JSON-Schema contracts. */
export function parseAsyncApi(
  content: string,
  context: ContractParseContext = {},
): JsonSchemaContract[] {
  const raw = parseYamlOrJson(content);
  const document = asRecord(dereference(raw, raw, context)) ?? {};
  const contracts: JsonSchemaContract[] = [];
  const channels = asRecord(document.channels ?? {}) ?? {};
  for (const [channelName, channelRaw] of Object.entries(channels)) {
    const channel = asRecord(channelRaw) ?? {};
    for (const operation of ["publish", "subscribe"] as const) {
      const operationRecord = asRecord(channel[operation]);
      if (operationRecord === undefined) {
        continue;
      }
      const message = asRecord(operationRecord.message) ?? {};
      if (message.payload !== undefined) {
        contracts.push(
          toJsonSchemaContract(`${channelName}:${operation}`, message.payload),
        );
      }
    }
  }
  const components = asRecord(document.components ?? {}) ?? {};
  for (const [name, schema] of Object.entries(
    asRecord(components.schemas ?? {}) ?? {},
  )) {
    contracts.push(toJsonSchemaContract(name, schema));
  }
  return contracts;
}

/** Parse a standalone JSON Schema document. */
export function parseJsonSchema(
  content: string,
  name = "schema",
): JsonSchemaContract {
  return toJsonSchemaContract(name, parseYamlOrJson(content));
}
