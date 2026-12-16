import { createRequire } from "node:module";
import { dirname, extname, join } from "node:path";
import Parser from "web-tree-sitter";

/** Extension -> packaged grammar name (`tree-sitter-wasms`). */
const EXTENSION_TO_GRAMMAR: Readonly<Record<string, string>> = {
  ".go": "go",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".py": "python",
  ".rs": "rust",
  ".java": "java",
  ".cs": "c_sharp",
};

/** Grammars shipped with the package (by file extension). */
export function supportedExtensions(): string[] {
  return Object.keys(EXTENSION_TO_GRAMMAR);
}

/** Absolute path of a packaged grammar `.wasm` asset. */
export function resolveGrammarWasmPath(grammarName: string): string {
  const require = createRequire(import.meta.url);
  const wasmDirectory = join(
    dirname(require.resolve("tree-sitter-wasms/package.json")),
    "out",
  );
  return join(wasmDirectory, `tree-sitter-${grammarName}.wasm`);
}

/**
 * Lazily initializes the `web-tree-sitter` WASM runtime once per process and
 * caches loaded `Language` instances per grammar. No C++ toolchain needed.
 */
export class GrammarLoader {
  private initPromise: Promise<void> | undefined;
  private readonly languages = new Map<
    string,
    Promise<Parser.Language | undefined>
  >();

  async init(): Promise<void> {
    this.initPromise ??= Parser.init();
    return this.initPromise;
  }

  grammarForFile(filePath: string): string | undefined {
    return EXTENSION_TO_GRAMMAR[extname(filePath).toLowerCase()];
  }

  async loadLanguageForFile(
    filePath: string,
  ): Promise<Parser.Language | undefined> {
    const grammar = this.grammarForFile(filePath);
    if (grammar === undefined) {
      return undefined;
    }
    await this.init();
    let pending = this.languages.get(grammar);
    if (pending === undefined) {
      pending = Parser.Language.load(resolveGrammarWasmPath(grammar)).catch(
        () => undefined,
      );
      this.languages.set(grammar, pending);
    }
    return pending;
  }

  async createParserForFile(filePath: string): Promise<Parser | undefined> {
    const language = await this.loadLanguageForFile(filePath);
    if (language === undefined) {
      return undefined;
    }
    const parser = new Parser();
    parser.setLanguage(language);
    return parser;
  }
}
