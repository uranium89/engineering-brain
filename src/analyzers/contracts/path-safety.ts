import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, normalize, resolve, sep } from "node:path";

function canonicalize(targetPath: string): string {
  let current = resolve(targetPath);
  const missingSegments: string[] = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    missingSegments.unshift(basename(current));
    current = parent;
  }
  return normalize([realpathSync(current), ...missingSegments].join(sep));
}

/** Contained path resolution for analyzer file access (no storage import). */
export function assertAnalyzerPathInsideRoot(
  root: string,
  candidate: string,
): string {
  const realRoot = canonicalize(root);
  const real = canonicalize(candidate);
  const inside = (path: string): boolean =>
    path === realRoot || path.startsWith(`${realRoot}${sep}`);
  if (!inside(real)) {
    throw new Error(`Path escapes workspace root: ${candidate}`);
  }
  return real;
}
