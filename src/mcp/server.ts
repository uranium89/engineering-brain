import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ArchitectService } from "../services/architect-service.js";
import { BoundaryService } from "../services/boundary-service.js";
import { CapacityService } from "../services/capacity-service.js";
import { ContractService } from "../services/contract-service.js";
import { FmeaService } from "../services/fmea-service.js";
import { GhBridge } from "../services/gh-bridge.js";
import { MemoryService } from "../services/memory-service.js";
import { SessionStore } from "../services/session-store.js";
import { SpecService } from "../services/spec-service.js";
import { TopologyService } from "../services/topology-service.js";
import { TriageService } from "../services/triage-service.js";
import { VerifyService } from "../services/verify-service.js";
import { WaiverService } from "../services/waiver-service.js";
import { MemoryRepository } from "../storage/memory-repo.js";
import { SqliteCacheStore } from "../storage/sqlite-store.js";
import { registerWorkflowPrompts } from "./prompts/workflow-prompts.js";
import { registerBrainResources } from "./resources/brain-resources.js";
import { registerArchitectTool } from "./tools/architect-tool.js";
import { registerBoundaryTool } from "./tools/boundary-tool.js";
import { registerCapacityTool } from "./tools/capacity-tool.js";
import { registerContractTool } from "./tools/contract-tool.js";
import { registerFmeaTool } from "./tools/fmea-tool.js";
import { registerMemoryTool } from "./tools/memory-tool.js";
import { registerSpecTool } from "./tools/spec-tool.js";
import { registerTopologyTool } from "./tools/topology-tool.js";
import { registerTriageTool } from "./tools/triage-tool.js";
import { registerVerifyTool } from "./tools/verify-tool.js";
import { registerWaiverTool } from "./tools/waiver-tool.js";

export const SERVER_NAME = "engineering-brain";
export const SERVER_VERSION = "0.1.0";

export interface BrainServerContext {
  triageService: TriageService;
  topologyService: TopologyService;
  boundaryService: BoundaryService;
  architectService: ArchitectService;
  fmeaService: FmeaService;
  capacityService: CapacityService;
  contractService: ContractService;
  specService: SpecService;
  verifyService: VerifyService;
  memoryService: MemoryService;
  waiverService: WaiverService;
}

export interface BrainRuntime {
  context: BrainServerContext;
  cacheStore: SqliteCacheStore;
  close(): void;
}

export interface BrainRuntimeOptions {
  repoRoot: string;
  cacheDbPath: string;
  globalRoot?: string;
  now?: () => Date;
}

/** Wire the services needed by the MCP server for one repository. */
export function createBrainRuntime(options: BrainRuntimeOptions): BrainRuntime {
  const now = options.now ?? (() => new Date());
  const cacheStore = new SqliteCacheStore();
  cacheStore.open(options.cacheDbPath);
  const repository = new MemoryRepository({
    repoRoot: options.repoRoot,
    cacheStore,
    now,
    ...(options.globalRoot !== undefined
      ? { globalRoot: options.globalRoot }
      : {}),
  });
  const sessionStore = new SessionStore(options.repoRoot, { now });
  const topologyService = new TopologyService({
    repoRoot: options.repoRoot,
    store: cacheStore,
    sessionStore,
  });
  const boundaryService = new BoundaryService({
    repoRoot: options.repoRoot,
    store: cacheStore,
    sessionStore,
  });
  const contractService = new ContractService({
    repoRoot: options.repoRoot,
    sessionStore,
    topologyService,
  });
  return {
    context: {
      triageService: new TriageService(sessionStore, repository, now),
      topologyService,
      boundaryService,
      architectService: new ArchitectService({
        repoRoot: options.repoRoot,
        memoryRepository: repository,
        sessionStore,
        cacheStore,
      }),
      fmeaService: new FmeaService({ sessionStore }),
      capacityService: new CapacityService({ sessionStore }),
      contractService,
      specService: new SpecService({
        repoRoot: options.repoRoot,
        cacheStore,
        sessionStore,
        ghBridge: new GhBridge(),
      }),
      verifyService: new VerifyService({
        repoRoot: options.repoRoot,
        sessionStore,
        cacheStore,
        boundaryService,
        contractService,
      }),
      memoryService: new MemoryService(repository, cacheStore, now),
      waiverService: new WaiverService(sessionStore, now),
    },
    cacheStore,
    close: () => cacheStore.close(),
  };
}

/** Create the MCP server and attach the brain tools. */
export function createBrainServer(context: BrainServerContext): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });
  registerTriageTool(server, context.triageService);
  registerTopologyTool(server, context.topologyService);
  registerBoundaryTool(server, context.boundaryService);
  registerArchitectTool(server, context.architectService);
  registerFmeaTool(server, context.fmeaService);
  registerCapacityTool(server, context.capacityService);
  registerContractTool(server, context.contractService);
  registerSpecTool(server, context.specService);
  registerVerifyTool(server, context.verifyService);
  registerMemoryTool(server, context.memoryService);
  registerWaiverTool(server, context.waiverService);
  registerBrainResources(server, {
    memoryService: context.memoryService,
    topologyService: context.topologyService,
  });
  registerWorkflowPrompts(server);
  return server;
}

/** Start serving MCP over stdio (stdout is reserved for protocol traffic). */
export async function startStdioServer(
  context: BrainServerContext,
): Promise<McpServer> {
  const server = createBrainServer(context);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`${SERVER_NAME} ${SERVER_VERSION} listening on stdio\n`);
  return server;
}

export interface GracefulShutdownOptions {
  /** MCP server to close (releases the stdio transport). */
  server: Pick<McpServer, "close">;
  /** Idempotent store closer (checkpoints the SQLite WAL and releases it). */
  closeStore: () => void;
  /** Injectable process exit for tests. Defaults to `process.exit`. */
  exit?: (code: number) => void;
  /** Injectable stderr sink for lifecycle logs. */
  stderr?: (text: string) => void;
}

/** Minimal event source shared by `process`, `stdin` and test doubles. */
export interface ShutdownEventSource {
  on(event: string, listener: () => void): unknown;
}

export interface GracefulShutdownSources {
  /** Defaults to `process.stdin`. */
  stdin?: ShutdownEventSource;
  /** Defaults to `process`. */
  signals?: ShutdownEventSource;
}

/**
 * Close the MCP server and the SQLite cache exactly once on `SIGINT`,
 * `SIGTERM` or stdin EOF (container stop / client disconnect), then exit `0`.
 * Lifecycle logs go strictly to stderr so stdout stays a clean JSON-RPC
 * channel.
 */
export function registerGracefulShutdown(
  options: GracefulShutdownOptions,
  sources: GracefulShutdownSources = {},
): () => Promise<void> {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const stderr =
    options.stderr ?? ((text: string) => process.stderr.write(text));
  const stdin = sources.stdin ?? process.stdin;
  const signals = sources.signals ?? process;
  let inFlight: Promise<void> | undefined;

  const shutdown = (): Promise<void> => {
    if (inFlight !== undefined) {
      return inFlight;
    }
    inFlight = (async () => {
      try {
        await options.server.close();
      } catch (error) {
        stderr(
          `${SERVER_NAME} shutdown: MCP server close failed: ${
            error instanceof Error ? error.message : String(error)
          }\n`,
        );
      }
      try {
        options.closeStore();
      } catch (error) {
        stderr(
          `${SERVER_NAME} shutdown: SQLite cache close failed: ${
            error instanceof Error ? error.message : String(error)
          }\n`,
        );
      }
      exit(0);
    })();
    return inFlight;
  };

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    signals.on(signal, () => {
      void shutdown();
    });
  }
  stdin.on("end", () => {
    void shutdown();
  });
  stdin.on("close", () => {
    void shutdown();
  });
  return shutdown;
}
