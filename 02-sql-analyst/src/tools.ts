import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const DB_PATH = path.resolve(process.cwd(), "data/ops.db");
const MAX_ROWS = 50;

export interface OllamaToolSchema {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, { type: string; description: string }>;
      required: string[];
    };
  };
}

function openReadOnlyDb(): DatabaseSync {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(
      `Database not found at ${DB_PATH}. Run 'npm run seed' first.`,
    );
  }
  return new DatabaseSync(DB_PATH, { readOnly: true });
}

/**
 * Layer 1 Guardrail: Only single SELECT / WITH read-only statements are permitted.
 */
function validateReadOnlySql(rawSql: string): string {
  const cleaned = rawSql.trim().replace(/;+\s*$/, "");

  if (!cleaned) throw new Error("SQL query cannot be empty.");

  // Block stacked multi-statement injection like: SELECT 1; DROP TABLE incidents
  if (cleaned.includes(";"))
    throw new Error(
      "SECURITY_VIOLATION: Stacked multi-statement SQL is forbidden.",
    );

  if (!/^(select|with)\b/i.test(cleaned))
    throw new Error(
      "SECURITY_VIOLATION: Only SELECT or WITH read-only queries are allowed.",
    );

  const forbidden =
    /\b(drop|delete|update|insert|alter|create|replace|truncate|attach|detach|pragma|vacuum|reindex)\b/i;
  if (forbidden.test(cleaned)) {
    throw new Error(
      "SECURITY_VIOLATION: Mutating or administrative SQL keywords are forbidden.",
    );
  }

  return cleaned;
}

function listTables(): string {
  const db = openReadOnlyDb();

  try {
    const rows = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all() as { name: string }[];

    return JSON.stringify({ tables: rows.map((r) => r.name) });
  } finally {
    db.close();
  }
}

function describeTable(args: Record<string, unknown>): string {
  const tableName = String(args.tableName ?? "").trim();

  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) {
    return JSON.stringify({
      error: `Invalid table name '${tableName}'. Call list_tables first.`,
    });
  }

  const db = openReadOnlyDb();

  try {
    const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as {
      name: string;
      type: string;
      notnull: number;
      pk: number;
    }[];

    if (columns.length === 0) {
      return JSON.stringify({
        error: `Table '${tableName}' does not exist. Call list_tables() to see valid table names.`,
      });
    }

    return JSON.stringify({
      table: tableName,
      columns: columns.map((c) => ({
        name: c.name,
        type: c.type,
        primaryKey: c.pk === 1,
        required: c.notnull === 1,
      })),
    });
  } finally {
    db.close();
  }
}

function runReadonlySql(args: Record<string, unknown>): string {
  const rawSql = String(args.sql ?? "");
  const safeSql = validateReadOnlySql(rawSql);

  const db = openReadOnlyDb();
  try {
    const allRows = db.prepare(safeSql).all() as Record<string, unknown>[];
    const truncated = allRows.length > MAX_ROWS;
    const rows = allRows.slice(0, MAX_ROWS);

    return JSON.stringify({
      sqlExecuted: safeSql,
      rowCount: rows.length,
      truncated,
      rows,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);

    return JSON.stringify({
      error: `SQL execution failed: ${msg}`,
      hint: "Use list_tables and describe_table to verify exact table and column names, then rewrite your SQL.",
    });
  } finally {
    db.close();
  }
}

export const TOOL_SCHEMAS: OllamaToolSchema[] = [
  {
    type: "function",
    function: {
      name: "list_tables",
      description:
        "Lists all tables available in the SQLite operations database.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "describe_table",
      description:
        "Returns exact column names and types for a given SQLite table.",
      parameters: {
        type: "object",
        properties: {
          tableName: {
            type: "string",
            description:
              "Exact table name, e.g. 'services', 'deployments', or 'incidents'",
          },
        },
        required: ["tableName"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_readonly_sql",
      description:
        "Executes a read-only SELECT or WITH SQLite query and returns up to 50 rows.",
      parameters: {
        type: "object",
        properties: {
          sql: {
            type: "string",
            description:
              "Valid SQLite SELECT query using verified table and column names",
          },
        },
        required: ["sql"],
      },
    },
  },
];

export function executeSqlTool(
  name: string,
  args: Record<string, unknown>,
): string {
  try {
    switch (name) {
      case "list_tables":
        return listTables();
      case "describe_table":
        return describeTable(args);
      case "run_readonly_sql":
        return runReadonlySql(args);
      default:
        return JSON.stringify({
          error: `Unknown tool '${name}'. Choose from: list_tables, describe_table, run_readonly_sql.`,
        });
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return JSON.stringify({ error: msg });
  }
}
