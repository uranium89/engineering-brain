import { existsSync, readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  normalize,
  resolve,
  sep,
} from "node:path";
import { parseAllDocuments } from "yaml";

export interface InfraService {
  name: string;
  kind: "dockerfile" | "compose" | "kubernetes";
  sourceFile: string;
  image?: string;
  ports: number[];
  command?: string;
  envKeys: string[];
  urls: string[];
}

export type InfraResourceKind =
  "database" | "queue" | "topic" | "bucket" | "cluster" | "module" | "resource";

export interface InfraResource {
  kind: InfraResourceKind;
  name: string;
  provider?: string;
  sourceFile: string;
}

export interface InfraTopologyFragment {
  services: InfraService[];
  resources: InfraResource[];
  ports: number[];
  topics: string[];
  databases: string[];
  warnings: string[];
}

const SECRET_KEY_PATTERN =
  /(secret|password|passwd|token|credential|api[_-]?key|private[_-]?key|value)/i;

const URL_PATTERN = /^https?:\/\/[^\s"'<>]+$/;

const DATABASE_IMAGE_PATTERN =
  /(postgres|mysql|mariadb|mongo|redis|clickhouse|elasticsearch|opensearch|cassandra|neo4j)/i;
const QUEUE_IMAGE_PATTERN = /(kafka|rabbitmq|nats|pulsar|zookeeper|activemq)/i;

function canonicalize(targetPath: string): string {
  let current = resolve(targetPath);
  const missingSegments: string[] = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    missingSegments.unshift(basename(current));
    current = parent;
  }
  return normalize([realpathSync(current), ...missingSegments].join(sep));
}

function assertInsideRoot(realRoot: string, candidate: string): string {
  const canonicalRoot = canonicalize(realRoot);
  const real = canonicalize(candidate);
  const inside = (path: string): boolean =>
    path === canonicalRoot || path.startsWith(`${canonicalRoot}${sep}`);
  if (!inside(real)) {
    throw new Error(`Path escapes repository root: ${candidate}`);
  }
  return real;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value.replace(/\/.*$/, ""), 10);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

function parsePortMapping(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") {
    return undefined;
  }
  const text = String(value).trim();
  const parts = text.split(":");
  const last = parts[parts.length - 1] ?? "";
  const range = last.split("-")[0] ?? "";
  return toNumber(range.replace(/\/.*$/, ""));
}

function envKeysOf(env: unknown): string[] {
  if (Array.isArray(env)) {
    return env
      .map((item) => {
        if (typeof item === "string") {
          return item.split("=")[0];
        }
        if (typeof item === "object" && item !== null) {
          const record = item as Record<string, unknown>;
          return typeof record.name === "string" ? record.name : undefined;
        }
        return undefined;
      })
      .filter((key): key is string => key !== undefined);
  }
  if (typeof env === "object" && env !== null) {
    return Object.keys(env as Record<string, unknown>);
  }
  return [];
}

/**
 * Collect internal URLs without ever persisting secret values: only plain
 * string leaves outside env/secret contexts are considered.
 */
function collectUrls(value: unknown, parentKey = ""): string[] {
  const urls: string[] = [];
  if (typeof value === "string") {
    if (
      URL_PATTERN.test(value.trim()) &&
      !value.includes("{{") &&
      !SECRET_KEY_PATTERN.test(parentKey)
    ) {
      urls.push(value.trim());
    }
    return urls;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      urls.push(...collectUrls(item, parentKey));
    }
    return urls;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (
        /^(env|environment|args|command|value|data|stringData)$/i.test(key) ||
        key === "secretKeyRef" ||
        key === "configMapKeyRef" ||
        SECRET_KEY_PATTERN.test(key)
      ) {
        continue;
      }
      urls.push(...collectUrls(child, key));
    }
  }
  return urls;
}

interface ParsedYaml {
  documents: unknown[];
  warnings: string[];
}

/** Parse multi-document YAML, sanitizing Helm template placeholders. */
function parseYamlDocuments(raw: string, sourceFile: string): ParsedYaml {
  const sanitized = raw.replace(/\{\{[^}]*\}\}/g, "__helm_template__");
  const documents: unknown[] = [];
  const warnings: string[] = [];
  try {
    for (const document of parseAllDocuments(sanitized)) {
      if (document.errors.length > 0) {
        warnings.push(
          `${sourceFile}: skipped invalid YAML document (${document.errors[0]?.message ?? "parse error"})`,
        );
        continue;
      }
      documents.push(document.toJS());
    }
  } catch (error) {
    warnings.push(
      `${sourceFile}: could not parse YAML (${
        error instanceof Error ? error.message : String(error)
      })`,
    );
  }
  return { documents, warnings };
}

function scanDockerfile(
  repoRoot: string,
  filePath: string,
): InfraTopologyFragment {
  const content = readFileSync(filePath, "utf8");
  const directoryName = basename(dirname(filePath));
  const name = directoryName === "." ? basename(repoRoot) : directoryName;
  const ports: number[] = [];
  let image: string | undefined;
  let command: string | undefined;
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    const from = /^FROM\s+(\S+)/i.exec(line);
    if (from?.[1] !== undefined) {
      image ??= from[1];
      continue;
    }
    const expose = /^EXPOSE\s+(.+)$/i.exec(line);
    if (expose?.[1] !== undefined) {
      for (const token of expose[1].split(/\s+/)) {
        const port = toNumber(token);
        if (port !== undefined) {
          ports.push(port);
        }
      }
      continue;
    }
    const cmd = /^(ENTRYPOINT|CMD)\s+(.+)$/i.exec(line);
    if (cmd?.[2] !== undefined) {
      command = cmd[2]
        .replace(/^\[|\]$/g, "")
        .replace(/"/g, "")
        .trim();
    }
  }
  return {
    services: [
      {
        name,
        kind: "dockerfile",
        sourceFile: filePath,
        ports: [...new Set(ports)].sort((a, b) => a - b),
        envKeys: [],
        urls: [],
        ...(image !== undefined ? { image } : {}),
        ...(command !== undefined ? { command } : {}),
      },
    ],
    resources: [],
    ports: [...new Set(ports)],
    topics: [],
    databases: [],
    warnings: [],
  };
}

function scanCompose(filePath: string, raw: string): InfraTopologyFragment {
  const { documents, warnings } = parseYamlDocuments(raw, filePath);
  const services: InfraService[] = [];
  const resources: InfraResource[] = [];
  const topics: string[] = [];
  const databases: string[] = [];
  for (const document of documents) {
    if (typeof document !== "object" || document === null) {
      continue;
    }
    const servicesBlock = (document as Record<string, unknown>).services;
    if (typeof servicesBlock !== "object" || servicesBlock === null) {
      continue;
    }
    for (const [name, definition] of Object.entries(
      servicesBlock as Record<string, unknown>,
    )) {
      const service =
        typeof definition === "object" && definition !== null
          ? (definition as Record<string, unknown>)
          : {};
      const ports = Array.isArray(service.ports)
        ? service.ports
            .map(parsePortMapping)
            .filter((port): port is number => port !== undefined)
        : [];
      const image =
        typeof service.image === "string" ? service.image : undefined;
      services.push({
        name,
        kind: "compose",
        sourceFile: filePath,
        ports: [...new Set(ports)],
        envKeys: envKeysOf(service.environment),
        urls: collectUrls(service),
        ...(image !== undefined ? { image } : {}),
      });
      if (image !== undefined && DATABASE_IMAGE_PATTERN.test(image)) {
        resources.push({ kind: "database", name, sourceFile: filePath });
        databases.push(name);
      }
      if (image !== undefined && QUEUE_IMAGE_PATTERN.test(image)) {
        resources.push({ kind: "queue", name, sourceFile: filePath });
        topics.push(name);
      }
    }
  }
  return {
    services,
    resources,
    ports: [...new Set(services.flatMap((service) => service.ports))].sort(
      (a, b) => a - b,
    ),
    topics,
    databases,
    warnings,
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function scanKubernetes(filePath: string, raw: string): InfraTopologyFragment {
  const { documents, warnings } = parseYamlDocuments(raw, filePath);
  const services: InfraService[] = [];
  const resources: InfraResource[] = [];
  const topics: string[] = [];
  const databases: string[] = [];
  for (const document of documents) {
    const record = asRecord(document);
    if (record === undefined) {
      continue;
    }
    const kind = typeof record.kind === "string" ? record.kind : "";
    const metadata = asRecord(record.metadata) ?? {};
    const name = typeof metadata.name === "string" ? metadata.name : undefined;
    if (name === undefined) {
      continue;
    }
    if (kind === "KafkaTopic") {
      const spec = asRecord(record.spec) ?? {};
      const topicName =
        typeof spec.topicName === "string" ? spec.topicName : name;
      resources.push({ kind: "topic", name: topicName, sourceFile: filePath });
      topics.push(topicName);
      continue;
    }
    if (
      ["Deployment", "StatefulSet", "DaemonSet", "CronJob", "Job"].includes(
        kind,
      )
    ) {
      const spec = asRecord(record.spec) ?? {};
      const template = asRecord(spec.template) ?? {};
      const podSpec = asRecord(template.spec) ?? {};
      const containers = Array.isArray(podSpec.containers)
        ? podSpec.containers
        : [];
      const ports: number[] = [];
      const envKeys: string[] = [];
      let image: string | undefined;
      for (const container of containers) {
        const containerRecord = asRecord(container) ?? {};
        if (image === undefined && typeof containerRecord.image === "string") {
          image = containerRecord.image;
        }
        if (Array.isArray(containerRecord.ports)) {
          for (const port of containerRecord.ports) {
            const portRecord = asRecord(port) ?? {};
            const value = toNumber(portRecord.containerPort);
            if (value !== undefined) {
              ports.push(value);
            }
          }
        }
        envKeys.push(...envKeysOf(containerRecord.env));
      }
      services.push({
        name,
        kind: "kubernetes",
        sourceFile: filePath,
        ports: [...new Set(ports)],
        envKeys: [...new Set(envKeys)],
        urls: collectUrls(record),
        ...(image !== undefined ? { image } : {}),
      });
      continue;
    }
    if (kind === "Service") {
      const spec = asRecord(record.spec) ?? {};
      const ports: number[] = [];
      if (Array.isArray(spec.ports)) {
        for (const port of spec.ports) {
          const portRecord = asRecord(port) ?? {};
          const value =
            toNumber(portRecord.port) ?? toNumber(portRecord.targetPort);
          if (value !== undefined) {
            ports.push(value);
          }
        }
      }
      services.push({
        name,
        kind: "kubernetes",
        sourceFile: filePath,
        ports: [...new Set(ports)],
        envKeys: [],
        urls: collectUrls(record),
      });
      continue;
    }
    if (kind === "Ingress") {
      services.push({
        name,
        kind: "kubernetes",
        sourceFile: filePath,
        ports: [],
        envKeys: [],
        urls: collectUrls(record),
      });
    }
  }
  return {
    services,
    resources,
    ports: [...new Set(services.flatMap((service) => service.ports))].sort(
      (a, b) => a - b,
    ),
    topics,
    databases,
    warnings,
  };
}

function classifyTerraformResource(type: string): InfraResourceKind {
  if (/(^|_)(db|rds|aurora|dynamodb|postgres|mysql|sql|database)/.test(type)) {
    return "database";
  }
  if (/(sqs|sns|kafka|queue|pubsub|topic)/.test(type)) {
    return type.includes("topic") || type.includes("sns") ? "topic" : "queue";
  }
  if (/(s3|bucket|gcs)/.test(type)) {
    return "bucket";
  }
  if (/(eks|ecs|gke|cluster|redis|elasticache)/.test(type)) {
    return "cluster";
  }
  return "resource";
}

function scanTerraform(filePath: string, raw: string): InfraTopologyFragment {
  const resources: InfraResource[] = [];
  const databases: string[] = [];
  const topics: string[] = [];
  const resourcePattern =
    /resource\s+"([A-Za-z0-9_-]+)"\s+"([A-Za-z0-9_.-]+)"\s*\{/g;
  for (const match of raw.matchAll(resourcePattern)) {
    const provider = match[1];
    const name = match[2];
    if (provider === undefined || name === undefined) {
      continue;
    }
    const kind = classifyTerraformResource(provider);
    resources.push({
      kind,
      name,
      provider,
      sourceFile: filePath,
    });
    if (kind === "database") {
      databases.push(name);
    }
    if (kind === "queue" || kind === "topic") {
      topics.push(name);
    }
  }
  const modulePattern = /module\s+"([A-Za-z0-9_.-]+)"\s*\{/g;
  for (const match of raw.matchAll(modulePattern)) {
    const name = match[1];
    if (name !== undefined) {
      resources.push({ kind: "module", name, sourceFile: filePath });
    }
  }
  return {
    services: [],
    resources,
    ports: [],
    topics,
    databases,
    warnings: [],
  };
}

function mergeFragments(
  fragments: readonly InfraTopologyFragment[],
): InfraTopologyFragment {
  return {
    services: fragments.flatMap((fragment) => fragment.services),
    resources: fragments.flatMap((fragment) => fragment.resources),
    ports: [...new Set(fragments.flatMap((fragment) => fragment.ports))].sort(
      (a, b) => a - b,
    ),
    topics: [...new Set(fragments.flatMap((fragment) => fragment.topics))],
    databases: [
      ...new Set(fragments.flatMap((fragment) => fragment.databases)),
    ],
    warnings: fragments.flatMap((fragment) => fragment.warnings),
  };
}

/**
 * Statically scan infrastructure manifests. Never executes `helm`,
 * `terraform`, `docker` or any other external binary, and never records
 * secret values (only structural names and env keys).
 */
export async function scanInfraFiles(
  repoRoot: string,
  files: readonly string[],
): Promise<InfraTopologyFragment> {
  const realRoot = realpathSync(resolve(repoRoot));
  const fragments: InfraTopologyFragment[] = [];
  for (const file of files) {
    let absolute: string;
    try {
      absolute = assertInsideRoot(
        realRoot,
        isAbsolute(file) ? file : join(realRoot, file),
      );
    } catch {
      continue;
    }
    if (!existsSync(absolute)) {
      continue;
    }
    const fileName = basename(absolute).toLowerCase();
    try {
      if (
        fileName.startsWith("dockerfile") ||
        fileName.endsWith(".dockerfile")
      ) {
        fragments.push(scanDockerfile(realRoot, absolute));
        continue;
      }
      const raw = await readFile(absolute, "utf8");
      if (
        /^docker-compose.*\.ya?ml$/.test(fileName) ||
        fileName === "compose.yaml" ||
        fileName === "compose.yml"
      ) {
        fragments.push(scanCompose(absolute, raw));
        continue;
      }
      if (fileName.endsWith(".tf")) {
        fragments.push(scanTerraform(absolute, raw));
        continue;
      }
      if (fileName.endsWith(".yaml") || fileName.endsWith(".yml")) {
        fragments.push(scanKubernetes(absolute, raw));
      }
    } catch (error) {
      fragments.push({
        services: [],
        resources: [],
        ports: [],
        topics: [],
        databases: [],
        warnings: [
          `${absolute}: failed to scan (${
            error instanceof Error ? error.message : String(error)
          })`,
        ],
      });
    }
  }
  return mergeFragments(fragments);
}
