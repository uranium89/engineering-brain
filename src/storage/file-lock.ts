import { open, readFile, stat, unlink } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

/** Default age after which a lock file is considered abandoned. */
export const DEFAULT_STALE_LOCK_TTL_MS = 30_000;

interface LockFileContent {
  pid: number;
  createdAt: string;
}

/** Thrown when a lock could not be acquired before the timeout. */
export class FileLockTimeoutError extends Error {
  readonly lockPath: string;
  readonly timeoutMs: number;

  constructor(lockPath: string, timeoutMs: number) {
    super(`Timed out after ${timeoutMs}ms waiting for lock "${lockPath}"`);
    this.name = "FileLockTimeoutError";
    this.lockPath = lockPath;
    this.timeoutMs = timeoutMs;
  }
}

async function readLock(lockPath: string): Promise<LockFileContent | null> {
  try {
    const raw = await readFile(lockPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as LockFileContent).pid === "number" &&
      typeof (parsed as LockFileContent).createdAt === "string"
    ) {
      return parsed as LockFileContent;
    }
    return null;
  } catch {
    return null;
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function isStale(lockPath: string, staleTtlMs: number): Promise<boolean> {
  const lock = await readLock(lockPath);
  if (lock === null) {
    // Unreadable/corrupt lock file: treat as stale only once it is old enough.
    try {
      const { mtimeMs } = await stat(lockPath);
      return Date.now() - mtimeMs > staleTtlMs;
    } catch {
      return true;
    }
  }
  const age = Date.now() - Date.parse(lock.createdAt);
  if (Number.isFinite(age) && age > staleTtlMs) {
    return true;
  }
  return !isProcessAlive(lock.pid);
}

async function acquireLock(
  lockPath: string,
  timeoutMs: number,
  staleTtlMs: number,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      // O_CREAT | O_EXCL: atomic exclusive creation.
      const handle = await open(lockPath, "wx");
      try {
        const content: LockFileContent = {
          pid: process.pid,
          createdAt: new Date().toISOString(),
        };
        await handle.writeFile(JSON.stringify(content));
      } finally {
        await handle.close();
      }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      if (await isStale(lockPath, staleTtlMs)) {
        await unlink(lockPath).catch(() => undefined);
        continue;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        throw new FileLockTimeoutError(lockPath, timeoutMs);
      }
      await delay(10 + Math.random() * 20);
    }
  }
}

/**
 * Run `fn` while holding an exclusive cross-process advisory lock backed by
 * an `O_CREAT | O_EXCL` lock file. Stale locks (dead pid or older than the
 * TTL) are reclaimed. The lock is always released in `finally`.
 */
export async function withFileLock<T>(
  lockPath: string,
  timeoutMs: number,
  fn: () => Promise<T> | T,
  options: { staleTtlMs?: number } = {},
): Promise<T> {
  const staleTtlMs = options.staleTtlMs ?? DEFAULT_STALE_LOCK_TTL_MS;
  await acquireLock(lockPath, timeoutMs, staleTtlMs);
  try {
    return await fn();
  } finally {
    await unlink(lockPath).catch(() => undefined);
  }
}
