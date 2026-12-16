import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WorkflowSession } from "../domain/workflow/state-machine.js";
import { withFileLock } from "../storage/file-lock.js";
import { assertPathInsideRoot } from "../storage/path-guard.js";

const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface SessionStoreOptions {
  now?: () => Date;
}

/**
 * Persists workflow sessions as JSON files under
 * `.engineering-brain/sessions/<sessionId>.json`, guarded by path containment
 * and a cross-process file lock.
 */
export class SessionStore {
  private readonly repoRoot: string;
  private readonly sessionsDir: string;
  private readonly lockPath: string;
  private readonly now: () => Date;

  constructor(repoRoot: string, options: SessionStoreOptions = {}) {
    this.repoRoot = repoRoot;
    this.sessionsDir = join(repoRoot, ".engineering-brain", "sessions");
    this.lockPath = join(this.sessionsDir, ".sessions.lock");
    this.now = options.now ?? (() => new Date());
  }

  private filePath(sessionId: string): string {
    if (!SESSION_ID_PATTERN.test(sessionId)) {
      throw new Error(
        `Invalid session id "${sessionId}": expected letters, digits, dots, dashes or underscores`,
      );
    }
    return assertPathInsideRoot(join(this.sessionsDir, `${sessionId}.json`), [
      this.repoRoot,
    ]);
  }

  async save(session: WorkflowSession): Promise<string> {
    const filePath = this.filePath(session.sessionId);
    await mkdir(this.sessionsDir, { recursive: true });
    await withFileLock(this.lockPath, 5_000, async () => {
      const payload = {
        ...session,
        updatedAt: this.now().toISOString(),
      };
      await writeFile(
        filePath,
        `${JSON.stringify(payload, null, 2)}\n`,
        "utf8",
      );
    });
    return filePath;
  }

  async load(sessionId: string): Promise<WorkflowSession | null> {
    const filePath = this.filePath(sessionId);
    try {
      const raw = await readFile(filePath, "utf8");
      return JSON.parse(raw) as WorkflowSession;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  async list(): Promise<WorkflowSession[]> {
    let files: string[];
    try {
      files = await readdir(this.sessionsDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
    const sessions: WorkflowSession[] = [];
    for (const file of files.filter((name) => name.endsWith(".json")).sort()) {
      const raw = await readFile(join(this.sessionsDir, file), "utf8");
      sessions.push(JSON.parse(raw) as WorkflowSession);
    }
    return sessions;
  }
}
