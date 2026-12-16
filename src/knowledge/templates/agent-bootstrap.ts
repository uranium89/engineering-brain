/** Delimited marker block injected into agent instruction files. */
export const AGENT_BOOTSTRAP_MARKER_START = "<!-- engineering-brain:start -->";
export const AGENT_BOOTSTRAP_MARKER_END = "<!-- engineering-brain:end -->";

/**
 * Concise, model-agnostic bootstrap instructions. Kept short on purpose so it
 * fits comfortably in every agent's context window.
 */
export const AGENT_BOOTSTRAP_CONTENT = `## Engineering Brain (MCP)

This repository is wired to the Engineering Brain MCP server.

1. Before editing code, call \`brain_triage\` with the task summary and the paths you expect to touch.
2. Follow the returned risk tier and gate sequence. Never skip a mandatory gate.
3. If a tool returns \`BLOCKED\`, fix the reported problem or request a scoped waiver with \`brain_waiver\` - never bypass it.
4. Prove your work with tests/builds, then run the verification gate. Only claim completion when it passes.
`;

export const AGENT_BOOTSTRAP_BLOCK = `${AGENT_BOOTSTRAP_MARKER_START}
${AGENT_BOOTSTRAP_CONTENT}${AGENT_BOOTSTRAP_MARKER_END}`;
