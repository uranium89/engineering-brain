import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { registerGracefulShutdown } from "../../src/mcp/server.js";

function setup() {
  const server = { close: vi.fn().mockResolvedValue(undefined) };
  const closeStore = vi.fn();
  const exit = vi.fn();
  const stderr = vi.fn();
  const signals = new EventEmitter();
  const stdin = new EventEmitter();
  const shutdown = registerGracefulShutdown(
    { server, closeStore, exit, stderr },
    { signals, stdin },
  );
  return { server, closeStore, exit, stderr, signals, stdin, shutdown };
}

describe("registerGracefulShutdown", () => {
  it("closes the MCP server and the store once on SIGTERM, then exits 0", async () => {
    const { server, closeStore, exit, signals, shutdown } = setup();
    signals.emit("SIGTERM");
    await shutdown();
    expect(server.close).toHaveBeenCalledTimes(1);
    expect(closeStore).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("is idempotent across repeated signals and stdin EOF", async () => {
    const { server, closeStore, exit, signals, stdin, shutdown } = setup();
    signals.emit("SIGINT");
    stdin.emit("end");
    stdin.emit("close");
    signals.emit("SIGTERM");
    await shutdown();
    expect(server.close).toHaveBeenCalledTimes(1);
    expect(closeStore).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("exits 0 and reports to stderr when closing fails", async () => {
    const server = { close: vi.fn().mockRejectedValue(new Error("boom")) };
    const closeStore = vi.fn(() => {
      throw new Error("store boom");
    });
    const exit = vi.fn();
    const stderr = vi.fn();
    const signals = new EventEmitter();
    const stdin = new EventEmitter();
    const shutdown = registerGracefulShutdown(
      { server, closeStore, exit, stderr },
      { signals, stdin },
    );
    signals.emit("SIGTERM");
    await shutdown();
    expect(exit).toHaveBeenCalledWith(0);
    expect(stderr).toHaveBeenCalledTimes(2);
    expect(stderr.mock.calls[0]?.[0]).toContain("boom");
    expect(stderr.mock.calls[1]?.[0]).toContain("store boom");
  });
});
