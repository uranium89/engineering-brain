import type Parser from "web-tree-sitter";
import type { ExtractedEdge } from "../../domain/architecture/graph-types.js";

export type SyntaxNode = Parser.SyntaxNode;

/** Depth-first traversal over named children (including the node itself). */
export function* descendants(node: SyntaxNode): Generator<SyntaxNode> {
  yield node;
  for (const child of node.namedChildren) {
    yield* descendants(child);
  }
}

/** First line of a node's text, trimmed and truncated for a compact signature. */
export function firstLine(text: string, max = 160): string {
  const line = text.split("\n")[0]?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Strip surrounding quotes/backticks from a literal. */
export function unquote(text: string): string {
  return text.replace(/^["'`]/, "").replace(/["'`]$/, "");
}

export function nameOfField(
  node: SyntaxNode,
  field = "name",
): string | undefined {
  return node.childForFieldName(field)?.text;
}

export function hasAncestorOfType(
  node: SyntaxNode,
  types: ReadonlySet<string>,
): boolean {
  let current = node.parent;
  while (current !== null) {
    if (types.has(current.type)) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

export function hasModifier(node: SyntaxNode, modifier: string): boolean {
  const modifiers = node.namedChildren.find(
    (child) => child.type === "modifiers",
  );
  if (modifiers === undefined) {
    return false;
  }
  return modifiers.text.split(/\s+/).includes(modifier);
}

/** Resolve `./relative` import specifiers against the importing file. */
export function resolveRelativeImport(
  fromFile: string,
  rawTarget: string,
): string | undefined {
  if (!rawTarget.startsWith(".")) {
    return undefined;
  }
  const segments = fromFile.split("/");
  segments.pop();
  for (const segment of rawTarget.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join("/");
}

export function importEdge(
  fromFile: string,
  rawTarget: string,
  edgeKind: ExtractedEdge["edgeKind"] = "import",
): ExtractedEdge {
  const target = unquote(rawTarget.trim());
  const resolved = resolveRelativeImport(fromFile, target);
  return {
    fromFile,
    rawTarget: target,
    edgeKind,
    ...(resolved !== undefined ? { resolvedTarget: resolved } : {}),
  };
}

/** Record a syntax warning once per file when the tree contains errors. */
export function syntaxWarnings(
  rootNode: SyntaxNode,
  filePath: string,
): string[] {
  return rootNode.hasError
    ? [`${filePath}: recovered from syntax errors; extraction may be partial`]
    : [];
}
