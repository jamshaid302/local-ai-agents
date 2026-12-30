import { McpStdioClient } from "./mcp-client.js";

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
const AGENT_MODEL = process.env.AGENT_MODEL || "qwen2.5:3b";
const MAX_STEPS = 8;

interface ToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
}

function sanitizeArgs(
  raw: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const [k, v] of Object.entries(raw)) {
    clean[k.replace(/:+$/, "").trim()] = v;
  }
  return clean;
}

async function callOllama(
  messages: ChatMessage[],
  tools: unknown[],
): Promise<ChatMessage> {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: AGENT_MODEL,
      messages,
      tools,
      stream: true,
      options: { temperature: 0.0, num_ctx: 4096, num_predict: 350 },
    }),
  });
  if (!res.ok || !res.body)
    throw new Error(`Ollama failed (${res.status}): ${await res.text()}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  const toolCalls: ToolCall[] = [];

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line) as {
        message?: { content?: string; tool_calls?: ToolCall[] };
      };
      if (chunk.message?.content) content += chunk.message.content;
      if (chunk.message?.tool_calls)
        toolCalls.push(...chunk.message.tool_calls);
    }
  }

  return {
    role: "assistant",
    content: content.trim(),
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
  };
}

async function main() {
  const goal =
    process.argv.slice(2).join(" ").trim() ||
    "Use your discovered MCP tools to inspect the payments-api checkout error in workspace files, check SQLite for incident cost, downtime minutes, and who deployed the rolled-back version, and report the verified summary.";

  const mcp = new McpStdioClient();

  try {
    console.log(
      "================================================================",
    );
    console.log("PHASE 4.2: OLLAMA HOST AGENT + LOCAL MCP TOOL SERVER");
    console.log(
      "================================================================\n",
    );

    await mcp.connect("src/mcp-server.ts");
    const mcpTools = await mcp.listTools();
    const mcpResources = await mcp.listResources();

    console.log(
      `[MCP Client] Discovered ${mcpTools.length} tools dynamically: ${mcpTools.map((t) => t.name).join(", ")}`,
    );
    console.log(
      `[MCP Client] Discovered ${mcpResources.length} resources: ${mcpResources.map((r) => r.uri).join(", ")}\n`,
    );

    const ollamaTools = mcpTools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      },
    }));

    const messages: ChatMessage[] = [
      {
        role: "system",
        content:
          "You are an SRE Agent connected to tools via MCP (Model Context Protocol). " +
          "Read files with startLine=1 and endLine=50. Call list_sql_tables once before running SQL. " +
          "Never repeat the exact same tool call. Report only verified observations.",
      },
      { role: "user", content: goal },
    ];

    const seen = new Set<string>();

    for (let step = 1; step <= MAX_STEPS; step++) {
      console.log(`--- [Step ${step}/${MAX_STEPS}] ---`);
      const reply = await callOllama(messages, ollamaTools);
      messages.push(reply);

      const calls = reply.tool_calls || [];
      if (calls.length === 0) {
        console.log(
          "\n================================================================",
        );
        console.log("FINAL MCP-POWERED AGENT REPORT");
        console.log(
          "================================================================",
        );
        console.log(reply.content);
        return;
      }

      for (const call of calls) {
        const name = call.function.name;
        const args = sanitizeArgs(call.function.arguments);
        const key = `${name}:${JSON.stringify(args)}`;

        if (seen.has(key)) {
          messages.push({
            role: "tool",
            tool_name: name,
            content: JSON.stringify({
              note: "Already called with same args; use previous output.",
            }),
          });
          continue;
        }
        seen.add(key);

        console.log(
          `[MCP Wire -> tools/call] ${name}(${JSON.stringify(args)})`,
        );
        const result = await mcp.callTool(name, args);
        console.log(
          `[MCP Wire <- result]     ${result.slice(0, 180)}${result.length > 180 ? "..." : ""}\n`,
        );

        messages.push({ role: "tool", tool_name: name, content: result });
      }
    }
  } finally {
    mcp.close();
  }
}

main().catch(console.error);
