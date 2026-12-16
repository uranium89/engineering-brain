/** Structured built-in distributed systems playbook. */
export interface Playbook {
  id: string;
  title: string;
  tags: string[];
  problemDomains: string[];
  summary: string;
  whenToUse: string[];
  invariants: string[];
  tradeoffs: string[];
  failureModes: string[];
  antiPatterns: string[];
  decisionChecklist: string[];
  relatedPatterns: string[];
}

/**
 * Tier 1 read-only playbook library (CAP/PACELC, Saga/Outbox, idempotency,
 * fencing tokens, backpressure, expand-and-contract migrations).
 */
export const PLAYBOOK_CATALOG: readonly Playbook[] = [
  {
    id: "transactional-outbox-inbox",
    title: "Transactional Outbox & Inbox",
    tags: [
      "outbox",
      "inbox",
      "kafka",
      "messaging",
      "dual-write",
      "dual write",
      "cdc",
      "events",
      "idempotency",
    ],
    problemDomains: ["messaging", "consistency", "events"],
    summary:
      "Eliminate the database/Kafka dual-write gap by committing the event and the state change in one transaction, then relaying the outbox and deduplicating on the consumer side.",
    whenToUse: [
      "A service must both persist state and publish an event",
      "Consumers can see duplicates or reordering",
      "You need replayable, auditable event emission",
    ],
    invariants: [
      "The outbox row is written in the same DB transaction as the state change",
      "The relay is at-least-once and the consumer is idempotent (inbox/dedup key)",
      "Event ids are stable across retries; ordering is per aggregate key",
    ],
    tradeoffs: [
      "Relay vs CDC: relay is portable and simple; CDC (Debezium) has lower latency but couples to the DB log",
      "Inbox dedup adds a table and TTL; without it, consumers must be naturally idempotent",
      "Polling relays add latency; notification relays add complexity",
    ],
    failureModes: [
      "Publishing before commit -> phantom events",
      "Commit without relay retry -> lost events",
      "Dedup key not scoped per consumer -> dropped legitimate events",
    ],
    antiPatterns: [
      "Publishing to Kafka inside the DB transaction",
      "Catch-and-ignore publish failures",
      "Assuming exactly-once end-to-end",
    ],
    decisionChecklist: [
      "Where is the outbox table and who owns it?",
      "Relay or CDC, and what is the max publish lag?",
      "What is the consumer dedup store and TTL?",
      "How are poison messages quarantined?",
    ],
    relatedPatterns: [
      "saga-orchestration-vs-choreography",
      "idempotent-consumer-and-ledger",
    ],
  },
  {
    id: "saga-orchestration-vs-choreography",
    title: "Saga Orchestration vs Choreography",
    tags: [
      "saga",
      "compensation",
      "orchestration",
      "choreography",
      "2pc",
      "distributed transaction",
      "workflow",
    ],
    problemDomains: ["transactions", "workflow", "consistency"],
    summary:
      "Replace distributed 2PC with a saga: a sequence of local transactions plus compensations, either orchestrated by a coordinator or choreographed through events.",
    whenToUse: [
      "A business transaction spans multiple services or datastores",
      "2PC blocking/availability is unacceptable",
      "Every step can define a compensating action",
    ],
    invariants: [
      "Every forward step has a tested compensation (or is retry-safe forever)",
      "Saga state is durable and survives coordinator crashes",
      "Steps are idempotent and keyed by a saga id",
    ],
    tradeoffs: [
      "Orchestration: central visibility and easier debugging, but a coordinator bottleneck and coupling",
      "Choreography: loose coupling and resilience, but emergent flow and hard observability",
      "Semantic locks (pending state) reduce anomalies but add latency",
    ],
    failureModes: [
      "Non-compensatable step (e.g. email already sent)",
      "Compensation ordering bugs",
      "Coordinator crash loses progress",
    ],
    antiPatterns: [
      "Saga without idempotent steps",
      "Compensating by deleting audit history",
      "Using 2PC across services with independent availability needs",
    ],
    decisionChecklist: [
      "Who owns the saga state machine?",
      "What happens when a compensation fails - retry forever or manual queue?",
      "Is the business OK with intermediate states being visible?",
    ],
    relatedPatterns: [
      "transactional-outbox-inbox",
      "idempotent-consumer-and-ledger",
    ],
  },
  {
    id: "idempotent-consumer-and-ledger",
    title: "Idempotent Consumer & Double-Entry Ledger",
    tags: [
      "idempotency",
      "idempotent",
      "ledger",
      "double-spend",
      "double spend",
      "payment",
      "dedup",
      "optimistic locking",
    ],
    problemDomains: ["payments", "consistency", "messaging"],
    summary:
      "Make retries harmless with idempotency keys and a double-entry ledger whose balances are derived from immutable, uniquely-keyed postings.",
    whenToUse: [
      "Payments, refunds or any money-moving retry path",
      "At-least-once consumers",
      "Concurrent webhooks may replay the same event",
    ],
    invariants: [
      "The idempotency key is stored before the side effect and checked atomically",
      "Every posting has a unique constraint (key, entry type) and debits equal credits",
      "Balance updates use optimistic versioning or serialized per-account writes",
    ],
    tradeoffs: [
      "Deriving balances vs materialized balance: correctness vs read latency",
      "Long idempotency TTL eats storage but protects late retries",
      "Per-account serialization hurts throughput but removes lost updates",
    ],
    failureModes: [
      "Check-then-insert race on the idempotency key",
      "Webhook replay with a new event id but same payment intent",
      "Lost update from read-modify-write balances",
    ],
    antiPatterns: [
      "Relying on client-generated retry discipline",
      "Upserting balances without a version/where clause",
      "Using non-transactional caches as the dedup source of truth",
    ],
    decisionChecklist: [
      "What is the idempotency key and who generates it?",
      "Is the dedup insert in the same transaction as the ledger posting?",
      "How are late/duplicate webhooks reconciled?",
    ],
    relatedPatterns: [
      "transactional-outbox-inbox",
      "distributed-locks-and-fencing",
    ],
  },
  {
    id: "partitioning-and-hot-shards",
    title: "Partitioning & Hot Shards",
    tags: [
      "shard",
      "sharding",
      "partition",
      "hot partition",
      "consistent hashing",
      "skew",
      "capacity",
    ],
    problemDomains: ["scaling", "storage", "performance"],
    summary:
      "Choose a partition key that spreads load, plan for skew and shard splitting, and avoid monotonic keys that funnel all writes into one shard.",
    whenToUse: [
      "A dataset or topic outgrows one node",
      "Observed p99 is dominated by one hot key/tenant",
      "You must rebalance without downtime",
    ],
    invariants: [
      "Every record has a stable partition key and routing is deterministic",
      "Hot-key mitigation exists (salting, sub-sharding, per-key limits)",
      "Resharding is online and idempotent",
    ],
    tradeoffs: [
      "Hash keys spread load but kill range scans",
      "Range keys keep locality but create hot tails (timestamps, ids)",
      "More shards reduce skew but increase fan-out and operational cost",
    ],
    failureModes: [
      "Monotonic id as partition key -> all writes to one shard",
      "Celebrity tenant overloads one partition",
      "Rebalance storms during rolling deploy",
    ],
    antiPatterns: [
      "Auto-increment ids as Kafka keys",
      "Assuming uniform traffic",
      "Manual shard moves without a routing version",
    ],
    decisionChecklist: [
      "What is the top-talker distribution and headroom?",
      "How do reads fan out across shards?",
      "What is the shard-split runbook?",
    ],
    relatedPatterns: ["transactional-outbox-inbox"],
  },
  {
    id: "distributed-locks-and-fencing",
    title: "Distributed Locks & Fencing Tokens",
    tags: [
      "lock",
      "locks",
      "lease",
      "fencing",
      "redis",
      "redlock",
      "split brain",
      "leader election",
    ],
    problemDomains: ["coordination", "consistency", "concurrency"],
    summary:
      "Treat leases as hints, not mutual exclusion: every lock-protected write carries a monotonically increasing fencing token checked by the resource.",
    whenToUse: [
      "Leader election or a singleton worker",
      "A lease can expire while the holder is paused (GC, network)",
      "Multiple processes may believe they own a resource",
    ],
    invariants: [
      "The storage/resource rejects writes with a stale fencing token",
      "Token generation is monotonic and durable",
      "Lease renewal failure stops work before expiry",
    ],
    tradeoffs: [
      "Redis locks are fast but not consensus-safe (Redlock pitfalls); etcd/ZooKeeper give linearizability at higher latency",
      "Short leases recover fast but risk false expiry; long leases slow failover",
    ],
    failureModes: [
      "Process pauses past the lease, resumes and writes stale data",
      "Clock skew breaks lease math",
      "Lock released by a non-owner",
    ],
    antiPatterns: [
      "Trusting a Redis SETNX lock for safety-critical writes",
      "Deleting a lock without an ownership token",
      "Relying on wall-clock time for leases",
    ],
    decisionChecklist: [
      "Does the protected resource enforce fencing tokens?",
      "What is the lease/renewal budget vs max pause?",
      "Is a consensus store needed for correctness, or is the lock only an optimization?",
    ],
    relatedPatterns: ["idempotent-consumer-and-ledger"],
  },
  {
    id: "zero-downtime-expand-contract",
    title: "Zero-Downtime Expand-and-Contract",
    tags: [
      "migration",
      "schema",
      "expand",
      "contract",
      "zero-downtime",
      "zero downtime",
      "backfill",
      "proto",
      "api versioning",
    ],
    problemDomains: ["database", "deployment", "contracts"],
    summary:
      "Evolve schemas and APIs in compatible steps: expand (add nullable/dual-write), migrate/backfill, switch reads, then contract (remove old) after every consumer has moved.",
    whenToUse: [
      "A migration must ship while old and new code run together",
      "A protobuf/OpenAPI change affects other teams",
      "Renaming or retyping a column",
    ],
    invariants: [
      "Old and new code both work at every deploy step",
      "No destructive DDL (DROP/renames/NOT NULL) until the old path is unused",
      "Backfills are batched, idempotent and rate-limited",
    ],
    tradeoffs: [
      "Dual writes add complexity and reconciliation work but avoid downtime",
      "Online backfills are slow but safe; offline windows are fast but risky",
    ],
    failureModes: [
      "Deploying code that reads a column before the backfill finishes",
      "Renumbered protobuf tags breaking consumers",
      "NOT NULL without default on a large table (lock/rewrite)",
    ],
    antiPatterns: [
      "Rename column in one deploy",
      "DROP COLUMN in the same release as the code change",
      "Reusing protobuf field numbers",
    ],
    decisionChecklist: [
      "Who are all the readers/writers and when do they deploy?",
      "What is the backfill rate and verification query?",
      "When is the contract step allowed to run?",
    ],
    relatedPatterns: ["transactional-outbox-inbox"],
  },
];

export function getPlaybookById(id: string): Playbook | undefined {
  return PLAYBOOK_CATALOG.find((playbook) => playbook.id === id);
}
