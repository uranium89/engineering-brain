import { PLAYBOOK_CATALOG, type Playbook } from "./playbooks/catalog.js";

export interface PlaybookMatchOptions {
  tags?: string[];
  limit?: number;
}

function tokenize(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .map((token) => token.trim())
        .filter((token) => token.length >= 2),
    ),
  ];
}

function scorePlaybook(
  playbook: Playbook,
  tokens: readonly string[],
  tags: readonly string[],
): number {
  let score = 0;
  for (const tag of tags) {
    if (playbook.tags.includes(tag.toLowerCase())) {
      score += 4;
    }
  }
  for (const token of tokens) {
    if (playbook.tags.includes(token)) {
      score += 3;
    }
    if (playbook.id.includes(token)) {
      score += 3;
    }
    if (playbook.title.toLowerCase().includes(token)) {
      score += 2;
    }
    if (
      playbook.problemDomains.some((domain) =>
        domain.toLowerCase().includes(token),
      )
    ) {
      score += 2;
    }
    if (playbook.summary.toLowerCase().includes(token)) {
      score += 1;
    }
  }
  return score;
}

/**
 * Deterministic keyword/tag matching over the built-in catalog: highest
 * score first, ties broken by catalog id.
 */
export function matchPlaybooks(
  query: string,
  options: PlaybookMatchOptions = {},
): Playbook[] {
  const tokens = tokenize(query);
  const tags = options.tags ?? [];
  if (tokens.length === 0 && tags.length === 0) {
    return [...PLAYBOOK_CATALOG];
  }
  const scored = PLAYBOOK_CATALOG.map((playbook) => ({
    playbook,
    score: scorePlaybook(playbook, tokens, tags),
  }))
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) => b.score - a.score || a.playbook.id.localeCompare(b.playbook.id),
    );
  const limit = options.limit ?? scored.length;
  return scored.slice(0, limit).map((entry) => entry.playbook);
}

export function listPlaybooks(): Playbook[] {
  return [...PLAYBOOK_CATALOG];
}
