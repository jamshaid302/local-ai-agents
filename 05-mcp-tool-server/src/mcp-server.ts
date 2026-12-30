import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import { DatabaseSync } from "node:sqlite";

const WORKSPACE_ROOT = path.resolve(process.cwd(), "workspace");
const DB_PATH = path.resolve(process.cwd(), "data/ops.db");

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
}

// ============================================================================
// 1. SANDBOXED TOOL & RESOURCE IMPLEMENTATIONS
// ============================================================================

function resolveSafeWorkspacePath(relPath: string): string {
  const target = path.resolve(WORKSPACE_ROOT, (relPath || ".").trim());
  const rootWithSep = WORKSPACE_ROOT.endsWith(path.sep)
    ? WORKSPACE_ROOT
    : WORKSPACE_ROOT + path.sep;
  if (target !== WORKSPACE_ROOT && !target.startsWith(rootWithSep)) {
    throw new Error(`SECURITY_VIOLATION: Path '${relPath}' escapes workspace.`);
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

const MCP_TOOLS = [
  {
    name: "search_workspace_logs",
    description:
      "Searches all files inside workspace/ for a keyword and returns matching file and line numbers.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description:
            "Keyword like 'ERROR', 'payments-api', or 'poolTimeoutMs'",
        },
      },
      required: ["pattern"],
    },
  },
  {
    name: "read_workspace_file",
    description:
      "Reads numbered lines (default 1-50) from a file inside workspace/.",
    inputSchema: {
      type: "object",
      properties: {
        relativePath: {
          type: "string",
          description: "e.g. 'logs/checkout.log' or 'config/service.json'",
        },
        startLine: {
          type: "number",
          description: "1-based start line (default 1)",
        },
        endLine: {
          type: "number",
          description: "1-based end line (default 50)",
        },
      },
      required: ["relativePath"],
    },
  },
  {
    name: "list_sql_tables",
    description:
      "Lists tables and columns in the read-only SQLite operations database.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "run_readonly_sql",
    description:
      "Executes a read-only SELECT or WITH SQLite query against data/ops.db.",
    inputSchema: {
      type: "object",
      properties: {
        sql: { type: "string", description: "Valid SQLite SELECT query" },
      },
      required: ["sql"],
    },
  },
];

const MCP_RESOURCES = [
  {
    uri: "ops://workspace/logs/checkout.log",
    name: "Checkout Service Log",
    description: "Application log for payments-api checkout worker",
    mimeType: "text/plain",
  },
  {
    uri: "ops://workspace/config/service.json",
    name: "Payments Service Config",
    description: "Runtime JSON configuration for payments-api",
    mimeType: "application/json",
  },
];

function executeMcpTool(
  name: string,
  args: Record<string, unknown>,
): { text: string; isError?: boolean } {
  try {
    if (name === "search_workspace_logs") {
      const needle = String(args.pattern ?? "")
        .trim()
        .toLowerCase();
      if (!needle)
        return {
          text: JSON.stringify({ error: "Missing 'pattern'." }),
          isError: true,
        };
      const matches: { file: string; line: number; text: string }[] = [];
      for (const file of collectFiles(WORKSPACE_ROOT)) {
        const lines = fs.readFileSync(file, "utf-8").split("\n");
        const rel = path.relative(WORKSPACE_ROOT, file);
        lines.forEach((line, i) => {
          if (line.toLowerCase().includes(needle) && matches.length < 25) {
            matches.push({ file: rel, line: i + 1, text: line.trim() });
          }
        });
      }
      return { text: JSON.stringify({ matches }) };
    }

    if (name === "read_workspace_file") {
      const rel = String(args.relativePath ?? "").trim();
      const target = resolveSafeWorkspacePath(rel);
      if (!fs.existsSync(target)) {
        return {
          text: JSON.stringify({ error: `File '${rel}' not found.` }),
          isError: true,
        };
      }
      const lines = fs.readFileSync(target, "utf-8").split("\n");
      const start = Math.max(1, Number(args.startLine) || 1);
      const end = Math.min(
        lines.length,
        Number(args.endLine) || 50,
        start + 59,
      );
      const content = lines
        .slice(start - 1, end)
        .map((l, i) => `${start + i} | ${l}`)
        .join("\n");
      return {
        text: JSON.stringify({
          file: rel,
          showingLines: `${start}-${end}`,
          content,
        }),
      };
    }

    if (name === "list_sql_tables") {
      if (!fs.existsSync(DB_PATH))
        return {
          text: JSON.stringify({ error: "DB not seeded." }),
          isError: true,
        };
      const db = new DatabaseSync(DB_PATH, { readOnly: true });
      try {
        const tables = db
          .prepare(
            `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
          )
          .all() as { name: string }[];
        const schema = tables.map((t) => ({
          table: t.name,
          columns: db.prepare(`PRAGMA table_info(${t.name})`).all(),
        }));
        return { text: JSON.stringify({ schema }) };
      } finally {
        db.close();
      }
    }

    if (name === "run_readonly_sql") {
      if (!fs.existsSync(DB_PATH))
        return {
          text: JSON.stringify({ error: "DB not seeded." }),
          isError: true,
        };
      const sql = String(args.sql ?? "")
        .trim()
        .replace(/;+\s*$/, "");
      if (!sql || sql.includes(";") || !/^(select|with)\b/i.test(sql)) {
        return {
          text: JSON.stringify({
            error: "SECURITY_VIOLATION: Only single SELECT/WITH allowed.",
          }),
          isError: true,
        };
      }
      if (
        /\b(drop|delete|update|insert|alter|create|replace|attach|pragma)\b/i.test(
          sql,
        )
      ) {
        return {
          text: JSON.stringify({
            error: "SECURITY_VIOLATION: Mutating SQL forbidden.",
          }),
          isError: true,
        };
      }
      const db = new DatabaseSync(DB_PATH, { readOnly: true });
      try {
        const rows = db.prepare(sql).all();
        return {
          text: JSON.stringify({
            sqlExecuted: sql,
            rowCount: rows.length,
            rows: rows.slice(0, 50),
          }),
        };
      } finally {
        db.close();
      }
    }

    return {
      text: JSON.stringify({ error: `Unknown MCP tool '${name}'.` }),
      isError: true,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { text: JSON.stringify({ error: msg }), isError: true };
  }
}

// ============================================================================
// 2. JSON-RPC 2.0 OVER STDIO TRANSPORT LOOP
// ============================================================================

function sendResponse(id: number | string, result: unknown): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}

function sendError(id: number | string, code: number, message: string): void {
  process.stdout.write(
    JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n",
  );
}

console.error("[MCP Server] Ready on stdio (protocol 2024-11-05).");

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  if (!line.trim()) return;
  let req: JsonRpcRequest;
  try {
    req = JSON.parse(line) as JsonRpcRequest;
  } catch {
    return;
  }

  // Notifications (no id) expect no JSON-RPC response
  if (req.id === undefined || req.id === null) {
    if (req.method === "notifications/initialized") {
      console.error("[MCP Server] Client handshake complete.");
    }
    return;
  }

  const { id, method, params = {} } = req;

  if (method === "initialize") {
    return sendResponse(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {}, resources: {} },
      serverInfo: { name: "local-ops-mcp-server", version: "1.0.0" },
    });
  }

  if (method === "ping") {
    return sendResponse(id, {});
  }

  if (method === "tools/list") {
    return sendResponse(id, { tools: MCP_TOOLS });
  }

  if (method === "tools/call") {
    const toolName = String(params.name || "");
    const toolArgs = (params.arguments as Record<string, unknown>) || {};
    console.error(`[MCP Server] Executing tools/call -> ${toolName}`);
    const out = executeMcpTool(toolName, toolArgs);
    return sendResponse(id, {
      content: [{ type: "text", text: out.text }],
      ...(out.isError ? { isError: true } : {}),
    });
  }

  if (method === "resources/list") {
    return sendResponse(id, { resources: MCP_RESOURCES });
  }

  if (method === "resources/read") {
    const uri = String(params.uri || "");
    const prefix = "ops://workspace/";
    if (!uri.startsWith(prefix)) {
      return sendError(id, -32602, `Unsupported resource URI: ${uri}`);
    }
    try {
      const rel = uri.slice(prefix.length);
      const target = resolveSafeWorkspacePath(rel);
      const text = fs.readFileSync(target, "utf-8");
      const meta = MCP_RESOURCES.find((r) => r.uri === uri);
      return sendResponse(id, {
        contents: [{ uri, mimeType: meta?.mimeType || "text/plain", text }],
      });
    } catch (err: unknown) {
      return sendError(
        id,
        -32603,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  return sendError(id, -32601, `Method not found: ${method}`);
});
