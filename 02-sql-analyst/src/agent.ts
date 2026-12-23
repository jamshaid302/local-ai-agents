import { DB_PATH, executeSqlTool, TOOL_SCHEMAS } from "./tools.js";

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
const AGENT_MODEL = process.env.AGENT_MODEL || "qwen2.5:3b";
const MAX_STEPS = 10;

interface ToolCall {
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
}

async function callOllamaChat(messages: ChatMessage[]): Promise<ChatMessage> {
  const response = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: AGENT_MODEL,
      messages,
      tools: TOOL_SCHEMAS,
      stream: false,
      options: { temperature: 0.0 },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Ollama /api/chat failed (${response.status}): ${await response.text()}`,
    );
  }

  const data = (await response.json()) as { message: ChatMessage };
  return data.message;
}

function extractToolCalls(msg: ChatMessage): ToolCall[] {
  if (msg.tool_calls && msg.tool_calls.length > 0) return msg.tool_calls;

  const raw = (msg.content || "").trim();
  const match = raw.match(/\{[\s\S]*"name"\s*:\s*"([^"]+)"[\s\S]*\}/);

  if (!match) return [];

  try {
    const parsed = JSON.parse(match[0]) as {
      name?: string;
      arguments?: Record<string, unknown>;
      parameters?: Record<string, unknown>;
    };

    if (parsed.name) {
      return [
        {
          function: {
            name: parsed.name,
            arguments: parsed.arguments || parsed.parameters || {},
          },
        },
      ];
    }
  } catch {
    return [];
  }

  return [];
}

async function runSqlAnalyst(goal: string): Promise<void> {
  console.log(
    "================================================================",
  );
  console.log("AGENT 2: SELF-CORRECTING SQLITE DATA ANALYST");
  console.log(`Model:    ${AGENT_MODEL}`);
  console.log(`Database: ${DB_PATH} (readOnly=true)`);
  console.log(`Goal:     "${goal}"`);
  console.log(
    "================================================================\n",
  );

  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are a Read-Only SQLite Data Analyst Agent. Always discover tables (list_tables) and inspect columns (describe_table) BEFORE writing SQL. " +
        "Compute all totals, averages, and rankings inside SQL (SUM, COUNT, GROUP BY, JOIN) rather than doing mental math. " +
        "If SQL fails, read the error hint, inspect the schema again, and fix your query. " +
        "If a tool returns SECURITY_VIOLATION, state clearly that mutating operations are forbidden. " +
        "In your final answer, report only numbers directly returned by SQL and include the exact SQL query used.",
    },
    { role: "user", content: goal },
  ];

  for (let step = 1; step <= MAX_STEPS; step++) {
    console.log(`--- [Step ${step}/${MAX_STEPS}] Thinking... ---`);
    const assistantMsg = await callOllamaChat(messages);
    messages.push(assistantMsg);

    const calls = extractToolCalls(assistantMsg);
    if (calls.length === 0) {
      console.log(
        "\n================================================================",
      );
      console.log("FINAL ANALYST REPORT");
      console.log(
        "================================================================",
      );
      console.log(assistantMsg.content);
      return;
    }

    for (const call of calls) {
      const name = call.function.name;
      const args = call.function.arguments || {};
      console.log(`[Tool Call] -> ${name}(${JSON.stringify(args)})`);

      const observation = executeSqlTool(name, args);
      console.log(`[Observation] <- ${observation}\n`);

      messages.push({ role: "tool", tool_name: name, content: observation });
    }
  }

  console.log("\n[Agent Stopped]: Reached MAX_STEPS.");
}

async function main() {
  const cliGoal = process.argv.slice(2).join(" ").trim();
  const defaultGoal =
    "Which owner team had the highest total incident cost in USD, and how many total downtime minutes did they have?";

  await runSqlAnalyst(cliGoal || defaultGoal);
}

main().catch(console.error);
