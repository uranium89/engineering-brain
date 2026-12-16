import {
  type CapacityWarning,
  calculateFanoutTailLatency,
  calculateQueueOutageLag,
  calculateWorkloadCapacity,
  type FanoutTailLatencyInput,
  type FanoutTailLatencyResult,
  type QueueOutageInput,
  type QueueOutageResult,
  type WorkloadCapacityInput,
  type WorkloadCapacityResult,
} from "../domain/distributed/capacity-math.js";
import { appendSessionNote } from "../domain/workflow/state-machine.js";
import type { SessionStore } from "./session-store.js";

export interface CapacityRequest {
  workload?: WorkloadCapacityInput;
  fanout?: FanoutTailLatencyInput;
  queue?: QueueOutageInput;
  sessionId?: string;
}

export interface CapacitySessionNote {
  sessionId: string;
  note: string;
}

export interface CapacityResponse {
  workload?: WorkloadCapacityResult;
  fanout?: FanoutTailLatencyResult;
  queue?: QueueOutageResult;
  warnings: CapacityWarning[];
  session?: CapacitySessionNote;
  summary: string;
}

export interface CapacityServiceDeps {
  sessionStore?: SessionStore;
  now?: () => Date;
}

/** Wraps the pure capacity math and optionally records a session note. */
export class CapacityService {
  private readonly deps: CapacityServiceDeps;
  private readonly now: () => Date;

  constructor(deps: CapacityServiceDeps = {}) {
    this.deps = deps;
    this.now = deps.now ?? (() => new Date());
  }

  async calculate(request: CapacityRequest): Promise<CapacityResponse> {
    if (
      request.workload === undefined &&
      request.fanout === undefined &&
      request.queue === undefined
    ) {
      throw new Error(
        "brain_capacity requires at least one of workload, fanout or queue inputs",
      );
    }
    const workload =
      request.workload !== undefined
        ? calculateWorkloadCapacity(request.workload)
        : undefined;
    const fanout =
      request.fanout !== undefined
        ? calculateFanoutTailLatency(request.fanout)
        : undefined;
    const queue =
      request.queue !== undefined
        ? calculateQueueOutageLag(request.queue)
        : undefined;
    const warnings = [
      ...(workload?.warnings ?? []),
      ...(fanout?.warnings ?? []),
      ...(queue?.warnings ?? []),
    ];

    let session: CapacitySessionNote | undefined;
    if (request.sessionId !== undefined) {
      const sessionStore = this.deps.sessionStore;
      if (sessionStore === undefined) {
        throw new Error("Session notes are not configured for this service");
      }
      const existing = await sessionStore.load(request.sessionId);
      if (existing === null) {
        throw new Error(`Unknown session "${request.sessionId}"`);
      }
      const parts: string[] = [];
      if (workload !== undefined) {
        parts.push(
          `peak ${workload.peakQps.toFixed(0)} QPS, pool ${(
            workload.poolUtilization * 100
          ).toFixed(0)}%, hot shard ${workload.hotShardMaxQps.toFixed(0)} QPS`,
        );
      }
      if (fanout !== undefined) {
        parts.push(
          `fan-out slow probability ${(
            fanout.slowCallProbability * 100
          ).toFixed(1)}%`,
        );
      }
      if (queue !== undefined) {
        parts.push(
          `backlog ${queue.backlogMessages.toFixed(0)}, recovery ${
            queue.recoverySeconds === null
              ? "never"
              : `${queue.recoverySeconds.toFixed(0)}s`
          }`,
        );
      }
      const note = `Capacity: ${parts.join("; ")}`;
      await sessionStore.save(
        appendSessionNote(existing, {
          kind: "capacity",
          message: note,
          at: this.now().toISOString(),
        }),
      );
      session = { sessionId: request.sessionId, note };
    }

    return {
      ...(workload !== undefined ? { workload } : {}),
      ...(fanout !== undefined ? { fanout } : {}),
      ...(queue !== undefined ? { queue } : {}),
      warnings,
      ...(session !== undefined ? { session } : {}),
      summary: `Capacity computed with ${warnings.length} warning(s)${
        warnings.length > 0
          ? `: ${[...new Set(warnings.map((warning) => warning.code))].join(", ")}`
          : ""
      }`,
    };
  }
}
