import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileLockTimeoutError,
  withFileLock,
} from "../../src/storage/file-lock.js";

const cleanup: string[] = [];

function makeLockDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "eb-lock-"));
  cleanup.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("withFileLock", () => {
  it("serializes concurrent async writers", async () => {
    const dir = makeLockDir();
    const lockPath = join(dir, "adaptive.lock");
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];

    await Promise.all(
      ["a", "b", "c", "d"].map((name) =>
        withFileLock(lockPath, 5_000, async () => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          order.push(`start-${name}`);
          await delay(15);
          order.push(`end-${name}`);
          active -= 1;
        }),
      ),
    );

    expect(maxActive).toBe(1);
    for (let i = 0; i < order.length; i += 2) {
      const start = order[i];
      const end = order[i + 1];
      expect(start?.startsWith("start-")).toBe(true);
      expect(end).toBe(start?.replace("start-", "end-"));
    }
  });

  it("returns the callback result and releases the lock", async () => {
    const dir = makeLockDir();
    const lockPath = join(dir, "value.lock");
    const value = await withFileLock(lockPath, 1_000, () => 42);
    expect(value).toBe(42);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("releases the lock when the callback throws", async () => {
    const dir = makeLockDir();
    const lockPath = join(dir, "throw.lock");
    await expect(
      withFileLock(lockPath, 1_000, () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(existsSync(lockPath)).toBe(false);
    await expect(withFileLock(lockPath, 1_000, () => "ok")).resolves.toBe("ok");
  });

  it("reclaims a stale lock from a dead process", async () => {
    const dir = makeLockDir();
    const lockPath = join(dir, "stale.lock");
    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: 2_147_483_646,
        createdAt: new Date(Date.now() - 3_600_000).toISOString(),
      }),
    );
    await expect(
      withFileLock(lockPath, 1_000, () => "recovered"),
    ).resolves.toBe("recovered");
  });

  it("times out on a fresh lock held by a live process", async () => {
    const dir = makeLockDir();
    const lockPath = join(dir, "busy.lock");
    writeFileSync(
      lockPath,
      JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }),
    );
    await expect(withFileLock(lockPath, 50, () => "never")).rejects.toThrow(
      FileLockTimeoutError,
    );
  });
});
