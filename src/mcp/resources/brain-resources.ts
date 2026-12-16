import {
  type McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  getPlaybookById,
  PLAYBOOK_CATALOG,
  type Playbook,
} from "../../knowledge/playbooks/catalog.js";
import type { MemoryService } from "../../services/memory-service.js";
import type { TopologyService } from "../../services/topology-service.js";

const WORKSPACE_SECTIONS = ["invariants", "adrs", "topology"] as const;
type WorkspaceSection = (typeof WORKSPACE_SECTIONS)[number];

export interface BrainResourcesDeps {
  memoryService: MemoryService;
  topologyService: TopologyService;
}

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function jsonContent(
  uri: URL,
  payload: unknown,
): {
  contents: Array<{ uri: string; mimeType: string; text: string }>;
} {
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function playbookMarkdown(playbook: Playbook): string {
  const bullets = (items: readonly string[]): string =>
    items.map((item) => `- ${item}`).join("\n");
  return `# ${playbook.title}

${playbook.summary}

**Tags:** ${playbook.tags.join(", ")}

## When to use
${bullets(playbook.whenToUse)}

## Invariants
${bullets(playbook.invariants)}

## Trade-offs
${bullets(playbook.tradeoffs)}

## Failure modes
${bullets(playbook.failureModes)}

## Anti-patterns
${bullets(playbook.antiPatterns)}

## Decision checklist
${bullets(playbook.decisionChecklist)}

## Related patterns
${bullets(playbook.relatedPatterns)}
`;
}

/** Register read-only MCP resources: workspace state and built-in playbooks. */
export function registerBrainResources(
  server: McpServer,
  deps: BrainResourcesDeps,
): void {
  const workspaceTemplate = new ResourceTemplate(
    "brain://workspace/{section}",
    {
      list: async () => ({
        resources: WORKSPACE_SECTIONS.map((section) => ({
          uri: `brain://workspace/${section}`,
          name: `workspace ${section}`,
          mimeType: "application/json",
          description: `Active ${section} from the engineering brain`,
        })),
      }),
      complete: {
        section: (value: string) =>
          WORKSPACE_SECTIONS.filter((section) => section.startsWith(value)),
      },
    },
  );

  server.registerResource(
    "workspace",
    workspaceTemplate,
    {
      title: "Engineering Brain workspace state",
      description:
        "Active invariants, ADRs and condensed topology for the current workspace.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const section = single(variables.section) as WorkspaceSection;
      if (!WORKSPACE_SECTIONS.includes(section)) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Unknown workspace resource section: ${section}`,
        );
      }
      if (section === "invariants") {
        const invariants = await deps.memoryService.list({
          kind: "invariant",
          status: "active",
        });
        const lessons = await deps.memoryService.list({
          kind: "lesson",
          status: "active",
        });
        return jsonContent(uri, {
          invariants: invariants.map((entry) => ({
            id: entry.id,
            title: entry.title,
            tags: entry.tags,
          })),
          lessons: lessons.map((entry) => ({
            id: entry.id,
            title: entry.title,
            tags: entry.tags,
          })),
        });
      }
      if (section === "adrs") {
        const adrs = await deps.memoryService.list({
          kind: "adr",
          status: "active",
        });
        return jsonContent(uri, {
          adrs: adrs.map((entry) => ({
            id: entry.id,
            title: entry.title,
            createdAt: entry.createdAt,
            referencedPaths: entry.referencedPaths,
          })),
        });
      }
      const overview = await deps.topologyService.query({
        action: "overview",
      });
      return jsonContent(uri, {
        workspace: overview.workspace,
        infra: overview.infra,
        topologyConfig: overview.topologyConfig,
      });
    },
  );

  const playbookTemplate = new ResourceTemplate("brain://playbooks/{slug}", {
    list: async () => ({
      resources: PLAYBOOK_CATALOG.map((playbook) => ({
        uri: `brain://playbooks/${playbook.id}`,
        name: playbook.title,
        mimeType: "text/markdown",
        description: playbook.summary,
      })),
    }),
    complete: {
      slug: (value: string) =>
        PLAYBOOK_CATALOG.map((playbook) => playbook.id).filter((id) =>
          id.startsWith(value),
        ),
    },
  });

  server.registerResource(
    "playbook",
    playbookTemplate,
    {
      title: "Built-in distributed systems playbook",
      description:
        "Full Markdown of a built-in playbook (outbox, saga, idempotency, sharding, locks, expand-contract).",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      const slug = single(variables.slug);
      const playbook = getPlaybookById(slug);
      if (playbook === undefined) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Unknown playbook: ${slug}`,
        );
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: playbookMarkdown(playbook),
          },
        ],
      };
    },
  );
}
