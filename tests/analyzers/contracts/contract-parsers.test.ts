import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseAsyncApi } from "../../../src/analyzers/contracts/asyncapi-parser.js";
import { ContractParseError } from "../../../src/analyzers/contracts/contract-error.js";
import { parseOpenApi } from "../../../src/analyzers/contracts/openapi-parser.js";
import { parseProto } from "../../../src/analyzers/contracts/proto-parser.js";
import { parseSql } from "../../../src/analyzers/contracts/sql-parser.js";

const cleanup: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "eb-contracts-"));
  cleanup.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("proto-parser", () => {
  it("parses package, messages, reserved, enums and services", () => {
    const contract = parseProto(`
syntax = "proto3";
package acme.ledger.v1;

message Account {
  reserved 4, 9 to 10;
  reserved "legacy_id";
  string id = 1;
  optional int64 balance = 2;
  repeated Entry entries = 3;
  Account nested = 11;
}

enum Status {
  STATUS_UNSPECIFIED = 0;
  OPEN = 1;
}

service LedgerService {
  rpc GetAccount(GetAccountRequest) returns (Account);
}
`);
    expect(contract.packageName).toBe("acme.ledger.v1");
    const account = contract.messages.find(
      (message) => message.name === "Account",
    );
    expect(account?.fields.map((field) => field.number)).toEqual([1, 2, 3, 11]);
    expect(account?.fields.find((field) => field.number === 3)?.label).toBe(
      "repeated",
    );
    expect(account?.reservedNumbers).toEqual([4, 9, 10]);
    expect(account?.reservedNames).toEqual(["legacy_id"]);
    expect(contract.enums[0]?.values).toHaveLength(2);
    expect(contract.services[0]?.rpcs[0]).toMatchObject({
      name: "GetAccount",
      input: "GetAccountRequest",
      output: "Account",
    });
  });

  it("rejects empty or non-proto content", () => {
    expect(() => parseProto("")).toThrow(ContractParseError);
    expect(() => parseProto("hello world")).toThrow(ContractParseError);
  });
});

describe("openapi-parser", () => {
  const spec = `openapi: 3.0.3
info: { title: Ledger, version: "1" }
paths:
  /accounts:
    post:
      requestBody:
        content:
          application/json:
            schema:
              type: object
              required: [name]
              properties:
                name: { type: string }
      responses:
        "200":
          content:
            application/json:
              schema:
                type: object
                properties:
                  id: { type: string }
                  status: { type: string, enum: [OPEN, CLOSED] }
`;

  it("parses operations, required request fields, response fields and enums", () => {
    const contract = parseOpenApi(spec);
    expect(contract.version).toBe("3.0.3");
    expect(contract.operations).toHaveLength(1);
    const operation = contract.operations[0];
    expect(operation?.path).toBe("/accounts");
    expect(operation?.method).toBe("post");
    expect(operation?.requestRequired).toEqual(["name"]);
    expect(operation?.responseFields).toEqual(["id", "status"]);
    expect(operation?.enums.status).toEqual(["OPEN", "CLOSED"]);
  });

  it("resolves internal and local-file $refs", () => {
    const internal = parseOpenApi(`${spec}
components:
  schemas:
    Account:
      type: object
      properties:
        id: { type: string }
`);
    expect(internal.operations[0]?.path).toBe("/accounts");

    const dir = makeTempDir();
    mkdirSync(join(dir, "schemas"), { recursive: true });
    writeFileSync(
      join(dir, "schemas", "user.yaml"),
      `User:
  type: object
  required: [id]
  properties:
    id: { type: string }
`,
    );
    const mainPath = join(dir, "main.yaml");
    const withFileRef = parseOpenApi(
      `openapi: 3.0.3
paths:
  /users:
    get:
      responses:
        "200":
          content:
            application/json:
              schema:
                $ref: "./schemas/user.yaml#/User"
`,
      { filePath: mainPath, repoRoot: dir },
    );
    expect(withFileRef.operations[0]?.responseFields).toEqual(["id"]);
  });

  it("rejects remote $refs without network access", () => {
    const remote = `${spec}
components:
  schemas:
    Evil:
      $ref: https://evil.example/schema.json
`;
    expect(() => parseOpenApi(remote)).toThrow(/Remote \$ref is not allowed/);
  });

  it("rejects local $refs escaping the workspace root", () => {
    const dir = makeTempDir();
    const mainPath = join(dir, "main.yaml");
    expect(() =>
      parseOpenApi(
        `openapi: 3.0.3
paths:
  /x:
    get:
      responses:
        "200":
          content:
            application/json:
              schema:
                $ref: "../../etc/passwd#/x"
`,
        { filePath: mainPath, repoRoot: join(dir, "nested") },
      ),
    ).toThrow();
  });

  it("rejects non-OpenAPI documents", () => {
    expect(() => parseOpenApi("foo: bar")).toThrow(ContractParseError);
  });
});

describe("asyncapi-parser", () => {
  it("extracts event payload schemas from channels and components", () => {
    const contracts = parseAsyncApi(`
asyncapi: 3.0.0
channels:
  orders.created:
    publish:
      message:
        payload:
          type: object
          required: [orderId]
          properties:
            orderId: { type: string }
            status: { type: string, enum: [NEW, PAID] }
components:
  schemas:
    Shared:
      type: object
      required: [id]
      properties:
        id: { type: string }
`);
    const channel = contracts.find(
      (contract) => contract.name === "orders.created:publish",
    );
    expect(channel?.required).toEqual(["orderId"]);
    expect(channel?.properties.status?.enum).toEqual(["NEW", "PAID"]);
    expect(contracts.some((contract) => contract.name === "Shared")).toBe(true);
  });
});

describe("sql-parser", () => {
  it("parses tables and structured statements", () => {
    const contract = parseSql(`
      CREATE TABLE users (
        id INTEGER NOT NULL,
        email TEXT,
        name VARCHAR(120) DEFAULT 'anon'
      );
      ALTER TABLE users ADD COLUMN tenant_id UUID NOT NULL;
      ALTER TABLE users RENAME COLUMN name TO display_name;
      CREATE INDEX CONCURRENTLY idx_users_email ON users (email);
      DROP TABLE legacy;
    `);
    const users = contract.tables.find((table) => table.name === "users");
    expect(users?.columns.map((column) => column.name)).toEqual([
      "id",
      "email",
      "display_name",
      "tenant_id",
    ]);
    expect(
      users?.columns.find((column) => column.name === "id")?.nullable,
    ).toBe(false);
    expect(
      users?.columns.find((column) => column.name === "display_name")
        ?.hasDefault,
    ).toBe(true);
    expect(contract.statements.map((statement) => statement.op)).toEqual([
      "create_table",
      "add_column",
      "rename_column",
      "create_index",
      "drop_table",
    ]);
    expect(contract.tables.some((table) => table.name === "legacy")).toBe(
      false,
    );
  });
});
