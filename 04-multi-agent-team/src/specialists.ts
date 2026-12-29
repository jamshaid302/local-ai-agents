import type { OllamaToolSchema } from "./tools.js";

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
export const AGENT_MODEL = process.env.AGENT_MODEL || "qwen2.5:3b";

export interface ToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
}

/**
 * Strips stray colons from compact-model arg keys (e.g. "pattern:" -> "pattern").
 */
function sanitizeArgs(
  rawArgs: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  if (!rawArgs || typeof rawArgs !== "object") return clean;
  for (const [key, val] of Object.entries(rawArgs)) {
    clean[key.replace(/:+$/, "").trim()] = val;
  }
  return clean;
}

/**
 * Streams /api/chat NDJSON chunks and assembles the full assistant message.
 * Prevents Node undici UND_ERR_HEADERS_TIMEOUT on longer local inferences.
 */
export async function callOllama(
  messages: ChatMessage[],
  tools?: OllamaToolSchema[],
  formatSchema?: Record<string, unknown>,
): Promise<ChatMessage> {
  const body: Record<string, unknown> = {
    model: AGENT_MODEL,
    messages,
    stream: true,
    options: { temperature: 0.0, num_ctx: 4096, num_predict: 320 },
  };
  if (tools && tools.length > 0) body.tools = tools;
  if (formatSchema) body.format = formatSchema;

  const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    throw new Error(`Ollama failed (${res.status}): ${await res.text()}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullContent = "";
  const collectedCalls: ToolCall[] = [];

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
      if (chunk.message?.content) fullContent += chunk.message.content;
      if (chunk.message?.tool_calls)
        collectedCalls.push(...chunk.message.tool_calls);
    }
  }

  return {
    role: "assistant",
    content: fullContent.trim(),
    ...(collectedCalls.length > 0 ? { tool_calls: collectedCalls } : {}),
  };
}

export interface SpecialistResult {
  role: string;
  report: string;
  rawEvidence: string[];
}

export async function runSpecialist(params: {
  roleName: string;
  systemPrompt: string;
  task: string;
  tools: OllamaToolSchema[];
  executeFn: (name: string, args: Record<string, unknown>) => string;
  maxSteps?: number;
}): Promise<SpecialistResult> {
  const {
    roleName,
    systemPrompt,
    task,
    tools,
    executeFn,
    maxSteps = 7,
  } = params;
  const rawEvidence: string[] = [];
  const seenCalls = new Set<string>();
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: task },
  ];

  console.log(`\n>>> [${roleName}] Activated for subtask: "${task}"`);

  for (let step = 1; step <= maxSteps; step++) {
    const reply = await callOllama(messages, tools);
    messages.push(reply);

    const calls = reply.tool_calls || [];
    if (calls.length === 0) {
      console.log(`<<< [${roleName}] Finished in ${step} turn(s).`);
      return { role: roleName, report: reply.content, rawEvidence };
    }

    for (const call of calls) {
      const name = call.function.name;
      const args = sanitizeArgs(call.function.arguments);
      const dedupeKey = `${name}:${JSON.stringify(args)}`;

      if (seenCalls.has(dedupeKey)) {
        const skipNote = JSON.stringify({
          note: `Duplicate call skipped: '${name}' with ${JSON.stringify(args)} was already executed. Reuse that earlier observation and move to the next step.`,
        });
        console.log(
          `  [${roleName} Tool] (deduped) -> ${name}(${JSON.stringify(args)})`,
        );
        messages.push({ role: "tool", tool_name: name, content: skipNote });
        continue;
      }

      seenCalls.add(dedupeKey);
      console.log(`  [${roleName} Tool] -> ${name}(${JSON.stringify(args)})`);
      const obs = executeFn(name, args);
      rawEvidence.push(`${name}(${JSON.stringify(args)}) => ${obs}`);
      messages.push({ role: "tool", tool_name: name, content: obs });
    }
  }

  return {
    role: roleName,
    report: "Specialist reached step cap; see rawEvidence.",
    rawEvidence,
  };
}
