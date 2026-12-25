import * as fs from "node:fs";
import * as path from "node:path";
import { recallMemory, saveMemory } from "./memory.js";

const WORKSPACE_DIR = path.resolve(process.cwd(), "workspace");
const NOTES_DIR = path.join(WORKSPACE_DIR, "notes");
const TASKS_FILE = path.join(WORKSPACE_DIR, "tasks.json");

export type RiskTier = "READ_ONLY" | "MEMORY_WRITE" | "MUTATING";

export interface OllamaToolSchema {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<
        string,
        { type: string; description: string; enum?: string[] }
      >;
      required: string[];
    };
  };
}

interface TaskItem {
  id: string;
  title: string;
  priority: string;
  status: "open" | "done";
  createdAt: string;
}

function resolveSafeNotePath(filename: string): string {
  const cleaned = filename.trim();
  if (!cleaned) throw new Error("Filename cannot be empty.");
  fs.mkdirSync(NOTES_DIR, { recursive: true });

  const target = path.resolve(NOTES_DIR, cleaned);
  const rootWithSep = NOTES_DIR.endsWith(path.sep)
    ? NOTES_DIR
    : NOTES_DIR + path.sep;
  if (!target.startsWith(rootWithSep)) {
    throw new Error(
      `SECURITY_VIOLATION: Note path '${filename}' escapes workspace/notes.`,
    );
  }
  return target;
}

function loadTasks(): TaskItem[] {
  if (!fs.existsSync(TASKS_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(TASKS_FILE, "utf-8")) as TaskItem[];
  } catch {
    return [];
  }
}

export const TOOL_METADATA: Record<
  string,
  { risk: RiskTier; schema: OllamaToolSchema }
> = {
  recall_memory: {
    risk: "READ_ONLY",
    schema: {
      type: "function",
      function: {
        name: "recall_memory",
        description:
          "Searches persistent long-term memory for saved user preferences or facts.",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Keywords to search, or 'all' to list saved facts",
            },
          },
          required: ["query"],
        },
      },
    },
  },
  save_memory: {
    risk: "MEMORY_WRITE",
    schema: {
      type: "function",
      function: {
        name: "save_memory",
        description:
          "Persists a durable user fact or preference to long-term memory across sessions.",
        parameters: {
          type: "object",
          properties: {
            key: {
              type: "string",
              description: "Short snake_case key, e.g. 'preferred_stack'",
            },
            value: { type: "string", description: "Fact value to remember" },
            category: {
              type: "string",
              description:
                "Category such as 'preference', 'project', or 'goal'",
            },
          },
          required: ["key", "value"],
        },
      },
    },
  },
  list_notes: {
    risk: "READ_ONLY",
    schema: {
      type: "function",
      function: {
        name: "list_notes",
        description: "Lists all Markdown note files inside workspace/notes.",
        parameters: { type: "object", properties: {}, required: [] },
      },
    },
  },
  read_note: {
    risk: "READ_ONLY",
    schema: {
      type: "function",
      function: {
        name: "read_note",
        description:
          "Reads the contents of a Markdown note from workspace/notes.",
        parameters: {
          type: "object",
          properties: {
            filename: {
              type: "string",
              description: "Exact note filename, e.g. 'learning-plan.md'",
            },
          },
          required: ["filename"],
        },
      },
    },
  },
  write_markdown_note: {
    risk: "MUTATING",
    schema: {
      type: "function",
      function: {
        name: "write_markdown_note",
        description:
          "Creates or overwrites a Markdown note in workspace/notes (requires human approval).",
        parameters: {
          type: "object",
          properties: {
            filename: {
              type: "string",
              description:
                "Markdown filename ending in .md, e.g. 'learning-plan.md'",
            },
            content: {
              type: "string",
              description: "Full Markdown content to write",
            },
          },
          required: ["filename", "content"],
        },
      },
    },
  },
  list_tasks: {
    risk: "READ_ONLY",
    schema: {
      type: "function",
      function: {
        name: "list_tasks",
        description: "Lists all saved tasks from workspace/tasks.json.",
        parameters: { type: "object", properties: {}, required: [] },
      },
    },
  },
  add_task: {
    risk: "MUTATING",
    schema: {
      type: "function",
      function: {
        name: "add_task",
        description:
          "Adds a new task to workspace/tasks.json (requires human approval).",
        parameters: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: "Clear action title for the task",
            },
            priority: {
              type: "string",
              description: "Priority level",
              enum: ["high", "medium", "low"],
            },
          },
          required: ["title"],
        },
      },
    },
  },
};

export const TOOL_SCHEMAS: OllamaToolSchema[] = Object.values(
  TOOL_METADATA,
).map((t) => t.schema);

export function executeAssistantTool(
  name: string,
  args: Record<string, unknown>,
): string {
  try {
    switch (name) {
      case "recall_memory": {
        const matches = recallMemory(String(args.query ?? "all"));
        return JSON.stringify({ count: matches.length, memories: matches });
      }
      case "save_memory": {
        const key = String(args.key ?? "").trim();
        const value = String(args.value ?? "").trim();
        if (!key || !value) {
          return JSON.stringify({
            error: "Both 'key' and 'value' are required for save_memory.",
          });
        }
        const saved = saveMemory(
          key,
          value,
          String(args.category ?? "preference"),
        );
        return JSON.stringify({ status: "SAVED", entry: saved });
      }
      case "list_notes": {
        fs.mkdirSync(NOTES_DIR, { recursive: true });
        const files = fs.readdirSync(NOTES_DIR);
        return JSON.stringify({ notes: files });
      }
      case "read_note": {
        const filename = String(args.filename ?? "").trim();
        const target = resolveSafeNotePath(filename);
        if (!fs.existsSync(target)) {
          return JSON.stringify({
            error: `Note '${filename}' not found. Call list_notes first.`,
          });
        }
        return JSON.stringify({
          filename,
          content: fs.readFileSync(target, "utf-8"),
        });
      }
      case "write_markdown_note": {
        const filename = String(args.filename ?? "").trim();
        const content = String(args.content ?? "");
        if (!filename || !content) {
          return JSON.stringify({
            error: "Both 'filename' and 'content' are required.",
          });
        }
        const target = resolveSafeNotePath(filename);
        fs.writeFileSync(target, content, "utf-8");
        return JSON.stringify({
          status: "WRITTEN",
          path: `workspace/notes/${filename}`,
          bytes: content.length,
        });
      }
      case "list_tasks": {
        const tasks = loadTasks();
        return JSON.stringify({ count: tasks.length, tasks });
      }
      case "add_task": {
        const title = String(args.title ?? "").trim();
        if (!title)
          return JSON.stringify({ error: "Field 'title' is required." });
        const tasks = loadTasks();
        const item: TaskItem = {
          id: `TASK-${tasks.length + 1}`,
          title,
          priority: String(args.priority ?? "medium").toLowerCase(),
          status: "open",
          createdAt: new Date().toISOString(),
        };
        tasks.push(item);
        fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
        fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks, null, 2), "utf-8");
        return JSON.stringify({ status: "ADDED", task: item });
      }
      default:
        return JSON.stringify({ error: `Unknown tool '${name}'.` });
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return JSON.stringify({ error: msg });
  }
}
