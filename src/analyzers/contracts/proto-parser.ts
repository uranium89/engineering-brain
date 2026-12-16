import type {
  ProtoContract,
  ProtoEnum,
  ProtoField,
  ProtoMessage,
  ProtoService,
} from "../../domain/contracts/types.js";
import { ContractParseError } from "./contract-error.js";

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function matchingBrace(source: string, openIndex: number): number {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function blocksNamed(
  source: string,
  keyword: string,
): Array<{ name: string; body: string }> {
  const blocks: Array<{ name: string; body: string }> = [];
  const pattern = new RegExp(`\\b${keyword}\\s+(\\w+)\\s*\\{`, "g");
  let match = pattern.exec(source);
  while (match !== null) {
    const openIndex = source.indexOf("{", match.index);
    const closeIndex = matchingBrace(source, openIndex);
    if (closeIndex === -1) {
      break;
    }
    blocks.push({
      name: match[1] ?? "",
      body: source.slice(openIndex + 1, closeIndex),
    });
    pattern.lastIndex = closeIndex + 1;
    match = pattern.exec(source);
  }
  return blocks;
}

function parseReserved(body: string): {
  reservedNumbers: number[];
  reservedNames: string[];
} {
  const reservedNumbers: number[] = [];
  const reservedNames: string[] = [];
  for (const match of body.matchAll(/reserved\s+([^;]+);/g)) {
    for (const raw of (match[1] ?? "").split(",")) {
      const token = raw.trim();
      if (token === "") {
        continue;
      }
      if (/^".*"$/.test(token)) {
        reservedNames.push(token.replace(/"/g, ""));
        continue;
      }
      const range = /^(\d+)\s+to\s+(\d+)$/.exec(token);
      if (range !== null) {
        const from = Number(range[1]);
        const to = Math.min(Number(range[2]), from + 1000);
        for (let value = from; value <= to; value += 1) {
          reservedNumbers.push(value);
        }
        continue;
      }
      if (/^\d+$/.test(token)) {
        reservedNumbers.push(Number(token));
      }
    }
  }
  return { reservedNumbers, reservedNames };
}

const FIELD_PATTERN =
  /(?:^|\n)\s*(optional|repeated|required)?\s*([\w.]+)\s+(\w+)\s*=\s*(\d+)\s*(?:\[[^\]]*\])?\s*;/g;

function parseMessages(source: string): ProtoMessage[] {
  return blocksNamed(source, "message").map((block) => {
    const fields: ProtoField[] = [];
    for (const match of block.body.matchAll(FIELD_PATTERN)) {
      const label = match[1] as ProtoField["label"] | undefined;
      fields.push({
        name: match[3] ?? "",
        number: Number(match[4]),
        type: match[2] ?? "",
        label: label ?? "singular",
      });
    }
    return {
      name: block.name,
      fields,
      ...parseReserved(block.body),
    };
  });
}

function parseEnums(source: string): ProtoEnum[] {
  return blocksNamed(source, "enum").map((block) => ({
    name: block.name,
    values: [...block.body.matchAll(/(?:^|\n)\s*(\w+)\s*=\s*(\d+)\s*;/g)].map(
      (match) => ({ name: match[1] ?? "", number: Number(match[2]) }),
    ),
  }));
}

function parseServices(source: string): ProtoService[] {
  return blocksNamed(source, "service").map((block) => ({
    name: block.name,
    rpcs: [
      ...block.body.matchAll(
        /rpc\s+(\w+)\s*\(\s*([\w.]+)\s*\)\s*returns\s*\(\s*([\w.]+)\s*\)/g,
      ),
    ].map((match) => ({
      name: match[1] ?? "",
      input: match[2] ?? "",
      output: match[3] ?? "",
    })),
  }));
}

/** Parse a `.proto` file into the normalized contract model. */
export function parseProto(content: string): ProtoContract {
  if (content.trim() === "") {
    throw new ContractParseError("Empty protobuf file");
  }
  const source = stripComments(content);
  if (!/syntax\s*=/.test(source) && !/message\s+\w+/.test(source)) {
    throw new ContractParseError("Not a protobuf definition");
  }
  const packageName = /(?:^|\n)\s*package\s+([\w.]+)\s*;/.exec(source)?.[1];
  return {
    ...(packageName !== undefined ? { packageName } : {}),
    messages: parseMessages(source),
    enums: parseEnums(source),
    services: parseServices(source),
  };
}
