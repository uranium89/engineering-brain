import type {
  ContractCheckResult,
  ContractFinding,
  ExpandContractStep,
  JsonSchemaContract,
  OpenApiContract,
  ProtoContract,
  SqlContract,
  SqlStatement,
} from "./types.js";

function result(findings: ContractFinding[]): ContractCheckResult {
  return {
    compatible: findings.every((finding) => finding.severity !== "breaking"),
    findings,
  };
}

function finding(
  findingInput: Omit<ContractFinding, "severity" | "remediation"> & {
    severity?: ContractFinding["severity"];
    remediation: string;
  },
): ContractFinding {
  return {
    severity: "breaking",
    ...findingInput,
  };
}

/** Protobuf wire and API compatibility. */
export function checkProtoCompatibility(
  before: ProtoContract,
  after: ProtoContract,
): ContractCheckResult {
  const findings: ContractFinding[] = [];
  if (before.packageName !== after.packageName) {
    findings.push(
      finding({
        id: "proto.package-renamed",
        contract: "protobuf",
        detail: `Package renamed from "${before.packageName ?? ""}" to "${after.packageName ?? ""}"`,
        remediation:
          "Keep the old package and add the new one alongside it until all consumers migrate.",
      }),
    );
  }
  const messagesAfter = new Map(
    after.messages.map((message) => [message.name, message]),
  );
  for (const message of before.messages) {
    const next = messagesAfter.get(message.name);
    if (next === undefined) {
      findings.push(
        finding({
          id: "proto.message-removed",
          contract: "protobuf",
          detail: `Message "${message.name}" was removed`,
          remediation:
            "Restore the message or mark it deprecated and keep it until consumers are gone.",
        }),
      );
      continue;
    }
    const fieldsAfter = new Map(
      next.fields.map((field) => [field.number, field]),
    );
    for (const field of message.fields) {
      const replacement = fieldsAfter.get(field.number);
      if (replacement === undefined) {
        if (!next.reservedNumbers.includes(field.number)) {
          findings.push(
            finding({
              id: "proto.field-number-deleted",
              contract: "protobuf",
              detail: `Field #${field.number} (${field.name}) of "${message.name}" was deleted without reserving the number`,
              remediation: `Add \`reserved ${field.number};\` (and the name) to "${message.name}" and keep the old field until consumers upgrade.`,
            }),
          );
        }
        continue;
      }
      if (replacement.type !== field.type) {
        findings.push(
          finding({
            id: "proto.field-type-changed",
            contract: "protobuf",
            detail: `Field #${field.number} of "${message.name}" changed type ${field.type} -> ${replacement.type}`,
            remediation:
              "Add a new field with a new number and migrate readers; never reuse the tag with another type.",
          }),
        );
      }
      if (replacement.name !== field.name) {
        findings.push(
          finding({
            id: "proto.field-renamed",
            contract: "protobuf",
            severity: "hazard",
            detail: `Field #${field.number} of "${message.name}" renamed ${field.name} -> ${replacement.name} (JSON name changes)`,
            remediation:
              "Keep the old name as a deprecated alias or verify no JSON consumers rely on it.",
          }),
        );
      }
      if (
        field.label === "required" ||
        replacement.label === "required" ||
        (field.label === "repeated") !== (replacement.label === "repeated")
      ) {
        findings.push(
          finding({
            id: "proto.field-label-changed",
            contract: "protobuf",
            detail: `Field #${field.number} of "${message.name}" label changed ${field.label} -> ${replacement.label}`,
            remediation:
              "Introduce a new field instead of changing the label in place; required fields are a wire-compatibility trap.",
          }),
        );
      }
    }
    for (const field of next.fields) {
      if (
        field.label === "required" &&
        !message.fields.some((old) => old.number === field.number)
      ) {
        findings.push(
          finding({
            id: "proto.required-field-added",
            contract: "protobuf",
            detail: `New required field #${field.number} (${field.name}) added to "${message.name}"`,
            remediation:
              "Never add required fields; make it optional with a default and validate in application code.",
          }),
        );
      }
    }
  }
  const servicesAfter = new Map(
    after.services.map((service) => [service.name, service]),
  );
  for (const service of before.services) {
    const next = servicesAfter.get(service.name);
    if (next === undefined) {
      findings.push(
        finding({
          id: "proto.service-removed",
          contract: "protobuf",
          detail: `Service "${service.name}" was removed`,
          remediation: "Keep the service until every client migrates.",
        }),
      );
      continue;
    }
    const rpcsAfter = new Map(next.rpcs.map((rpc) => [rpc.name, rpc]));
    for (const rpc of service.rpcs) {
      const nextRpc = rpcsAfter.get(rpc.name);
      if (nextRpc === undefined) {
        findings.push(
          finding({
            id: "proto.rpc-removed",
            contract: "protobuf",
            detail: `RPC "${service.name}.${rpc.name}" was removed`,
            remediation:
              "Mark it deprecated and keep serving it until clients migrate.",
          }),
        );
      } else if (nextRpc.input !== rpc.input || nextRpc.output !== rpc.output) {
        findings.push(
          finding({
            id: "proto.rpc-signature-changed",
            contract: "protobuf",
            detail: `RPC "${service.name}.${rpc.name}" changed signature ${rpc.input}->${rpc.output} => ${nextRpc.input}->${nextRpc.output}`,
            remediation:
              "Add a new RPC version instead of changing the existing one.",
          }),
        );
      }
    }
  }
  const enumsAfter = new Map(
    after.enums.map((enumType) => [enumType.name, enumType]),
  );
  for (const enumType of before.enums) {
    const next = enumsAfter.get(enumType.name);
    const valuesAfter = new Map(
      (next?.values ?? []).map((value) => [value.number, value]),
    );
    for (const value of enumType.values) {
      const replacement = valuesAfter.get(value.number);
      if (replacement === undefined || replacement.name !== value.name) {
        findings.push(
          finding({
            id: "proto.enum-value-removed",
            contract: "protobuf",
            detail: `Enum "${enumType.name}" value ${value.name}=${value.number} was removed or renamed`,
            remediation:
              "Reserve the number/name and keep the value until all consumers handle it.",
          }),
        );
      }
    }
  }
  return result(findings);
}

/** OpenAPI HTTP contract compatibility. */
export function checkOpenApiCompatibility(
  before: OpenApiContract,
  after: OpenApiContract,
): ContractCheckResult {
  const findings: ContractFinding[] = [];
  const key = (operation: { method: string; path: string }): string =>
    `${operation.method.toUpperCase()} ${operation.path}`;
  const afterOperations = new Map(
    after.operations.map((operation) => [key(operation), operation]),
  );
  for (const operation of before.operations) {
    const next = afterOperations.get(key(operation));
    if (next === undefined) {
      findings.push(
        finding({
          id: "openapi.operation-removed",
          contract: "openapi",
          detail: `Endpoint ${key(operation)} was removed`,
          remediation:
            "Deprecate the endpoint and keep it until all clients migrate.",
        }),
      );
      continue;
    }
    for (const required of next.requestRequired) {
      if (!operation.requestRequired.includes(required)) {
        findings.push(
          finding({
            id: "openapi.required-request-field-added",
            contract: "openapi",
            detail: `New required request field "${required}" on ${key(operation)}`,
            remediation:
              "Make the field optional with a default, or version the endpoint.",
          }),
        );
      }
    }
    for (const field of operation.responseFields) {
      if (!next.responseFields.includes(field)) {
        findings.push(
          finding({
            id: "openapi.response-field-removed",
            contract: "openapi",
            detail: `Response field "${field}" removed from ${key(operation)}`,
            remediation:
              "Keep the field (deprecated) until consumers stop reading it.",
          }),
        );
      }
    }
    for (const [property, values] of Object.entries(operation.enums)) {
      const nextValues = next.enums[property];
      if (nextValues === undefined) {
        continue;
      }
      const removed = values.filter((value) => !nextValues.includes(value));
      if (removed.length > 0) {
        findings.push(
          finding({
            id: "openapi.enum-narrowed",
            contract: "openapi",
            detail: `Enum for "${property}" on ${key(operation)} dropped value(s): ${removed.join(", ")}`,
            remediation:
              "Add the values back or announce the removal with a version bump and consumer migration.",
          }),
        );
      }
    }
  }
  return result(findings);
}

/** AsyncAPI / JSON-Schema event payload compatibility. */
export function checkJsonSchemaCompatibility(
  before: JsonSchemaContract,
  after: JsonSchemaContract,
): ContractCheckResult {
  const findings: ContractFinding[] = [];
  for (const property of Object.keys(before.properties)) {
    if (after.properties[property] === undefined) {
      findings.push(
        finding({
          id: "schema.property-removed",
          contract: "json-schema",
          detail: `Property "${property}" removed from "${before.name}"`,
          remediation:
            "Keep the property until every consumer tolerates its absence.",
        }),
      );
    }
  }
  for (const required of after.required) {
    if (!before.required.includes(required)) {
      findings.push(
        finding({
          id: "schema.required-property-added",
          contract: "json-schema",
          detail: `New required property "${required}" in "${before.name}"`,
          remediation:
            "Make it optional and validate in the consumer, or coordinate a producer/consumer rollout.",
        }),
      );
    }
  }
  for (const [property, beforeProperty] of Object.entries(before.properties)) {
    const afterProperty = after.properties[property];
    if (afterProperty === undefined) {
      continue;
    }
    if (
      beforeProperty.type !== undefined &&
      afterProperty.type !== undefined &&
      beforeProperty.type !== afterProperty.type
    ) {
      findings.push(
        finding({
          id: "schema.property-type-changed",
          contract: "json-schema",
          detail: `Property "${property}" type ${beforeProperty.type} -> ${afterProperty.type}`,
          remediation:
            "Add a new field and migrate consumers instead of retyping.",
        }),
      );
    }
    if (beforeProperty.enum !== undefined && afterProperty.enum !== undefined) {
      const removed = beforeProperty.enum.filter(
        (value) => !afterProperty.enum?.includes(value),
      );
      if (removed.length > 0) {
        findings.push(
          finding({
            id: "schema.enum-narrowed",
            contract: "json-schema",
            detail: `Property "${property}" lost enum value(s): ${removed.join(", ")}`,
            remediation:
              "Keep the values or migrate consumers before narrowing.",
          }),
        );
      }
    }
  }
  return result(findings);
}

/** Phased zero-downtime rollout for one destructive SQL statement. */
export function expandContractPlan(
  statement: SqlStatement,
): ExpandContractStep[] {
  switch (statement.op) {
    case "drop_table":
      return [
        {
          phase: "expand",
          step: `Stop all reads/writes of "${statement.table}" in code and ship that release.`,
        },
        {
          phase: "migrate",
          step: `Archive "${statement.table}" data and verify no traffic for a full deploy window.`,
        },
        { phase: "contract", step: `Drop table "${statement.table}".` },
      ];
    case "drop_column":
      return [
        {
          phase: "expand",
          step: `Remove reads/writes of "${statement.table}.${statement.column}" from code.`,
        },
        {
          phase: "migrate",
          step: `Backfill any dependents and verify the column is unused in metrics.`,
        },
        {
          phase: "contract",
          step: `Drop column "${statement.table}.${statement.column}".`,
        },
      ];
    case "rename_column":
      return [
        {
          phase: "expand",
          step: `Add the new column "${statement.to}" alongside "${statement.from}" and dual-write.`,
        },
        {
          phase: "migrate",
          step: `Backfill "${statement.to}" and switch reads over; keep writing both.`,
        },
        {
          phase: "contract",
          step: `Drop the old column "${statement.from}" after a full deploy window.`,
        },
      ];
    case "alter_column_type":
      return [
        {
          phase: "expand",
          step: `Add a new column with the target type for "${statement.table}.${statement.column}".`,
        },
        {
          phase: "migrate",
          step: `Dual-write and backfill the new column; verify equality.`,
        },
        {
          phase: "contract",
          step: `Switch reads, then drop "${statement.column}".`,
        },
      ];
    case "add_column":
      return statement.column.nullable || statement.column.hasDefault
        ? []
        : [
            {
              phase: "expand",
              step: `Add "${statement.column.name}" as nullable (no NOT NULL yet).`,
            },
            {
              phase: "migrate",
              step: `Backfill values in batches and verify no nulls remain.`,
            },
            {
              phase: "contract",
              step: `Add the NOT NULL constraint (validated, online if supported).`,
            },
          ];
    case "create_index":
      return statement.concurrent
        ? []
        : [
            {
              phase: "expand",
              step: `Create index "${statement.name}" with CONCURRENTLY (Postgres) or online DDL.`,
            },
            {
              phase: "migrate",
              step: "Monitor index build progress and lock waits.",
            },
            {
              phase: "contract",
              step: "Keep the old index until the new one is validated.",
            },
          ];
    default:
      return [];
  }
}

/** SQL DDL / migration zero-downtime hazards. */
export function checkSqlCompatibility(
  before: SqlContract,
  after: SqlContract,
): ContractCheckResult {
  const findings: ContractFinding[] = [];
  const tablesAfter = new Map(after.tables.map((table) => [table.name, table]));
  for (const table of before.tables) {
    const next = tablesAfter.get(table.name);
    if (next === undefined) {
      findings.push(
        finding({
          id: "sql.table-removed",
          contract: "sql",
          detail: `Table "${table.name}" was removed`,
          remediation:
            "Follow the expand-and-contract steps before dropping it.",
          expandContractPlan: expandContractPlan({
            op: "drop_table",
            table: table.name,
          }),
        }),
      );
      continue;
    }
    const columnsAfter = new Map(
      next.columns.map((column) => [column.name, column]),
    );
    for (const column of table.columns) {
      const replacement = columnsAfter.get(column.name);
      if (replacement === undefined) {
        findings.push(
          finding({
            id: "sql.column-removed",
            contract: "sql",
            detail: `Column "${table.name}.${column.name}" was removed`,
            remediation:
              "Remove code references first and use the phased rollout.",
            expandContractPlan: expandContractPlan({
              op: "drop_column",
              table: table.name,
              column: column.name,
            }),
          }),
        );
      } else if (replacement.type !== column.type) {
        findings.push(
          finding({
            id: "sql.column-type-changed",
            contract: "sql",
            severity: "hazard",
            detail: `Column "${table.name}.${column.name}" type ${column.type} -> ${replacement.type}`,
            remediation: "Use a new column with dual-write and backfill.",
            expandContractPlan: expandContractPlan({
              op: "alter_column_type",
              table: table.name,
              column: column.name,
              newType: replacement.type,
            }),
          }),
        );
      }
    }
  }

  for (const statement of after.statements) {
    switch (statement.op) {
      case "drop_table":
      case "drop_column":
      case "rename_column":
      case "alter_column_type": {
        findings.push(
          finding({
            id: `sql.${statement.op}`,
            contract: "sql",
            severity:
              statement.op === "alter_column_type" ? "hazard" : "breaking",
            detail: `Destructive migration statement: ${statement.op} on "${statement.table}"`,
            remediation: "Run the phased expand-and-contract rollout.",
            expandContractPlan: expandContractPlan(statement),
          }),
        );
        break;
      }
      case "add_column": {
        if (!statement.column.nullable && !statement.column.hasDefault) {
          findings.push(
            finding({
              id: "sql.add-not-null-without-default",
              contract: "sql",
              severity: "hazard",
              detail: `Column "${statement.table}.${statement.column.name}" added NOT NULL without a default`,
              remediation:
                "Add it nullable, backfill, then add the constraint.",
              expandContractPlan: expandContractPlan(statement),
            }),
          );
        }
        break;
      }
      case "create_index": {
        if (!statement.concurrent) {
          findings.push(
            finding({
              id: "sql.blocking-index-creation",
              contract: "sql",
              severity: "hazard",
              detail: `Non-concurrent index "${statement.name}" on "${statement.table}" can lock the table`,
              remediation:
                "Use CREATE INDEX CONCURRENTLY outside a transaction.",
              expandContractPlan: expandContractPlan(statement),
            }),
          );
        }
        break;
      }
      default:
        break;
    }
  }
  return result(findings);
}
