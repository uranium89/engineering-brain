/** Normalized contract models shared by parsers and compatibility rules. */

export type ContractKind =
  "protobuf" | "openapi" | "asyncapi" | "json-schema" | "sql";

export interface ProtoField {
  name: string;
  number: number;
  type: string;
  label: "optional" | "repeated" | "required" | "singular";
}

export interface ProtoMessage {
  name: string;
  fields: ProtoField[];
  reservedNumbers: number[];
  reservedNames: string[];
}

export interface ProtoEnum {
  name: string;
  values: Array<{ name: string; number: number }>;
}

export interface ProtoService {
  name: string;
  rpcs: Array<{ name: string; input: string; output: string }>;
}

export interface ProtoContract {
  packageName?: string;
  messages: ProtoMessage[];
  enums: ProtoEnum[];
  services: ProtoService[];
}

export interface OpenApiOperation {
  path: string;
  method: string;
  requestRequired: string[];
  responseFields: string[];
  /** property path -> allowed enum values */
  enums: Record<string, string[]>;
}

export interface OpenApiContract {
  version?: string;
  operations: OpenApiOperation[];
}

export interface JsonSchemaProperty {
  type?: string;
  enum?: string[];
}

export interface JsonSchemaContract {
  name: string;
  required: string[];
  properties: Record<string, JsonSchemaProperty>;
}

export type SqlStatement =
  | { op: "create_table"; table: string; columns: SqlColumn[] }
  | { op: "drop_table"; table: string }
  | { op: "add_column"; table: string; column: SqlColumn }
  | { op: "drop_column"; table: string; column: string }
  | { op: "rename_column"; table: string; from: string; to: string }
  | { op: "alter_column_type"; table: string; column: string; newType: string }
  | { op: "create_index"; table: string; name: string; concurrent: boolean }
  | { op: "unknown"; sql: string };

export interface SqlColumn {
  name: string;
  type: string;
  nullable: boolean;
  hasDefault: boolean;
}

export interface SqlTable {
  name: string;
  columns: SqlColumn[];
}

export interface SqlContract {
  tables: SqlTable[];
  statements: SqlStatement[];
}

export type ContractSeverity = "breaking" | "hazard" | "compatible";

export interface ExpandContractStep {
  phase: "expand" | "migrate" | "contract";
  step: string;
}

export interface ContractFinding {
  id: string;
  contract: ContractKind;
  severity: ContractSeverity;
  detail: string;
  remediation: string;
  expandContractPlan?: ExpandContractStep[];
}

export interface ContractCheckResult {
  compatible: boolean;
  findings: ContractFinding[];
}
