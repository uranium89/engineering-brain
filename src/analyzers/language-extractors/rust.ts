import type Parser from "web-tree-sitter";
import type {
  ExtractedSymbol,
  LanguageExtractor,
} from "../../domain/architecture/graph-types.js";
import {
  descendants,
  firstLine,
  importEdge,
  nameOfField,
  syntaxWarnings,
} from "./helpers.js";

function isPublic(node: Parser.SyntaxNode): boolean {
  return node.namedChildren.some(
    (child) =>
      child.type === "visibility_modifier" && child.text.startsWith("pub"),
  );
}

/** Rust extractor: `use`/`mod` plus `pub` items. */
export const rustExtractor: LanguageExtractor<Parser.Tree> = {
  language: "rust",
  extensions: [".rs"],
  extract({ filePath, tree }) {
    const root = tree.rootNode;
    const symbols: ExtractedSymbol[] = [];
    const edges: ReturnType<typeof importEdge>[] = [];

    for (const node of descendants(root)) {
      switch (node.type) {
        case "use_declaration": {
          const argument = node.childForFieldName("argument");
          if (argument === null) {
            break;
          }
          if (argument.type === "scoped_use_list") {
            const base = argument.childForFieldName("path")?.text ?? "";
            const list = argument.childForFieldName("list");
            for (const item of list?.namedChildren ?? []) {
              edges.push(importEdge(filePath, `${base}::${item.text}`));
            }
          } else if (argument.type === "use_list") {
            for (const item of argument.namedChildren) {
              edges.push(importEdge(filePath, item.text));
            }
          } else {
            edges.push(importEdge(filePath, argument.text));
          }
          break;
        }
        case "function_item": {
          const name = nameOfField(node);
          if (name !== undefined) {
            symbols.push({
              name,
              kind: "function",
              exported: isPublic(node),
              line: node.startPosition.row + 1,
              signature: firstLine(node.text),
            });
          }
          break;
        }
        case "struct_item":
        case "union_item": {
          const name = nameOfField(node);
          if (name !== undefined) {
            symbols.push({
              name,
              kind: "struct",
              exported: isPublic(node),
              line: node.startPosition.row + 1,
              signature: firstLine(node.text),
            });
          }
          break;
        }
        case "trait_item": {
          const name = nameOfField(node);
          if (name !== undefined) {
            symbols.push({
              name,
              kind: "interface",
              exported: isPublic(node),
              line: node.startPosition.row + 1,
              signature: firstLine(node.text),
            });
          }
          break;
        }
        case "enum_item":
        case "type_item":
        case "mod_item": {
          const name = nameOfField(node);
          if (name !== undefined) {
            symbols.push({
              name,
              kind: "type",
              exported: isPublic(node),
              line: node.startPosition.row + 1,
              signature: firstLine(node.text),
            });
          }
          break;
        }
        default:
          break;
      }
    }

    return { symbols, edges, parseWarnings: syntaxWarnings(root, filePath) };
  },
};
