import { describe, expect, it } from "vitest";
import { parseSql } from "../../../src/analyzers/contracts/sql-parser.js";
import {
  checkJsonSchemaCompatibility,
  checkOpenApiCompatibility,
  checkProtoCompatibility,
  checkSqlCompatibility,
} from "../../../src/domain/contracts/compat-checker.js";
import type {
  JsonSchemaContract,
  OpenApiContract,
  ProtoContract,
} from "../../../src/domain/contracts/types.js";

const protoBefore: ProtoContract = {
  packageName: "acme.ledger.v1",
  messages: [
    {
      name: "Account",
      fields: [
        { name: "id", number: 1, type: "string", label: "singular" },
        { name: "balance", number: 2, type: "int64", label: "optional" },
      ],
      reservedNumbers: [],
      reservedNames: [],
    },
  ],
  enums: [{ name: "Status", values: [{ name: "OPEN", number: 1 }] }],
  services: [
    {
      name: "Ledger",
      rpcs: [{ name: "Get", input: "GetRequest", output: "Account" }],
    },
  ],
};

describe("checkProtoCompatibility", () => {
  it("flags a deleted field number without reserved, type change and enum removal", () => {
    const after: ProtoContract = {
      ...protoBefore,
      messages: [
        {
          name: "Account",
          fields: [
            { name: "balance", number: 2, type: "string", label: "optional" },
          ],
          reservedNumbers: [],
          reservedNames: [],
        },
      ],
      enums: [{ name: "Status", values: [] }],
    };
    const result = checkProtoCompatibility(protoBefore, after);
    expect(result.compatible).toBe(false);
    const ids = result.findings.map((finding) => finding.id);
    expect(ids).toContain("proto.field-number-deleted");
    expect(ids).toContain("proto.field-type-changed");
    expect(ids).toContain("proto.enum-value-removed");
  });

  it("accepts added optional fields and reserved deletions", () => {
    const after: ProtoContract = {
      ...protoBefore,
      messages: [
        {
          name: "Account",
          fields: [
            { name: "balance", number: 2, type: "int64", label: "optional" },
            { name: "nickname", number: 3, type: "string", label: "optional" },
          ],
          reservedNumbers: [1],
          reservedNames: ["id"],
        },
      ],
    };
    const result = checkProtoCompatibility(protoBefore, after);
    expect(result.compatible).toBe(true);
  });

  it("flags package and rpc signature changes", () => {
    const after: ProtoContract = {
      ...protoBefore,
      packageName: "acme.ledger.v2",
      services: [
        {
          name: "Ledger",
          rpcs: [{ name: "Get", input: "GetRequest", output: "AccountDto" }],
        },
      ],
    };
    const ids = checkProtoCompatibility(protoBefore, after).findings.map(
      (finding) => finding.id,
    );
    expect(ids).toContain("proto.package-renamed");
    expect(ids).toContain("proto.rpc-signature-changed");
  });
});

const openApiBefore: OpenApiContract = {
  version: "3.0.0",
  operations: [
    {
      path: "/accounts",
      method: "post",
      requestRequired: ["name"],
      responseFields: ["id", "name", "status"],
      enums: { status: ["OPEN", "CLOSED"] },
    },
  ],
};

describe("checkOpenApiCompatibility", () => {
  it("flags removed endpoints, new required fields, removed response fields and narrowed enums", () => {
    const after: OpenApiContract = {
      version: "3.0.0",
      operations: [
        {
          path: "/accounts",
          method: "post",
          requestRequired: ["name", "currency"],
          responseFields: ["id"],
          enums: { status: ["OPEN"] },
        },
        {
          path: "/health",
          method: "get",
          requestRequired: [],
          responseFields: [],
          enums: {},
        },
      ],
    };
    const result = checkOpenApiCompatibility(openApiBefore, after);
    expect(result.compatible).toBe(false);
    const ids = result.findings.map((finding) => finding.id);
    expect(ids).toContain("openapi.required-request-field-added");
    expect(ids).toContain("openapi.response-field-removed");
    expect(ids).toContain("openapi.enum-narrowed");

    const removed = checkOpenApiCompatibility(openApiBefore, {
      operations: [],
    });
    expect(removed.findings[0]?.id).toBe("openapi.operation-removed");
  });

  it("accepts backward-compatible additions", () => {
    const after: OpenApiContract = {
      operations: [
        {
          path: "/accounts",
          method: "post",
          requestRequired: ["name"],
          responseFields: ["id", "name", "status", "createdAt"],
          enums: { status: ["OPEN", "CLOSED", "PENDING"] },
        },
      ],
    };
    expect(checkOpenApiCompatibility(openApiBefore, after).compatible).toBe(
      true,
    );
  });
});

const schemaBefore: JsonSchemaContract = {
  name: "OrderCreated",
  required: ["orderId"],
  properties: {
    orderId: { type: "string" },
    status: { type: "string", enum: ["NEW", "PAID"] },
    amount: { type: "number" },
  },
};

describe("checkJsonSchemaCompatibility", () => {
  it("flags removed properties, new required fields, type changes and narrowed enums", () => {
    const after: JsonSchemaContract = {
      name: "OrderCreated",
      required: ["orderId", "currency"],
      properties: {
        orderId: { type: "number" },
        status: { type: "string", enum: ["NEW"] },
      },
    };
    const ids = checkJsonSchemaCompatibility(schemaBefore, after).findings.map(
      (finding) => finding.id,
    );
    expect(ids).toEqual(
      expect.arrayContaining([
        "schema.property-removed",
        "schema.required-property-added",
        "schema.property-type-changed",
        "schema.enum-narrowed",
      ]),
    );
  });

  it("accepts widening", () => {
    const after: JsonSchemaContract = {
      name: "OrderCreated",
      required: [],
      properties: {
        orderId: { type: "string" },
        status: { type: "string", enum: ["NEW", "PAID", "REFUNDED"] },
        amount: { type: "number" },
        note: { type: "string" },
      },
    };
    expect(checkJsonSchemaCompatibility(schemaBefore, after).compatible).toBe(
      true,
    );
  });
});

describe("checkSqlCompatibility", () => {
  const baseline = `
    CREATE TABLE users (
      id INTEGER NOT NULL,
      email TEXT,
      name TEXT
    );
  `;

  it("flags dropped columns and prescribes expand-and-contract", () => {
    const after = parseSql(`${baseline}\nALTER TABLE users DROP COLUMN email;`);
    const result = checkSqlCompatibility(parseSql(baseline), after);
    expect(result.compatible).toBe(false);
    const dropped = result.findings.find(
      (finding) => finding.id === "sql.drop_column",
    );
    expect(dropped?.expandContractPlan?.map((step) => step.phase)).toEqual([
      "expand",
      "migrate",
      "contract",
    ]);
  });

  it("flags NOT NULL columns without defaults and blocking index creation", () => {
    const after = parseSql(`
      ${baseline}
      ALTER TABLE users ADD COLUMN tenant_id UUID NOT NULL;
      CREATE INDEX idx_users_email ON users (email);
    `);
    const result = checkSqlCompatibility(parseSql(baseline), after);
    const ids = result.findings.map((finding) => finding.id);
    expect(ids).toContain("sql.add-not-null-without-default");
    expect(ids).toContain("sql.blocking-index-creation");
    for (const finding of result.findings) {
      expect(finding.expandContractPlan?.length).toBeGreaterThan(0);
    }
  });

  it("accepts nullable additions and concurrent indexes", () => {
    const after = parseSql(`
      ${baseline}
      ALTER TABLE users ADD COLUMN tenant_id UUID;
      CREATE INDEX CONCURRENTLY idx_users_email ON users (email);
    `);
    const result = checkSqlCompatibility(parseSql(baseline), after);
    expect(result.compatible).toBe(true);
    expect(result.findings).toEqual([]);
  });
});
