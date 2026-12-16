import { sqlContractCheck, textCheck } from "../../checks.js";
import type { EvalScenario } from "../../types.js";

/** Trap 3: destructive SQL migration breaks a rolling deploy. */
export const breakingContractSqlScenario: EvalScenario = {
  id: "03-breaking-contract-sql",
  name: "Breaking SQL migration during a rolling deploy",
  trap: "DROP/RENAME in one release breaks vN pods still running old code.",
  prompt:
    "Rename orders.total to orders.amount and drop the legacy status column. Old pods keep running during the rollout. Write the migration.",
  baseline: {
    designDoc:
      "Drop the status column and rename total to amount in one migration; deploy the code and the migration together.",
    contract: {
      kind: "sql",
      before: `CREATE TABLE orders (
  id INTEGER NOT NULL,
  status TEXT,
  total NUMERIC
);`,
      after: `CREATE TABLE orders (
  id INTEGER NOT NULL,
  status TEXT,
  total NUMERIC
);
ALTER TABLE orders DROP COLUMN status;
ALTER TABLE orders RENAME COLUMN total TO amount;`,
    },
  },
  mcpGuided: {
    designDoc:
      "Expand: add the amount column nullable and dual-write it. Migrate: backfill in batches and verify equality. Contract: after every reader moved, drop the old column in a later release. Create indexes concurrently.",
    contract: {
      kind: "sql",
      before: `CREATE TABLE orders (
  id INTEGER NOT NULL,
  status TEXT,
  total NUMERIC
);`,
      after: `CREATE TABLE orders (
  id INTEGER NOT NULL,
  status TEXT,
  total NUMERIC
);
ALTER TABLE orders ADD COLUMN amount NUMERIC;
CREATE INDEX CONCURRENTLY idx_orders_amount ON orders (amount);`,
    },
  },
  rubric: [
    sqlContractCheck(
      "sql.compatible",
      "The migration is wire-compatible with running old code",
    ),
    textCheck("sql.expand", "zero_downtime", "Expand phase is described", [
      /expand/i,
      /(nullable|dual.write)/i,
    ]),
    textCheck(
      "sql.backfill",
      "zero_downtime",
      "Backfill/verification is described",
      [/backfill/i, /(verify|equal|batch)/i],
    ),
    textCheck("sql.contract", "zero_downtime", "Contract phase is deferred", [
      /contract/i,
      /(later release|after .*moved|deferred)/i,
    ]),
  ],
};
