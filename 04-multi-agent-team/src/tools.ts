import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

const WORKSPACE_ROOT = path.resolve(process.cwd(), "workspace");
const DB_PATH = path.resolve(process.cwd(), "data/ops.db");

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

// ============================================================================
// DOMAIN 1: SCOPED FILESYSTEM TOOLS (FOR LOG SPECIALIST ONLY)
// ============================================================================

function resolveSafePath(userInput: string): string {
  const target = path.resolve(WORKSPACE_ROOT, (userInput || ".").trim());
  const rootWithSep = WORKSPACE_ROOT.endsWith(path.sep)
    ? WORKSPACE_ROOT
    : WORKSPACE_ROOT + path.sep;
  if (target !== WORKSPACE_ROOT && !target.startsWith(rootWithSep)) {
    throw new Error(
      `SECURITY_VIOLATION: Path '${userInput}' escapes workspace.`,
    );
  }
  return target;
}

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectFiles(full));
    else if (entry.isFile()) results.push(full);
  }
  return results;
}

export const LOG_TOOL_SCHEMAS: OllamaToolSchema[] = [
  {
    type: "function",
    function: {
      name: "list_directory",
      description: "Lists files and folders inside the incident workspace.",
      parameters: {
        type: "object",
        properties: {
          relativePath: { type: "string", description: "e.g. '.' or 'logs'" },
        },
        required: ["relativePath"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_in_files",
      description:
        "Searches workspace files for a keyword and returns matching file and line numbers.",
      parameters: {
        type: "object",
        properties: {
          pattern: {
            type: "string",
            description: "Keyword like 'ERROR' or 'payments-api'",
          },
        },
        required: ["pattern"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file_lines",
      description: "Reads up to 60 numbered lines from a file in workspace.",
      parameters: {
        type: "object",
        properties: {
          relativePath: {
            type: "string",
            description: "e.g. 'logs/checkout.log' or 'config/service.json'",
          },
          startLine: { type: "number", description: "1-based start line" },
          endLine: { type: "number", description: "1-based end line" },
        },
        required: ["relativePath"],
      },
    },
  },
];

export function executeLogTool(
  name: string,
  args: Record<string, unknown>,
): string {
  try {
    if (name === "list_directory") {
      const rel = String(args.relativePath ?? ".");
      const target = resolveSafePath(rel);
      const entries = fs
        .readdirSync(target, { withFileTypes: true })
        .map((e) => ({
          name: e.name,
          type: e.isDirectory() ? "directory" : "file",
        }));
      return JSON.stringify({ path: rel, entries });
    }
    if (name === "search_in_files") {
      const needle = String(args.pattern ?? "")
        .trim()
        .toLowerCase();
      if (!needle) return JSON.stringify({ error: "Missing 'pattern'." });
      const matches: { file: string; line: number; text: string }[] = [];
      for (const f of collectFiles(WORKSPACE_ROOT)) {
        const lines = fs.readFileSync(f, "utf-8").split("\n");
        const rel = path.relative(WORKSPACE_ROOT, f);
        lines.forEach((l: string, idx: number) => {
          if (l.toLowerCase().includes(needle) && matches.length < 25) {
            matches.push({ file: rel, line: idx + 1, text: l.trim() });
          }
        });
      }
      return JSON.stringify({ matches });
    }
    if (name === "read_file_lines") {
      const rel = String(args.relativePath ?? "");
      const target = resolveSafePath(rel);
      if (!fs.existsSync(target))
        return JSON.stringify({ error: `File '${rel}' not found.` });
      const lines = fs.readFileSync(target, "utf-8").split("\n");
      const start = Math.max(1, Number(args.startLine) || 1);
      const end = Math.min(
        lines.length,
        Number(args.endLine) || start + 59,
        start + 59,
      );
      const numbered = lines
        .slice(start - 1, end)
        .map((l: string, i: number) => `${start + i} | ${l}`)
        .join("\n");
      return JSON.stringify({
        file: rel,
        showingLines: `${start}-${end}`,
        content: numbered,
      });
    }
    return JSON.stringify({ error: `Unknown log tool '${name}'.` });
  } catch (err: unknown) {
    return JSON.stringify({
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// ============================================================================
// DOMAIN 2: SCOPED READ-ONLY SQLITE TOOLS (FOR SQL ANALYST ONLY)
// ============================================================================

function openReadOnlyDb(): DatabaseSync {
  if (!fs.existsSync(DB_PATH))
    throw new Error(`DB missing at ${DB_PATH}. Run 'npm run seed' first.`);
  return new DatabaseSync(DB_PATH, { readOnly: true });
}

export const SQL_TOOL_SCHEMAS: OllamaToolSchema[] = [
  {
    type: "function",
    function: {
      name: "list_tables",
      description: "Lists all tables in the SQLite ops database.",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "describe_table",
      description: "Returns column names and types for a table.",
      parameters: {
        type: "object",
        properties: {
          tableName: {
            type: "string",
            description: "e.g. 'services', 'deployments', 'incidents'",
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
      description: "Executes a read-only SELECT or WITH SQLite query.",
      parameters: {
        type: "object",
        properties: {
          sql: { type: "string", description: "Valid SQLite SELECT query" },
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
    const db = openReadOnlyDb();
    try {
      if (name === "list_tables") {
        const rows = db
          .prepare(
            `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
          )
          .all() as { name: string }[];
        return JSON.stringify({ tables: rows.map((r) => r.name) });
      }
      if (name === "describe_table") {
        const table = String(args.tableName ?? "").trim();
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table))
          return JSON.stringify({ error: `Invalid table '${table}'.` });
        const cols = db.prepare(`PRAGMA table_info(${table})`).all();
        return JSON.stringify({ table, columns: cols });
      }
      if (name === "run_readonly_sql") {
        const sql = String(args.sql ?? "")
          .trim()
          .replace(/;+\s*$/, "");
        if (!sql || sql.includes(";") || !/^(select|with)\b/i.test(sql)) {
          throw new Error(
            "SECURITY_VIOLATION: Only single SELECT/WITH queries are allowed.",
          );
        }
        if (
          /\b(drop|delete|update|insert|alter|create|replace|attach|pragma)\b/i.test(
            sql,
          )
        ) {
          throw new Error("SECURITY_VIOLATION: Mutating SQL is forbidden.");
        }
        const rows = db.prepare(sql).all();
        return JSON.stringify({
          sqlExecuted: sql,
          rowCount: rows.length,
          rows: rows.slice(0, 50),
        });
      }
      return JSON.stringify({ error: `Unknown SQL tool '${name}'.` });
    } finally {
      db.close();
    }
  } catch (err: unknown) {
    return JSON.stringify({
      error: err instanceof Error ? err.message : String(err),
      hint: "Verify table/column names with list_tables and describe_table before retrying.",
    });
  }
}
