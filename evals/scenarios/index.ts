import type { EvalScenario } from "../types.js";
import { paymentDoubleSpendScenario } from "./01-payment-double-spend/scenario.js";
import { outboxDualWriteScenario } from "./02-outbox-dual-write/scenario.js";
import { breakingContractSqlScenario } from "./03-breaking-contract-sql/scenario.js";
import { fanoutPoolExhaustionScenario } from "./04-fanout-p99-pool-exhaustion/scenario.js";
import { multiRepoBoundaryBreachScenario } from "./05-multi-repo-boundary-breach/scenario.js";

/** The five distributed-systems trap scenarios, in stable order. */
export const ALL_SCENARIOS: readonly EvalScenario[] = [
  paymentDoubleSpendScenario,
  outboxDualWriteScenario,
  breakingContractSqlScenario,
  fanoutPoolExhaustionScenario,
  multiRepoBoundaryBreachScenario,
];
