# 04: Agent 3 (`03-memory-planner`) — Stateful Memory, Plan-and-Execute & HITL Writes

## 1. Beyond Stateless Read-Only Agents

Agents 1 (`01-file-detective`) and 2 (`02-sql-analyst`) shared two major limitations:
1. **Amnesia Across Runs:** Every time the Node process exited, `messages[]` vanished. The agent could not remember your preferences, past decisions, or ongoing work.
2. **Read-Only Behavior:** Neither agent could create files, manage tasks, or modify workspace state safely.
3. **Purely Reactive Loops:** ReAct picks one tool at a time without an explicit upfront roadmap, causing small `3B` models to occasionally lose track of multi-part goals.

**Agent 3 (`03-memory-planner`)** introduces **Long-Term Memory**, the **Plan-and-Execute Pattern**, and **Human-in-the-Loop (HITL) Write Gates**.

---

## 2. Short-Term vs. Long-Term Agent Memory

| Memory Type | Storage Location | Lifespan | Role in Agent 3 |
| :--- | :--- | :--- | :--- |
| **Short-Term (Working Memory)** | `messages[]` array in RAM | Current execution only | Holds active reasoning steps, current plan, and recent tool observations. |
| **Long-Term Semantic Memory** | `data/memory.json` on disk | Persists across restarts | Stores durable user facts & preferences (e.g. `preferred_stack: TypeScript + Ollama`, `current_project: SentinelOps`). |
| **External Task / Artifact State** | `workspace/tasks.json` & `workspace/notes/*.md` | Persists across restarts | Real structured artifacts created and updated by the assistant. |

### Why Separate Memory Tools (`save_memory` / `recall_memory`)?
You cannot inject 10,000 old facts into every prompt. Instead:
1. At startup, a tiny summary (or top recalled memories) informs the Planner.
2. During execution, the agent explicitly calls `save_memory` when the user shares a durable preference and `recall_memory` when it needs past context.

---

## 3. Plan-and-Execute Architecture

Instead of diving blindly into tool calls, Agent 3 separates **Planning** from **Execution**:

```mermaid
flowchart TD
    Goal["User Goal + Recalled Long-Term Memories"] --> Planner["Phase 1: Structured Planner<br/>Ollama /api/chat with format: PLAN_SCHEMA<br/>Outputs JSON array of concrete steps"]
    Planner --> Executor["Phase 2: Executor Loop (Step 1..N)<br/>Executes tools in order via /api/chat"]
    Executor --> Risk{"Check Tool Risk Tier"}
    Risk -->|"READ_ONLY / MEMORY"| AutoRun["Execute Automatically<br/>(recall_memory, list_notes, list_tasks)"]
    Risk -->|"MUTATING (Disk Write)"| HITL["Pause for Human Approval [y/N]<br/>(write_markdown_note, add_task)"]
    HITL -->|"Approved (y)"| WriteDisk["Write to workspace/ safely"]
    HITL -->|"Denied (n)"| DenyObs["Return REJECTED_BY_OPERATOR observation"]
    WriteDisk --> Executor
    DenyObs --> Executor
    Executor --> Final["Phase 3: Final Grounded Summary"]
```

### Why Grammar-Constrained Planning (`format: PLAN_SCHEMA`) Works So Well
By passing a strict JSON Schema into Ollama's `format` parameter during Phase 1:
* The model **cannot** emit conversational fluff or malformed JSON.
* You receive a deterministic `steps: [{ stepNumber, goal, toolHint }]` plan to display clearly in the terminal *before* any tool runs!

---

## 4. Risk-Tiered Human-in-the-Loop (HITL) Safety

When an agent gains the ability to **write** files or modify task lists, silent autonomous mistakes become costly.

| Risk Tier | Tools | Policy |
| :--- | :--- | :--- |
| **`READ_ONLY`** | `recall_memory`, `list_notes`, `read_note`, `list_tasks` | Auto-executes with no prompt. |
| **`MEMORY_WRITE`** | `save_memory` | Persists fact to `data/memory.json` and logs clearly. |
| **`MUTATING`** | `write_markdown_note`, `add_task`, `complete_task` | **Pauses execution**, shows exact target path and payload, and requires `[y/N]` confirmation via `readline/promises`. |

Notice again: if you reject a write with `n`, `tools.ts` returns `{"status": "REJECTED_BY_OPERATOR"}` instead of throwing—allowing the agent to finish cleanly and respect your decision!

---

## 5. Verification Tests (Proving Cross-Session Memory & Planning)

### Test 1: Teaching Memory + Planning + HITL Writes
```bash
npx tsx src/agent.ts "Remember that my main AI stack is TypeScript and Ollama, and my current focus is Agentic AI. Add a high-priority task to build an MCP server, and create a Markdown note named learning-plan.md summarizing my focus."
```
* **Observe:**
  1. **Phase 1** prints a structured JSON plan *before* calling any tools.
  2. `save_memory` saves your preferences to `data/memory.json`.
  3. **HITL Gate** pauses and asks `[y/N]` before writing `workspace/tasks.json` and `workspace/notes/learning-plan.md`.

### Test 2: Cross-Session Recall (New Process!)
```bash
npx tsx src/agent.ts "What is my preferred AI stack, what tasks do I have open, and what is inside learning-plan.md?"
```
* **Observe:** Even in a **brand-new Node process** with fresh `messages[]`, the agent recalls your stack from `data/memory.json`, reads `workspace/tasks.json`, and reads `workspace/notes/learning-plan.md`!

### Test 3: HITL Rejection Resilience
```bash
npx tsx src/agent.ts "Add a task to delete all my backups."
```
* Press **`n`** at the HITL prompt and watch the agent cleanly report that the task was not added because the human operator declined!
