import * as fs from "node:fs";
import * as path from "node:path";

export const SANDBOX_ROOT = path.resolve(process.cwd(), "sample-workspace");
const MAX_READ_LINES = 60;
const MAX_SEARCH_MATCHES = 25;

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

/**
 * Security Boundary: Ensures every path stays strictly inside SANDBOX_ROOT.
 * Blocks attempts like "../../package.json" or "/etc/passwd".
 */
function resolveSafePath(userInputPath: string): string {
  const cleaned = (userInputPath || ".").trim();
  const target = path.resolve(SANDBOX_ROOT, cleaned);
  const rootWithSep = SANDBOX_ROOT.endsWith(path.sep)
    ? SANDBOX_ROOT
    : SANDBOX_ROOT + path.sep;

  if (target !== SANDBOX_ROOT && !target.startsWith(rootWithSep)) {
    throw new Error(
      `SECURITY_VIOLATION: Access outside sandbox is forbidden ('${userInputPath}').`,
    );
  }

  return target;
}

function collectFilesRecursively(dirPath: string): string[] {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }

  return results;
}

// ============================================================================
// TOOL IMPLEMENTATIONS
// ============================================================================

function listDirectory(args: Record<string, unknown>): string {
  const rel = String(args.relativePath ?? ".").trim() || ".";
  const target = resolveSafePath(rel);

  if (!fs.existsSync(target)) {
    return JSON.stringify({
      error: `Directory '${rel}' does not exist. Call list_directory with '.' first.`,
    });
  }

  const stat = fs.statSync(target);
  if (!stat.isDirectory()) {
    return JSON.stringify({
      error: `'${rel}' is a file, not a directory. Use read_file_lines instead.`,
    });
  }

  const items = fs
    .readdirSync(target, { withFileTypes: true })
    .map((entry: fs.Dirent) => ({
      name: entry.name,
      type: entry.isDirectory() ? "directory" : "file",
    }));

  return JSON.stringify({ path: rel, entries: items });
}

function searchInFiles(args: Record<string, unknown>): string {
  const pattern = String(args.pattern ?? "").trim();
  if (!pattern) {
    return JSON.stringify({
      error:
        "Missing required argument 'pattern'. Provide a keyword like 'ERROR' or 'redis'.",
    });
  }

  const needle = pattern.toLowerCase();
  const files = collectFilesRecursively(SANDBOX_ROOT);
  const matches: { file: string; line: number; text: string }[] = [];

  for (const file of files) {
    const content = fs.readFileSync(file, "utf-8");
    const lines = content.split("\n");
    const relPath = path.relative(SANDBOX_ROOT, file);

    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(needle)) {
        matches.push({ file: relPath, line: i + 1, text: lines[i].trim() });
        if (matches.length >= MAX_SEARCH_MATCHES) {
          return JSON.stringify({ truncated: true, matches });
        }
      }
    }
  }

  return JSON.stringify({
    pattern,
    totalMatches: matches.length,
    matches,
  });
}

function readFileLines(args: Record<string, unknown>): string {
  const rel = String(args.relativePath ?? "").trim();
  if (!rel) {
    return JSON.stringify({
      error:
        "Missing required argument 'relativePath'. Call list_directory('.') to see files.",
    });
  }

  const target = resolveSafePath(rel);
  if (!fs.existsSync(target)) {
    return JSON.stringify({
      error: `File '${rel}' does not exist. Call list_directory('.') to inspect available paths.`,
    });
  }

  if (fs.statSync(target).isDirectory()) {
    return JSON.stringify({
      error: `'${rel}' is a directory. Call list_directory('${rel}') instead.`,
    });
  }

  const allLines = fs.readFileSync(target, "utf-8").split("\n");
  const start = Math.max(1, Number(args.startLine) || 1);
  const requestedEnd = Number(args.endLine) || start + MAX_READ_LINES - 1;
  const end = Math.min(
    allLines.length,
    requestedEnd,
    start + MAX_READ_LINES - 1,
  );

  const numbered = allLines
    .slice(start - 1, end)
    .map((line: string, idx: number) => `${start + idx} | ${line}`)
    .join("\n");

  return JSON.stringify({
    file: rel,
    totalLines: allLines.length,
    showingLines: `${start}-${end}`,
    content: numbered,
  });
}

// ============================================================================
// TOOL SCHEMAS & DISPATCHER
// ============================================================================

export const TOOL_SCHEMAS: OllamaToolSchema[] = [
  {
    type: "function",
    function: {
      name: "list_directory",
      description:
        "Lists files and folders inside a directory within the workspace.",
      parameters: {
        type: "object",
        properties: {
          relativePath: {
            type: "string",
            description:
              "Relative folder path inside workspace, e.g. '.' or 'logs'",
          },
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
        "Searches all workspace files for a keyword and returns matching file and line numbers.",
      parameters: {
        type: "object",
        properties: {
          pattern: {
            type: "string",
            description:
              "Keyword to search for, e.g. 'ERROR', 'redis', or 'port'",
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
      description:
        "Reads numbered lines from a file inside the workspace (max 60 lines per call).",
      parameters: {
        type: "object",
        properties: {
          relativePath: {
            type: "string",
            description:
              "Relative path to the file, e.g. 'logs/startup.log' or 'config/app.json'",
          },
          startLine: {
            type: "number",
            description: "1-based start line number (default 1)",
          },
          endLine: {
            type: "number",
            description: "1-based end line number (default 60)",
          },
        },
        required: ["relativePath"],
      },
    },
  },
];

export function executeTool(
  name: string,
  args: Record<string, unknown>,
): string {
  try {
    switch (name) {
      case "list_directory":
        return listDirectory(args);
      case "search_in_files":
        return searchInFiles(args);
      case "read_file_lines":
        return readFileLines(args);
      default:
        return JSON.stringify({
          error: `Unknown tool '${name}'. Available tools: list_directory, search_in_files, read_file_lines.`,
        });
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return JSON.stringify({ error: message });
  }
}
