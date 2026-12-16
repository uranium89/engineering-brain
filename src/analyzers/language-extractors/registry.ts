import { SimpleExtractorRegistry } from "../ast-indexer.js";
import { goExtractor } from "./go.js";
import { csharpExtractor, javaExtractor } from "./jvm-dotnet.js";
import { pythonExtractor } from "./python.js";
import { rustExtractor } from "./rust.js";
import { createTypescriptExtractor } from "./typescript.js";

/** Registry containing every built-in polyglot extractor. */
export function createDefaultExtractorRegistry(): SimpleExtractorRegistry {
  return new SimpleExtractorRegistry([
    createTypescriptExtractor("typescript", [".ts", ".mts", ".cts", ".tsx"]),
    createTypescriptExtractor("javascript", [".js", ".jsx", ".mjs", ".cjs"]),
    goExtractor,
    pythonExtractor,
    rustExtractor,
    javaExtractor,
    csharpExtractor,
  ]);
}
