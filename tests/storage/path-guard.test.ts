import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertPathInsideRoot,
  PathContainmentError,
} from "../../src/storage/path-guard.js";

const cleanup: string[] = [];

function makeTempDir(prefix = "eb-pg-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("assertPathInsideRoot", () => {
  it("accepts an existing nested path inside the root", () => {
    const root = makeTempDir();
    const nested = join(root, "a", "b");
    mkdirSync(nested, { recursive: true });
    const file = join(nested, "file.txt");
    writeFileSync(file, "hi");
    expect(assertPathInsideRoot(file, [root])).toBe(realpathSync(file));
  });

  it("accepts a non-existent nested file and returns its canonical path", () => {
    const root = makeTempDir();
    const target = join(root, "new", "dir", "file.txt");
    const result = assertPathInsideRoot(target, [root]);
    expect(result.startsWith(realpathSync(root))).toBe(true);
    expect(result.endsWith("file.txt")).toBe(true);
  });

  it("accepts the root itself", () => {
    const root = makeTempDir();
    expect(assertPathInsideRoot(root, [root])).toBe(realpathSync(root));
  });

  it("rejects `..` traversal escaping the root", () => {
    const root = makeTempDir();
    const outside = join(root, "..", "escape.txt");
    expect(() => assertPathInsideRoot(outside, [root])).toThrow(
      PathContainmentError,
    );
  });

  it("rejects an absolute path outside the root", () => {
    const root = makeTempDir();
    const other = makeTempDir();
    expect(() => assertPathInsideRoot(join(other, "x"), [root])).toThrow(
      PathContainmentError,
    );
  });

  it("rejects a symlink pointing outside the root", () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    const link = join(root, "link");
    symlinkSync(outside, link);
    expect(() => assertPathInsideRoot(join(link, "x"), [root])).toThrow(
      PathContainmentError,
    );
  });

  it("rejects a non-existent file under a symlinked ancestor escaping the root", () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    symlinkSync(outside, join(root, "linked"));
    expect(() =>
      assertPathInsideRoot(join(root, "linked", "brand-new.txt"), [root]),
    ).toThrow(PathContainmentError);
  });

  it("accepts the path when one of several roots contains it", () => {
    const rootA = makeTempDir();
    const rootB = makeTempDir();
    const file = join(rootB, "f.txt");
    writeFileSync(file, "x");
    expect(assertPathInsideRoot(file, [rootA, rootB])).toBe(realpathSync(file));
  });

  it("rejects empty roots and empty paths", () => {
    const root = makeTempDir();
    expect(() => assertPathInsideRoot(join(root, "a"), [])).toThrow(
      PathContainmentError,
    );
    expect(() => assertPathInsideRoot("", [root])).toThrow(
      PathContainmentError,
    );
  });
});
