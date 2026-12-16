import { existsSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

/** Contained path resolution for analyzer file access (no storage import). */
export function assertAnalyzerPathInsideRoot(
  root: string,
  candidate: string,
): string {
  const realRoot = realpathSync(resolve(root));
  const absolute = resolve(candidate);
  const inside = (path: string): boolean =>
    path === realRoot || path.startsWith(`${realRoot}${sep}`);
  if (!inside(absolute)) {
    throw new Error(`Path escapes workspace root: ${candidate}`);
  }
  const real = existsSync(absolute) ? realpathSync(absolute) : absolute;
  if (!inside(real)) {
    throw new Error(`Symlink escapes workspace root: ${candidate}`);
  }
  return real;
}
