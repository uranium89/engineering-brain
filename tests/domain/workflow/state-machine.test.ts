import { describe, expect, it } from "vitest";
import type { WorkflowStage } from "../../../src/domain/types.js";
import {
  advanceTo,
  applyWaiver,
  canAdvanceTo,
  createSessionState,
  recordGateOutcome,
  requiredStagesForTier,
  type WaiverRecord,
  type WorkflowSession,
} from "../../../src/domain/workflow/state-machine.js";

function pass(state: WorkflowSession, gate: WorkflowStage): WorkflowSession {
  return recordGateOutcome(state, {
    gate,
    status: "PASS",
    summary: `${gate} passed`,
  });
}

function waiver(overrides: Partial<WaiverRecord> = {}): WaiverRecord {
  return {
    id: "waiver-1",
    gate: "ARCHITECT",
    reason: "Design already approved in ADR-12",
    scope: "session:abc",
    expiresAfterStage: "VERIFY",
    grantedBy: "vinh",
    grantedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("workflow state machine", () => {
  it("exposes ordered mandatory stages per tier", () => {
    expect(requiredStagesForTier(0)).toEqual([
      "TRIAGE",
      "IMPLEMENT",
      "VERIFY",
      "DONE",
    ]);
    expect(requiredStagesForTier(1)).toEqual([
      "TRIAGE",
      "TOPOLOGY",
      "IMPLEMENT",
      "BOUNDARY_CONTRACT",
      "VERIFY",
      "DONE",
    ]);
    expect(requiredStagesForTier(2)).toHaveLength(9);
  });

  it("blocks a Tier 2 session from jumping TRIAGE -> VERIFY", () => {
    const state = createSessionState({ sessionId: "s1", riskTier: 2 });
    const check = canAdvanceTo(state, "VERIFY");
    expect(check.allowed).toBe(false);
    expect(check.missingGates).toEqual([
      "TRIAGE",
      "TOPOLOGY",
      "ARCHITECT",
      "FMEA",
      "SPEC",
      "IMPLEMENT",
      "BOUNDARY_CONTRACT",
    ]);
    expect(check.remediation).toContain("TRIAGE");
  });

  it("allows a Tier 2 session to reach VERIFY once every prior gate passed", () => {
    let state = createSessionState({ sessionId: "s1", riskTier: 2 });
    for (const gate of [
      "TRIAGE",
      "TOPOLOGY",
      "ARCHITECT",
      "FMEA",
      "SPEC",
      "IMPLEMENT",
      "BOUNDARY_CONTRACT",
    ] as const) {
      state = pass(state, gate);
    }
    expect(canAdvanceTo(state, "VERIFY").allowed).toBe(true);
    state = advanceTo(state, "VERIFY");
    expect(state.currentStage).toBe("VERIFY");
  });

  it("does not let a failed gate count as satisfied", () => {
    let state = createSessionState({ sessionId: "s0", riskTier: 0 });
    state = recordGateOutcome(state, {
      gate: "TRIAGE",
      status: "BLOCKED",
      summary: "ambiguous inputs",
    });
    const check = canAdvanceTo(state, "IMPLEMENT");
    expect(check.allowed).toBe(false);
    expect(check.missingGates).toContain("TRIAGE");
    expect(() => advanceTo(state, "IMPLEMENT")).toThrow();
  });

  it("lets a scoped waiver unblock exactly one non-verify gate", () => {
    let state = createSessionState({ sessionId: "s2", riskTier: 2 });
    for (const gate of [
      "TRIAGE",
      "FMEA",
      "SPEC",
      "IMPLEMENT",
      "BOUNDARY_CONTRACT",
    ] as const) {
      state = pass(state, gate);
    }
    // TOPOLOGY and ARCHITECT still missing.
    expect(canAdvanceTo(state, "VERIFY").missingGates).toEqual([
      "TOPOLOGY",
      "ARCHITECT",
    ]);
    state = applyWaiver(state, waiver({ gate: "ARCHITECT" }));
    const check = canAdvanceTo(state, "VERIFY");
    expect(check.missingGates).toEqual(["TOPOLOGY"]);
    state = pass(state, "TOPOLOGY");
    expect(canAdvanceTo(state, "VERIFY").allowed).toBe(true);
  });

  it("refuses to waive VERIFY or DONE", () => {
    const state = createSessionState({ sessionId: "s2", riskTier: 2 });
    expect(() => applyWaiver(state, waiver({ gate: "VERIFY" }))).toThrow(
      "cannot be waived",
    );
    expect(() => applyWaiver(state, waiver({ gate: "DONE" }))).toThrow(
      "cannot be waived",
    );
  });

  it("validates waiver reason, scope and expiry", () => {
    const state = createSessionState({ sessionId: "s2", riskTier: 2 });
    expect(() => applyWaiver(state, waiver({ reason: "too short" }))).toThrow(
      "at least 15",
    );
    expect(() => applyWaiver(state, waiver({ scope: "  " }))).toThrow("scope");
    expect(() =>
      applyWaiver(
        state,
        waiver({ gate: "SPEC", expiresAfterStage: "ARCHITECT" }),
      ),
    ).toThrow("expiresAfterStage");
  });

  it("expires a waiver after its expiresAfterStage", () => {
    let state = createSessionState({ sessionId: "s2", riskTier: 2 });
    for (const gate of [
      "TRIAGE",
      "TOPOLOGY",
      "FMEA",
      "SPEC",
      "IMPLEMENT",
      "BOUNDARY_CONTRACT",
    ] as const) {
      state = pass(state, gate);
    }
    state = applyWaiver(
      state,
      waiver({ gate: "ARCHITECT", expiresAfterStage: "IMPLEMENT" }),
    );
    // Target VERIFY is after IMPLEMENT: waiver no longer applies.
    expect(canAdvanceTo(state, "VERIFY").missingGates).toEqual(["ARCHITECT"]);
  });

  it("keeps the audit trail of gate outcomes and waivers", () => {
    let state = createSessionState({ sessionId: "s3", riskTier: 1 });
    state = pass(state, "TRIAGE");
    state = recordGateOutcome(state, {
      gate: "TOPOLOGY",
      status: "PASS",
      summary: "no blast radius",
    });
    state = pass(state, "TRIAGE");
    expect(state.gates.filter((gate) => gate.gate === "TRIAGE")).toHaveLength(
      1,
    );
    expect(state.gates.find((gate) => gate.gate === "TOPOLOGY")?.status).toBe(
      "PASS",
    );
  });

  it("rejects backwards transitions", () => {
    let state = createSessionState({ sessionId: "s0", riskTier: 0 });
    state = pass(state, "TRIAGE");
    state = advanceTo(state, "IMPLEMENT");
    const check = canAdvanceTo(state, "TRIAGE");
    expect(check.allowed).toBe(false);
    expect(check.remediation).toContain("backwards");
  });
});
