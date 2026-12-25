import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { getStartupMemorySummary } from "./memory.js";
import { executeAssistantTool, TOOL_METADATA, TOOL_SCHEMAS } from "./tools.js";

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

interface ExecutionPlan {
  goalSummary: string;
  steps: { stepNumber: number; actionDescription: string; toolHint: string }[];
}

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    goalSummary: { type: "string" },
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          stepNumber: { type: "number" },
          actionDescription: { type: "string" },
          toolHint: { type: "string" },
        },
        required: ["stepNumber", "actionDescription", "toolHint"],
      },
    },
  },
  required: ["goalSummary", "steps"],
};

async function callOllamaChat(
  messages: ChatMessage[],
  useTools = true,
  jsonSchema?: Record<string, unknown>,
): Promise<ChatMessage> {
  const body: Record<string, unknown> = {
    model: AGENT_MODEL,
    messages,
    stream: false,
    options: { temperature: 0.0 },
  };
  if (useTools) body.tools = TOOL_SCHEMAS;
  if (jsonSchema) body.format = jsonSchema;

  const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(
      `Ollama /api/chat failed (${res.status}): ${await res.text()}`,
    );
  }

  const data = (await res.json()) as { message: ChatMessage };
  return data.message;
}

async function promptApproval(
  toolName: string,
  args: Record<string, unknown>,
): Promise<boolean> {
  const rl = readline.createInterface({ input, output });
  try {
    console.log(
      `\n⚠️  [HITL APPROVAL REQUIRED] Tool '${toolName}' wants to write to disk:`,
    );
    console.log(`    Arguments: ${JSON.stringify(args, null, 2)}`);
    const answer = await rl.question("    Approve execution? [y/N]: ");
    return answer.trim().toLowerCase() === "y";
  } finally {
    rl.close();
  }
}

async function generatePlan(
  goal: string,
  memorySummary: string,
): Promise<ExecutionPlan> {
  const toolList = TOOL_SCHEMAS.map(
    (t) => `${t.function.name}: ${t.function.description}`,
  ).join("\n");
  const planMsg = await callOllamaChat(
    [
      {
        role: "system",
        content:
          "You are a Task Planner. Create a concise ordered execution plan using only the available tools.\n" +
          `Available tools:\n${toolList}`,
      },
      {
        role: "user",
        content: `Existing Long-Term Memories:\n${memorySummary}\n\nUser Goal:\n"${goal}"\n\nOutput the JSON execution plan.`,
      },
    ],
    false,
    PLAN_SCHEMA,
  );

  return JSON.parse(planMsg.content) as ExecutionPlan;
}

async function runMemoryPlannerAgent(goal: string): Promise<void> {
  const memorySummary = getStartupMemorySummary();

  console.log(
    "================================================================",
  );
  console.log("AGENT 3: STATEFUL MEMORY & PLAN-AND-EXECUTE ASSISTANT");
  console.log(`Model: ${AGENT_MODEL}`);
  console.log(`Goal:  "${goal}"`);
  console.log(
    "================================================================\n",
  );

  console.log("[Startup Long-Term Memory Snapshot]:");
  console.log(memorySummary + "\n");

  // PHASE 1: PLANNER
  console.log("--- [PHASE 1: GENERATING STRUCTURED PLAN] ---");
  const plan = await generatePlan(goal, memorySummary);
  console.log(`Goal Summary: ${plan.goalSummary}`);
  for (const s of plan.steps) {
    console.log(`  ${s.stepNumber}. [${s.toolHint}] ${s.actionDescription}`);
  }
  console.log("");

  // PHASE 2: EXECUTOR
  console.log("--- [PHASE 2: EXECUTING PLAN WITH HITL SAFETY] ---");
  const formattedPlan = plan.steps
    .map((s) => `${s.stepNumber}. [${s.toolHint}] ${s.actionDescription}`)
    .join("\n");

  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are a Stateful Personal Assistant executing an approved plan step by step. " +
        "Use your tools to recall/save memories, manage tasks, and read/write Markdown notes. " +
        "If a human operator rejects a MUTATING tool (REJECTED_BY_OPERATOR), respect that refusal and continue cleanly without retrying the rejected action.",
    },
    {
      role: "user",
      content:
        `Known Long-Term Memories:\n${memorySummary}\n\n` +
        `Goal: ${goal}\n\nExecution Plan to Follow:\n${formattedPlan}`,
    },
  ];

  for (let step = 1; step <= MAX_STEPS; step++) {
    console.log(`\n--- [Execution Turn ${step}/${MAX_STEPS}] ---`);
    const assistantMsg = await callOllamaChat(messages, true);
    messages.push(assistantMsg);

    const calls = assistantMsg.tool_calls || [];
    if (calls.length === 0) {
      console.log(
        "\n================================================================",
      );
      console.log("FINAL ASSISTANT SUMMARY");
      console.log(
        "================================================================",
      );
      console.log(assistantMsg.content);
      return;
    }

    for (const call of calls) {
      const name = call.function.name;
      const args = call.function.arguments || {};
      const meta = TOOL_METADATA[name];
      const risk = meta?.risk || "READ_ONLY";

      console.log(`[Tool Call] (${risk}) -> ${name}(${JSON.stringify(args)})`);

      if (risk === "MUTATING") {
        const approved = await promptApproval(name, args);
        if (!approved) {
          const denied = JSON.stringify({
            status: "REJECTED_BY_OPERATOR",
            reason: "Human operator declined this disk write.",
          });
          console.log(`[HITL Denied] <- ${denied}`);
          messages.push({ role: "tool", tool_name: name, content: denied });
          continue;
        }
      }

      const observation = executeAssistantTool(name, args);
      console.log(`[Observation] <- ${observation}`);
      messages.push({ role: "tool", tool_name: name, content: observation });
    }
  }

  console.log("\n[Agent Stopped]: Reached MAX_STEPS.");
}

async function main() {
  const cliGoal = process.argv.slice(2).join(" ").trim();
  const defaultGoal =
    "Remember that my preferred AI stack is TypeScript with Ollama, and my current focus is Agentic AI. Add a high-priority task to build an MCP server next, and write a short Markdown note named learning-plan.md summarizing my focus.";

  await runMemoryPlannerAgent(cliGoal || defaultGoal);
}

main().catch(console.error);
