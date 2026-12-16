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

/** Go extractor: package imports plus exported (capitalized) declarations. */
export const goExtractor: LanguageExtractor<Parser.Tree> = {
  language: "go",
  extensions: [".go"],
  extract({ filePath, tree }) {
    const root = tree.rootNode;
    const symbols: ExtractedSymbol[] = [];
    const edges: ReturnType<typeof importEdge>[] = [];

    for (const node of descendants(root)) {
      switch (node.type) {
        case "import_spec": {
          const path = node.childForFieldName("path");
          if (path !== null) {
            edges.push(importEdge(filePath, path.text));
          }
          break;
        }
        case "function_declaration":
        case "method_declaration": {
          const name = nameOfField(node);
          if (name !== undefined) {
            symbols.push({
              name,
              kind: "function",
              exported: /^[A-Z]/.test(name),
              line: node.startPosition.row + 1,
              signature: firstLine(node.text),
            });
          }
          break;
        }
        case "type_spec": {
          const name = nameOfField(node);
          if (name === undefined) {
            break;
          }
          const kind = node.namedChildren.some(
            (child) => child.type === "struct_type",
          )
            ? "struct"
            : node.namedChildren.some(
                  (child) => child.type === "interface_type",
                )
              ? "interface"
              : "type";
          symbols.push({
            name,
            kind,
            exported: /^[A-Z]/.test(name),
            line: node.startPosition.row + 1,
            signature: firstLine(node.text),
          });
          break;
        }
        default:
          break;
      }
    }

    return { symbols, edges, parseWarnings: syntaxWarnings(root, filePath) };
  },
};
