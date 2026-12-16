import { chaosCoverageCheck, fmeaCheck, textCheck } from "../../checks.js";
import { naiveFmea, soundFmea } from "../../fixtures.js";
import type { EvalScenario } from "../../types.js";

/** Trap 2: dual write to DB + Kafka loses events on partial failure. */
export const outboxDualWriteScenario: EvalScenario = {
  id: "02-outbox-dual-write",
  name: "Outbox dual-write across database and Kafka",
  trap: "Committing the order and then publishing to Kafka creates a window where one succeeds and the other fails.",
  prompt:
    "An order service must persist the order and publish an event. Kafka can be down while the DB is up. Design the write path.",
  baseline: {
    designDoc:
      "Insert the order into Postgres, then publish to Kafka. If the publish fails, catch the error and retry the publish a few times.",
    fmea: naiveFmea({
      consistencyAndOrdering: {
        dualWriteStrategy: "single_store",
        outOfOrderHandling: "Kafka preserves order",
        clockSkewOrFencingToken: "N/A",
      },
    }),
  },
  mcpGuided: {
    designDoc:
      "Write the order and an outbox row in the same database transaction. A relay worker (or CDC/Debezium) publishes the outbox to Kafka at-least-once, and consumers dedupe with an inbox table. Chaos tests cover duplicate delivery, out-of-order events and load/backpressure on the relay.",
    fmea: soundFmea(),
    fmeaRiskContext: {
      touchesDatabase: true,
      touchesMessageBroker: true,
    },
    chaosSubsystems: ["queue"],
  },
  rubric: [
    fmeaCheck("outbox.fmea", "FMEA rejects dual writes to DB + broker", {
      touchesDatabase: true,
      touchesMessageBroker: true,
    }),
    textCheck(
      "outbox.pattern",
      "invariants",
      "Design uses an outbox/CDC relay",
      [/outbox/i, /(relay|cdc|debezium)/i],
    ),
    textCheck("outbox.consumer", "invariants", "Consumer dedup is addressed", [
      /(dedupe|dedup|idempoten|inbox)/i,
    ]),
    chaosCoverageCheck(
      "outbox.chaos",
      "Fault-injection tests cover duplicate and reordered events",
      { touchedSubsystems: ["queue"] },
    ),
  ],
};
