import type Parser from "web-tree-sitter";
import type {
  ExtractedSymbol,
  LanguageExtractor,
  LanguageId,
} from "../../domain/architecture/graph-types.js";
import {
  descendants,
  firstLine,
  hasAncestorOfType,
  importEdge,
  nameOfField,
  type SyntaxNode,
  syntaxWarnings,
} from "./helpers.js";

const FUNCTION_ANCESTORS = new Set([
  "function_declaration",
  "generator_function_declaration",
  "function_expression",
  "arrow_function",
  "method_definition",
]);

const TYPE_ANCESTORS = new Set([
  "class_declaration",
  "abstract_class_declaration",
  "interface_declaration",
]);

const DECLARATION_KINDS: Readonly<Record<string, ExtractedSymbol["kind"]>> = {
  function_declaration: "function",
  generator_function_declaration: "function",
  class_declaration: "class",
  abstract_class_declaration: "class",
  interface_declaration: "interface",
  type_alias_declaration: "type",
  enum_declaration: "type",
  method_definition: "function",
  variable_declarator: "function",
};

function isTopLevelDeclaration(node: SyntaxNode): boolean {
  return (
    !hasAncestorOfType(node, FUNCTION_ANCESTORS) &&
    !hasAncestorOfType(node, TYPE_ANCESTORS)
  );
}

/** TypeScript/JavaScript extractor (ESM + CommonJS + TS declarations). */
export function createTypescriptExtractor(
  language: LanguageId,
  extensions: readonly string[],
): LanguageExtractor<Parser.Tree> {
  return {
    language,
    extensions,
    extract({ filePath, tree }) {
      const root = tree.rootNode;
      const symbols: ExtractedSymbol[] = [];
      const edges: ReturnType<typeof importEdge>[] = [];

      for (const node of descendants(root)) {
        switch (node.type) {
          case "import_statement": {
            const source = node.childForFieldName("source");
            if (source !== null) {
              edges.push(importEdge(filePath, source.text));
            }
            break;
          }
          case "call_expression": {
            const callee = node.childForFieldName("function");
            if (callee?.text !== "require") {
              break;
            }
            const args = node.childForFieldName("arguments");
            const first = args?.namedChildren[0];
            if (first !== undefined && first.type === "string") {
              edges.push(importEdge(filePath, first.text));
            }
            break;
          }
          default: {
            const kind = DECLARATION_KINDS[node.type];
            if (kind === undefined) {
              break;
            }
            if (node.type === "variable_declarator") {
              const isFunctionValue = node.namedChildren.some((child) =>
                ["arrow_function", "function", "function_expression"].includes(
                  child.type,
                ),
              );
              if (!isFunctionValue) {
                break;
              }
            }
            if (!isTopLevelDeclaration(node)) {
              break;
            }
            const name = nameOfField(node);
            if (name === undefined) {
              break;
            }
            symbols.push({
              name,
              kind,
              exported: hasAncestorOfType(node, new Set(["export_statement"])),
              line: node.startPosition.row + 1,
              signature: firstLine(node.text),
            });
          }
        }
      }

      return { symbols, edges, parseWarnings: syntaxWarnings(root, filePath) };
    },
  };
}
