/**
 * Unified polyglot graph model shared by every language extractor.
 *
 * Pure domain: no Node built-ins and no parser library types leak in here.
 * Tree-sitter trees are passed through the generic `Tree` parameter.
 */

export type LanguageId =
  "typescript" | "javascript" | "go" | "python" | "rust" | "java" | "csharp";

export type SymbolKind =
  "function" | "class" | "interface" | "struct" | "type" | "endpoint";

export type EdgeKind = "import" | "rpc_call" | "event_pub" | "event_sub";

export interface ExtractedSymbol {
  name: string;
  kind: SymbolKind;
  exported: boolean;
  line: number;
  signature: string;
}

export interface ExtractedEdge {
  fromFile: string;
  rawTarget: string;
  resolvedTarget?: string;
  edgeKind: EdgeKind;
}

export interface ExtractionResult {
  symbols: ExtractedSymbol[];
  edges: ExtractedEdge[];
  /** Non-fatal issues, e.g. recovered syntax errors in half-written files. */
  parseWarnings: string[];
}

export interface ExtractionInput<Tree> {
  source: string;
  filePath: string;
  tree: Tree;
}

/** Uniform extractor contract implemented by every language analyzer. */
export interface LanguageExtractor<Tree = unknown> {
  language: LanguageId;
  extensions: readonly string[];
  extract(input: ExtractionInput<Tree>): ExtractionResult;
}
