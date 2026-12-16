import type {
  SqlColumn,
  SqlContract,
  SqlStatement,
  SqlTable,
} from "../../domain/contracts/types.js";

function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of body) {
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
    }
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim() !== "") {
    parts.push(current.trim());
  }
  return parts;
}

function cleanIdentifier(identifier: string): string {
  return identifier.replace(/["`[\]]/g, "").trim();
}

function parseColumn(definition: string): SqlColumn | undefined {
  const match = /^(\w+)\s+([A-Za-z0-9_().,\s]+?)(?:\s+(.*))?$/i.exec(
    definition.trim(),
  );
  if (match === null) {
    return undefined;
  }
  const name = match[1] ?? "";
  if (/^(constraint|primary|foreign|unique|check|key|index)$/i.test(name)) {
    return undefined;
  }
  const rest = match[3] ?? "";
  return {
    name,
    type: (match[2] ?? "").trim().toLowerCase(),
    nullable: !/not\s+null/i.test(rest),
    hasDefault: /default/i.test(rest),
  };
}

function parseStatement(sql: string): SqlStatement {
  const normalized = sql.replace(/\s+/g, " ").trim();
  const createTable =
    /^create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."`[\]]+)\s*\(([\s\S]*)\)$/i.exec(
      normalized,
    );
  if (createTable !== null) {
    const columns = splitTopLevel(createTable[2] ?? "")
      .map(parseColumn)
      .filter((column): column is SqlColumn => column !== undefined);
    return {
      op: "create_table",
      table: cleanIdentifier(createTable[1] ?? ""),
      columns,
    };
  }
  const dropTable = /^drop\s+table\s+(?:if\s+exists\s+)?([\w."`[\]]+)/i.exec(
    normalized,
  );
  if (dropTable !== null) {
    return { op: "drop_table", table: cleanIdentifier(dropTable[1] ?? "") };
  }
  const index =
    /^create\s+(unique\s+)?index\s+(concurrently\s+)?(?:if\s+not\s+exists\s+)?(\w+)\s+on\s+([\w."`[\]]+)/i.exec(
      normalized,
    );
  if (index !== null) {
    return {
      op: "create_index",
      table: cleanIdentifier(index[4] ?? ""),
      name: index[3] ?? "",
      concurrent: index[2] !== undefined,
    };
  }
  const alterTable =
    /^alter\s+table\s+(?:only\s+)?([\w."`[\]]+)\s+([\s\S]+)$/i.exec(normalized);
  if (alterTable !== null) {
    const table = cleanIdentifier(alterTable[1] ?? "");
    const action = alterTable[2] ?? "";
    const addColumn = /^add\s+(?:column\s+)?([\w"`[\]]+)\s+([\s\S]+)$/i.exec(
      action,
    );
    if (addColumn !== null && !/^constraint/i.test(action)) {
      const column = parseColumn(`${addColumn[1]} ${addColumn[2]}`);
      if (column !== undefined) {
        return { op: "add_column", table, column };
      }
    }
    const dropColumn =
      /^drop\s+(?:column\s+)?(?:if\s+exists\s+)?([\w"`[\]]+)/i.exec(action);
    if (dropColumn !== null) {
      return {
        op: "drop_column",
        table,
        column: cleanIdentifier(dropColumn[1] ?? ""),
      };
    }
    const renameColumn =
      /^rename\s+(?:column\s+)?([\w"`[\]]+)\s+to\s+([\w"`[\]]+)/i.exec(action);
    if (renameColumn !== null) {
      return {
        op: "rename_column",
        table,
        from: cleanIdentifier(renameColumn[1] ?? ""),
        to: cleanIdentifier(renameColumn[2] ?? ""),
      };
    }
    const alterType =
      /^alter\s+(?:column\s+)?([\w"`[\]]+)\s+(?:type|set\s+data\s+type)\s+([\w().,\s[\]]+)$/i.exec(
        action,
      );
    if (alterType !== null) {
      return {
        op: "alter_column_type",
        table,
        column: cleanIdentifier(alterType[1] ?? ""),
        newType: (alterType[2] ?? "").trim().toLowerCase(),
      };
    }
  }
  return { op: "unknown", sql: normalized };
}

function splitStatements(sql: string): string[] {
  return sql
    .replace(/--[^\n]*/g, "")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");
}

/** Parse SQL DDL/migrations into tables plus structured statements. */
export function parseSql(content: string): SqlContract {
  const statements = splitStatements(content).map(parseStatement);
  const tables = new Map<string, SqlTable>();
  for (const statement of statements) {
    switch (statement.op) {
      case "create_table":
        tables.set(statement.table, {
          name: statement.table,
          columns: statement.columns,
        });
        break;
      case "drop_table":
        tables.delete(statement.table);
        break;
      case "add_column": {
        const table = tables.get(statement.table);
        if (table !== undefined) {
          table.columns = [
            ...table.columns.filter(
              (column) => column.name !== statement.column.name,
            ),
            statement.column,
          ];
        }
        break;
      }
      case "drop_column": {
        const table = tables.get(statement.table);
        if (table !== undefined) {
          table.columns = table.columns.filter(
            (column) => column.name !== statement.column,
          );
        }
        break;
      }
      case "rename_column": {
        const table = tables.get(statement.table);
        const column = table?.columns.find(
          (candidate) => candidate.name === statement.from,
        );
        if (table !== undefined && column !== undefined) {
          column.name = statement.to;
        }
        break;
      }
      case "alter_column_type": {
        const table = tables.get(statement.table);
        const column = table?.columns.find(
          (candidate) => candidate.name === statement.column,
        );
        if (column !== undefined) {
          column.type = statement.newType;
        }
        break;
      }
      default:
        break;
    }
  }
  return { tables: [...tables.values()], statements };
}
