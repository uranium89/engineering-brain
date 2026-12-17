import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

/** Environment variable overriding the global Engineering Brain directory. */
export const BRAIN_HOME_ENV = "ENGINEERING_BRAIN_HOME";

/** Default directory name under the user's home directory. */
export const DEFAULT_BRAIN_DIR_NAME = ".engineering-brain";

/**
 * Resolve the global Engineering Brain home directory (the place where
 * `workspaces.json`, the shared SQLite cache and global-tier memory live).
 *
 * `ENGINEERING_BRAIN_HOME` takes precedence when set. It must be an absolute
 * path and must not be the filesystem root, so a container volume mount can
 * never accidentally widen path containment to the whole filesystem.
 * When the variable is unset, `~/.engineering-brain` is used.
 *
 * @throws {Error} when the variable is empty, relative, or `/`.
 */
export function resolveBrainHomeDir(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const raw = env[BRAIN_HOME_ENV];
  if (raw === undefined) {
    return join(homedir(), DEFAULT_BRAIN_DIR_NAME);
  }
  const value = raw.trim();
  if (value === "") {
    throw new Error(
      `${BRAIN_HOME_ENV} must not be empty: unset it or provide an absolute directory`,
    );
  }
  if (!isAbsolute(value)) {
    throw new Error(
      `${BRAIN_HOME_ENV} must be an absolute path (got "${raw}")`,
    );
  }
  const resolved = resolve(value);
  if (resolved === resolve("/")) {
    throw new Error(
      `${BRAIN_HOME_ENV} must not be the filesystem root "/" (got "${raw}")`,
    );
  }
  return resolved;
}
