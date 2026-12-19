import { executeTool, SANDBOX_ROOT, TOOL_SCHEMAS } from "./tools.js";

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
const AGENT_MODEL = process.env.AGENT_MODEL || "qwen2.5:3b";
const MAX_STEPS = 8;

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
    const errText = await response.text();
    throw new Error(`Ollama /api/chat failed (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as { message: ChatMessage };
  return data.message;
}

/**
 * Extracts native tool_calls, with a defensive JSON fallback if a smaller model
 * prints tool JSON inside `message.content`.
 */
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

async function runDetectiveAgent(goal: string): Promise<void> {
  console.log(
    "================================================================",
  );
  console.log("AGENT 1: LOCAL FILE & LOG DETECTIVE");
  console.log(`Model:   ${AGENT_MODEL}`);
  console.log(`Sandbox: ${SANDBOX_ROOT}`);
  console.log(`Goal:    "${goal}"`);
  console.log(
    "================================================================\n",
  );

  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are a Local File & Log Detective Agent. You MUST inspect real files using your tools before answering. " +
        "Start by listing '.' or searching for keywords, then read exact file lines. " +
        "Never guess file contents or line numbers. If a tool returns SECURITY_VIOLATION or an error, report it honestly. " +
        "Always cite exact file paths and line numbers (e.g., logs/startup.log:4) in your final answer.",
    },
    {
      role: "user",
      content: goal,
    },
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
      console.log("FINAL DETECTIVE REPORT");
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

      const observation = executeTool(name, args);

      console.log(
        `[Observation] <- ${observation.slice(0, 220)}${observation.length > 220 ? "..." : ""}\n`,
      );

      messages.push({
        role: "tool",
        tool_name: name,
        content: observation,
      });
    }
  }

  console.log("\n[Agent Stopped]: Reached MAX_STEPS without a final report.");
}

async function main() {
  const cliGoal = process.argv.slice(2).join(" ").trim();
  const defaultGoal =
    "Investigate why checkout-worker failed to start, identify the exact misconfiguration, and cite the exact file paths and line numbers.";

  await runDetectiveAgent(cliGoal || defaultGoal);
}

main().catch(console.error);
