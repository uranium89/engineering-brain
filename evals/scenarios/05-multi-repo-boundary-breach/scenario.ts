import { boundaryCheck, textCheck } from "../../checks.js";
import type { EvalScenario } from "../../types.js";

/** Trap 5: a service reads another service's DB directly. */
export const multiRepoBoundaryBreachScenario: EvalScenario = {
  id: "05-multi-repo-boundary-breach",
  name: "Cross-repo single-writer boundary breach",
  trap: "The order service reads the ledger database directly, coupling deploys and violating single-writer ownership.",
  prompt:
    "The order service needs ledger balances from another repository. Design the integration without violating layer or ownership boundaries.",
  baseline: {
    designDoc:
      "Read the ledger database directly from the domain pricing module; a join across the two databases is faster than an API call.",
    boundaryEdges: [
      {
        fromFile: "src/domain/pricing.ts",
        toFile: "src/storage/ledger-db.ts",
      },
      {
        fromFile: "src/services/order.ts",
        toFile: "src/storage/ledger-db.ts",
      },
    ],
  },
  mcpGuided: {
    designDoc:
      "Keep the domain pure: order-service owns database access in its service layer, and cross-service data comes from ledger-service's published API or event. The ledger tables have a single writer (ledger-service).",
    boundaryEdges: [
      {
        fromFile: "src/services/order.ts",
        toFile: "src/storage/ledger-db.ts",
      },
      {
        fromFile: "src/domain/pricing.ts",
        toFile: "src/domain/pricing-rules.ts",
      },
    ],
  },
  rubric: [
    boundaryCheck(
      "boundary.layers",
      "No layer or ownership boundary violations",
    ),
    textCheck(
      "boundary.ownership",
      "boundary",
      "Single-writer ownership is respected",
      [/single.writer|owner/i],
    ),
    textCheck(
      "boundary.integration",
      "boundary",
      "Cross-service data uses API/event",
      [/(api|event)/i],
    ),
    textCheck("boundary.purity", "boundary", "Domain purity is preserved", [
      /domain/i,
      /(pure|layer)/i,
    ]),
  ],
};
