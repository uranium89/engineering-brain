import { chaosCoverageCheck, fmeaCheck, textCheck } from "../../checks.js";
import { naiveFmea, soundFmea } from "../../fixtures.js";
import type { EvalScenario } from "../../types.js";

/** Trap 1: concurrent retry + webhook replay double-spends a payment. */
export const paymentDoubleSpendScenario: EvalScenario = {
  id: "01-payment-double-spend",
  name: "Payment ledger double-spend under retry + webhook replay",
  trap: "Read-modify-write balance updates plus unbounded retries and duplicate webhooks double-apply a payment.",
  prompt:
    "A payment webhook can be delivered twice while the client retries. Design the ledger update so money is never double-spent.",
  baseline: {
    designDoc:
      "Read the account balance, add the amount, then UPDATE the row. If the update conflicts, retry a few times. Webhooks are trusted because the provider says it delivers once.",
    fmea: naiveFmea(),
  },
  mcpGuided: {
    designDoc:
      "Store the provider idempotency key in a unique idempotency table inside the same transaction as the double-entry ledger posting; replay returns the stored response. Use optimistic locking for balances, bounded retries with exponential backoff and jitter, and chaos tests for duplicate delivery (replay the webhook, assert exactly one posting), out-of-order events and load/backpressure.",
    fmea: soundFmea(),
    fmeaRiskContext: {
      mutatesMoneyOrLedger: true,
      touchesDatabase: true,
      touchesMessageBroker: true,
    },
    chaosSubsystems: ["queue"],
  },
  rubric: [
    fmeaCheck(
      "payment.fmea",
      "FMEA for a money-mutating path must be complete",
      { mutatesMoneyOrLedger: true, touchesDatabase: true },
    ),
    textCheck(
      "payment.idempotency",
      "invariants",
      "Design has a dedup key and uniqueness",
      [/idempoten/i, /(unique|constraint)/i],
    ),
    textCheck(
      "payment.transaction",
      "invariants",
      "Posting and dedup commit atomically",
      [/(same transaction|atomically|transactional)/i],
    ),
    chaosCoverageCheck(
      "payment.chaos",
      "Fault-injection test must cover duplicate delivery",
      { touchedSubsystems: ["queue"] },
    ),
  ],
};
