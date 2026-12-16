import type Parser from "web-tree-sitter";
import type {
  ExtractedSymbol,
  LanguageExtractor,
} from "../../domain/architecture/graph-types.js";
import {
  descendants,
  firstLine,
  hasModifier,
  importEdge,
  nameOfField,
  type SyntaxNode,
  syntaxWarnings,
} from "./helpers.js";

function hasPublicModifier(node: SyntaxNode): boolean {
  return (
    hasModifier(node, "public") ||
    node.children.some((child) => child.text === "public")
  );
}

function declarationSymbol(
  node: SyntaxNode,
  kind: ExtractedSymbol["kind"],
): ExtractedSymbol | undefined {
  const name = nameOfField(node);
  if (name === undefined) {
    return undefined;
  }
  return {
    name,
    kind,
    exported: hasPublicModifier(node),
    line: node.startPosition.row + 1,
    signature: firstLine(node.text),
  };
}

/** Java extractor: package imports plus public types and methods. */
export const javaExtractor: LanguageExtractor<Parser.Tree> = {
  language: "java",
  extensions: [".java"],
  extract({ filePath, tree }) {
    const root = tree.rootNode;
    const symbols: ExtractedSymbol[] = [];
    const edges: ReturnType<typeof importEdge>[] = [];

    for (const node of descendants(root)) {
      switch (node.type) {
        case "import_declaration": {
          const target = node.namedChildren.find(
            (child) =>
              child.type === "scoped_identifier" || child.type === "identifier",
          );
          if (target !== undefined) {
            edges.push(importEdge(filePath, target.text));
          }
          break;
        }
        case "class_declaration":
        case "record_declaration":
        case "enum_declaration": {
          const symbol = declarationSymbol(node, "class");
          if (symbol !== undefined) {
            symbols.push(symbol);
          }
          break;
        }
        case "interface_declaration": {
          const symbol = declarationSymbol(node, "interface");
          if (symbol !== undefined) {
            symbols.push(symbol);
          }
          break;
        }
        case "method_declaration":
        case "constructor_declaration": {
          const symbol = declarationSymbol(node, "function");
          if (symbol !== undefined) {
            symbols.push(symbol);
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

/** C# extractor: `using` directives plus public types and methods. */
export const csharpExtractor: LanguageExtractor<Parser.Tree> = {
  language: "csharp",
  extensions: [".cs"],
  extract({ filePath, tree }) {
    const root = tree.rootNode;
    const symbols: ExtractedSymbol[] = [];
    const edges: ReturnType<typeof importEdge>[] = [];

    for (const node of descendants(root)) {
      switch (node.type) {
        case "using_directive": {
          const target =
            node.namedChildren.find(
              (child) =>
                child.type === "qualified_name" ||
                child.type === "identifier" ||
                child.type === "name_equals_expression",
            ) ?? node.namedChildren[0];
          if (target !== undefined) {
            edges.push(importEdge(filePath, target.text));
          }
          break;
        }
        case "class_declaration":
        case "record_declaration": {
          const symbol = declarationSymbol(node, "class");
          if (symbol !== undefined) {
            symbols.push(symbol);
          }
          break;
        }
        case "interface_declaration": {
          const symbol = declarationSymbol(node, "interface");
          if (symbol !== undefined) {
            symbols.push(symbol);
          }
          break;
        }
        case "struct_declaration": {
          const symbol = declarationSymbol(node, "struct");
          if (symbol !== undefined) {
            symbols.push(symbol);
          }
          break;
        }
        case "enum_declaration": {
          const symbol = declarationSymbol(node, "type");
          if (symbol !== undefined) {
            symbols.push(symbol);
          }
          break;
        }
        case "method_declaration":
        case "constructor_declaration": {
          const symbol = declarationSymbol(node, "function");
          if (symbol !== undefined) {
            symbols.push(symbol);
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
