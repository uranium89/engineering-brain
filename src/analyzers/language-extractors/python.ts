import type Parser from "web-tree-sitter";
import type {
  ExtractedSymbol,
  LanguageExtractor,
} from "../../domain/architecture/graph-types.js";
import {
  descendants,
  firstLine,
  hasAncestorOfType,
  importEdge,
  nameOfField,
  syntaxWarnings,
} from "./helpers.js";

const NESTED_DECLARATIONS = new Set([
  "function_definition",
  "class_definition",
]);

/** Python extractor: `import` / `from ... import` plus top-level defs/classes. */
export const pythonExtractor: LanguageExtractor<Parser.Tree> = {
  language: "python",
  extensions: [".py"],
  extract({ filePath, tree }) {
    const root = tree.rootNode;
    const symbols: ExtractedSymbol[] = [];
    const edges: ReturnType<typeof importEdge>[] = [];

    for (const node of descendants(root)) {
      switch (node.type) {
        case "import_statement": {
          for (const child of node.namedChildren) {
            if (child.type === "dotted_name") {
              edges.push(importEdge(filePath, child.text));
            } else if (child.type === "aliased_import") {
              const target = child.childForFieldName("name");
              if (target !== null) {
                edges.push(importEdge(filePath, target.text));
              }
            }
          }
          break;
        }
        case "import_from_statement": {
          const module = node.childForFieldName("module_name");
          if (module !== null) {
            edges.push(importEdge(filePath, module.text));
          }
          break;
        }
        case "function_definition":
        case "class_definition": {
          if (hasAncestorOfType(node, NESTED_DECLARATIONS)) {
            break;
          }
          const name = nameOfField(node);
          if (name === undefined) {
            break;
          }
          symbols.push({
            name,
            kind: node.type === "class_definition" ? "class" : "function",
            exported: !name.startsWith("_"),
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
