#!/usr/bin/env node
/**
 * Hardened Docker MCP stdio smoke test.
 *
 * Runs the built image with a read-only root filesystem, dropped capabilities
 * and no privilege escalation, then performs a real JSON-RPC roundtrip:
 * `initialize` -> `notifications/initialized` -> `tools/list` -> `brain_triage`.
 * The workspace mount must stay writable: the server persists workflow
 * sessions under `<repo>/.engineering-brain/sessions`, which is impossible on a
 * read-only bind mount (a nested writable mount cannot be created over it).
 * Finally stdin is closed and the container must exit 0 (graceful WAL
 * checkpoint shutdown).
 *
 * Usage: node scripts/docker-mcp-smoke.mjs [image]
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TIMEOUT_MS = 180_000;
const image = process.argv[2] ?? "engineering-brain:local";
const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
const dataDir = mkdtempSync(join(tmpdir(), "eb-docker-data-"));

// Match the host identity so the mounted workspace/volume stay writable
// (GitHub runners are uid 1001, the image defaults to node/1000). This is the
// documented Linux UID/GID pattern; the non-root check of the image default
// user is asserted separately in CI.
const hostUid = process.getuid?.();
const userArgs =
  hostUid === undefined ? [] : ["--user", `${hostUid}:${process.getgid?.()}`];

const dockerArgs = [
  "run",
  "-i",
  "--rm",
  ...userArgs,
  "--read-only",
  "--tmpfs",
  "/tmp",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "-v",
  `${workspace}:/workspace`,
  "-v",
  `${dataDir}:/data/engineering-brain`,
  image,
  "serve",
];

const child = spawn("docker", dockerArgs, {
  stdio: ["pipe", "pipe", "pipe"],
});

let stdoutBuffer = "";
let stderr = "";
const pending = new Map();
const timer = setTimeout(() => {
  fail(`timed out after ${TIMEOUT_MS}ms`);
}, TIMEOUT_MS);

function cleanup() {
  rmSync(dataDir, { recursive: true, force: true });
}

function fail(message) {
  clearTimeout(timer);
  child.kill("SIGKILL");
  cleanup();
  console.error(`Docker MCP smoke test failed: ${message}`);
  if (stderr !== "") {
    console.error(stderr);
  }
  process.exit(1);
}

child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});

child.stdout.on("data", (chunk) => {
  stdoutBuffer += chunk.toString();
  let newline = stdoutBuffer.indexOf("\n");
  while (newline !== -1) {
    const line = stdoutBuffer.slice(0, newline).trim();
    stdoutBuffer = stdoutBuffer.slice(newline + 1);
    newline = stdoutBuffer.indexOf("\n");
    if (line === "") {
      continue;
    }
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      fail(`stdout is not a JSON-RPC frame: ${line.slice(0, 300)}`);
      return;
    }
    const resolve = pending.get(message.id);
    if (resolve !== undefined) {
      pending.delete(message.id);
      resolve(message);
    }
  }
});

function request(id, method, params) {
  const response = new Promise((resolve) => pending.set(id, resolve));
  child.stdin.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params === undefined ? {} : { params }),
    })}\n`,
  );
  return response;
}

function notify(method) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
}

function textOf(result) {
  const content = result?.content ?? [];
  const text = content.find((item) => item.type === "text")?.text;
  if (text === undefined) {
    fail("brain_triage returned no text content");
  }
  return text;
}

try {
  const initialize = await request(1, "initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "docker-smoke", version: "1.0.0" },
  });
  if (initialize.result?.serverInfo?.name !== "engineering-brain") {
    fail("initialize returned an unexpected serverInfo");
  }

  notify("notifications/initialized");

  const tools = await request(2, "tools/list");
  if (
    !(tools.result?.tools ?? []).some((tool) => tool.name === "brain_triage")
  ) {
    fail("tools/list did not expose brain_triage");
  }

  const triage = await request(3, "tools/call", {
    name: "brain_triage",
    arguments: {
      summary: "Fix typo in docs",
      touchedPaths: ["docs/architecture.md"],
    },
  });
  if (triage.error !== undefined || triage.result?.isError === true) {
    fail(`brain_triage failed: ${JSON.stringify(triage).slice(0, 500)}`);
  }
  const payload = JSON.parse(textOf(triage.result));
  if (payload.riskTier !== 0) {
    fail(`brain_triage returned riskTier ${payload.riskTier}, expected 0`);
  }

  child.stdin.end();
  const exitCode = await new Promise((resolve) => {
    child.on("exit", resolve);
  });
  clearTimeout(timer);
  if (exitCode !== 0) {
    fail(`container exited with ${exitCode} after stdin EOF`);
  }
  cleanup();
  console.log(
    "Docker MCP smoke test OK: hardened non-root stdio initialize/tools-list/brain_triage roundtrip, exit 0",
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
