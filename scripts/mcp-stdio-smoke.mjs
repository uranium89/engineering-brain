#!/usr/bin/env node
/**
 * MCP stdio smoke test: boots the compiled CLI, performs the JSON-RPC
 * `initialize` handshake and asserts the server answers cleanly on stdout.
 */
import { spawn } from "node:child_process";

const TIMEOUT_MS = 20_000;
const child = spawn(process.execPath, ["dist/src/cli/index.js", "serve"], {
  stdio: ["pipe", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
const timer = setTimeout(() => {
  console.error(`MCP stdio smoke test timed out after ${TIMEOUT_MS}ms`);
  console.error(stderr);
  child.kill("SIGKILL");
  process.exit(1);
}, TIMEOUT_MS);

function finish(code, message) {
  clearTimeout(timer);
  child.stdin.end();
  child.kill("SIGTERM");
  if (code === 0) {
    console.log(message);
  } else {
    console.error(message);
    console.error(stderr);
  }
  process.exit(code);
}

child.stdout.on("data", (chunk) => {
  stdout += chunk.toString();
  if (stdout.includes('"serverInfo"')) {
    const parsed = JSON.parse(stdout.trim().split("\n")[0]);
    if (parsed?.result?.serverInfo?.name !== "engineering-brain") {
      finish(1, "MCP initialize response had an unexpected serverInfo");
      return;
    }
    finish(0, "MCP stdio initialize handshake OK");
  }
});

child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});

child.on("error", (error) => {
  finish(1, `Failed to spawn MCP server: ${error.message}`);
});

child.on("exit", (code) => {
  if (code !== 0 && code !== null) {
    finish(1, `MCP server exited early with code ${code}`);
  }
});

child.stdin.write(
  `${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "ci-smoke", version: "1.0.0" },
    },
  })}\n`,
);
