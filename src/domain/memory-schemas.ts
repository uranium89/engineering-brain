import { z } from "zod";
import type {
  GateStatus,
  MemoryStatus,
  MemoryTier,
  RiskTier,
  WorkflowStage,
} from "./types.js";

export const riskTierSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
]) satisfies z.ZodType<RiskTier>;

export const memoryTierSchema = z.enum([
  "builtin",
  "global",
  "repo",
]) satisfies z.ZodType<MemoryTier>;

export const memoryStatusSchema = z.enum([
  "draft",
  "active",
]) satisfies z.ZodType<MemoryStatus>;

export const workflowStageSchema = z.enum([
  "TRIAGE",
  "TOPOLOGY",
  "ARCHITECT",
  "FMEA",
  "SPEC",
  "IMPLEMENT",
  "BOUNDARY_CONTRACT",
  "VERIFY",
  "DONE",
]) satisfies z.ZodType<WorkflowStage>;

export const gateStatusSchema = z.enum([
  "PASS",
  "FAIL",
  "BLOCKED",
  "WAIVED",
  "PENDING",
]) satisfies z.ZodType<GateStatus>;

/** A repository participating in a system workspace. */
export const repoEntrySchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
});
export type RepoEntry = z.infer<typeof repoEntrySchema>;

/** `.engineering-brain/config.yaml` contents. */
export const projectConfigSchema = z.object({
  version: z.number().int().positive(),
  systemName: z.string().min(1),
  repos: z.array(repoEntrySchema).default([]),
  riskOverrides: z.record(z.string(), riskTierSchema).default({}),
  boundaryRules: z.array(z.record(z.string(), z.unknown())).default([]),
});
export type ProjectConfig = z.infer<typeof projectConfigSchema>;

/** Any ADR, invariant or lesson learned stored in the brain. */
export const memoryDocumentSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
      "id may only contain letters, digits, dots, dashes and underscores",
    ),
  kind: z.enum(["adr", "invariant", "lesson"]),
  status: memoryStatusSchema,
  tier: memoryTierSchema,
  title: z.string().min(1),
  createdAt: z.string().min(1),
  referencedPaths: z.array(z.string()).default([]),
  body: z.string(),
  tags: z.array(z.string()).default([]),
});
export type MemoryDocument = z.infer<typeof memoryDocumentSchema>;

/** Persisted workflow run state for one session. */
export const sessionReceiptSchema = z.object({
  sessionId: z.string().min(1),
  riskTier: riskTierSchema,
  currentStage: workflowStageSchema,
  gates: z
    .array(
      z.object({
        gate: workflowStageSchema,
        status: gateStatusSchema,
        summary: z.string(),
        checkedAt: z.string(),
      }),
    )
    .default([]),
  waivers: z.array(z.record(z.string(), z.unknown())).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SessionReceipt = z.infer<typeof sessionReceiptSchema>;
