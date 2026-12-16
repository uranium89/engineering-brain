import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, normalize, resolve, sep } from "node:path";

/** Thrown when a target path escapes every authorized root directory. */
export class PathContainmentError extends Error {
  readonly targetPath: string;
  readonly allowedRoots: readonly string[];

  constructor(
    targetPath: string,
    allowedRoots: readonly string[],
    message?: string,
  ) {
    super(
      message ??
        `Path "${targetPath}" is outside every allowed root (${allowedRoots.join(
          ", ",
        )})`,
    );
    this.name = "PathContainmentError";
    this.targetPath = targetPath;
    this.allowedRoots = allowedRoots;
  }
}

/**
 * Canonicalize a path even when it (or part of it) does not exist yet:
 * resolve the nearest existing ancestor with `realpathSync` and re-attach
 * the remaining segments. This defeats symlinked ancestors that point
 * outside a workspace root.
 */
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
  const real = realpathSync(current);
  return normalize([real, ...missingSegments].join(sep));
}

function isInside(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${sep}`);
}

/**
 * Validate that `targetPath` stays inside one of `allowedRoots` after
 * symlink resolution and `..` normalization.
 *
 * @returns the canonical absolute path.
 * @throws {PathContainmentError} when the path escapes every allowed root.
 */
export function assertPathInsideRoot(
  targetPath: string,
  allowedRoots: readonly string[],
): string {
  if (targetPath.trim() === "") {
    throw new PathContainmentError(targetPath, allowedRoots, "Path is empty");
  }
  if (allowedRoots.length === 0) {
    throw new PathContainmentError(
      targetPath,
      allowedRoots,
      "No allowed roots were provided",
    );
  }
  const candidate = canonicalize(targetPath);
  for (const root of allowedRoots) {
    const canonicalRoot = canonicalize(root);
    if (isInside(candidate, canonicalRoot)) {
      return candidate;
    }
  }
  throw new PathContainmentError(targetPath, allowedRoots);
}
