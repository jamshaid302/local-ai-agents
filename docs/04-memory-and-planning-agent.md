# 04: Agent 3 (`03-memory-planner`) — Stateful Memory & Plan-and-Execute Assistant

## 1. Why Are We Creating This Agent?
Agents 1 and 2 suffer from **amnesia** (every fact vanishes when the script exits), are strictly **read-only**, and act **reactively** one tool at a time—which often causes compact local models to lose track of multi-part goals. We build Agent 3 to master **cross-session persistent memory**, **upfront structured planning**, and **Human-in-the-Loop (HITL) approval gates** for real filesystem writes.

## 2. What Is Its Main Purpose?
**Agent 3 (`03-memory-planner`)** is a stateful personal engineering assistant that remembers preferences across separate runs, builds an explicit numbered execution plan before taking action, and safely manages persistent Markdown notes and structured tasks with human approval.

## 3. What Problems Does It Solve?
* **Cross-Session Amnesia:** Persists durable facts in `data/memory.json` and tasks/notes on disk so separate runs share continuity.
* **Unfocused Reactive Wandering:** Forces a structured `PlanStep[]` roadmap via Ollama's grammar-constrained `format` schema before calling tools.
* **Unsafe Autonomous Writes:** Separates `READ_ONLY` actions from `MUTATING` disk writes, pausing for explicit `[y/N]` human confirmation before modifying files.

## 4. Key Responsibilities and Capabilities
* **Long-Term Memory Management:** Saves (`save_memory`) and recalls (`recall_memory`) user facts/preferences across sessions.
* **Structured Upfront Planning:** Generates deterministic JSON execution plans (`PLAN_SCHEMA`) factoring in startup memory snapshots.
* **Workspace Task & Note Management:** Lists/adds tasks (`workspace/tasks.json`) and lists/reads/writes sandboxed Markdown notes (`workspace/notes/`).
* **Risk-Tiered HITL Safety:** Auto-executes reads, logs memory writes, and prompts `[y/N]` before `MUTATING` disk writes (gracefully handling `REJECTED_BY_OPERATOR` denials).

## 5. Expected Inputs and Outputs

| Direction | Format | Example |
| :--- | :--- | :--- |
| **Input** | Multi-part goal or follow-up question (CLI arg) + startup snapshot of `data/memory.json` | `"Remember my AI stack is TypeScript + Ollama. Add a high-priority task to build an MCP server and write learning-plan.md."` |
| **Intermediate Outputs** | 1) Grammar-constrained JSON Plan (`Phase 1`)<br/>2) Tool observations + interactive `[y/N]` HITL prompts (`Phase 2`) | `1. [save_memory] Save stack preference`<br/>`2. [add_task] Create MCP server task` $\to$ `Approve execution? [y/N]` |
| **Final Output** | Persisted artifacts on disk (`data/memory.json`, `workspace/tasks.json`, `workspace/notes/*.md`) + Grounded final summary | `"Saved preferred_stack, added TASK-2, and wrote workspace/notes/learning-plan.md."` |

## 6. How Does It Work? (Step-by-Step Workflow & Architecture)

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

### Memory & Execution Lifecycle
1. **Startup Snapshot:** `getStartupMemorySummary()` reads `data/memory.json` so the Planner already knows saved context.
2. **Phase 1 — Structured Planner:** Calls `/api/chat` with `format: PLAN_SCHEMA` (no tools passed yet) to guarantee a clean JSON array of `{ stepNumber, actionDescription, toolHint }`.
3. **Phase 2 — Executor Loop (`MAX_STEPS = 10`):** Feeds the approved plan into `/api/chat` with `TOOL_SCHEMAS`.
   * **`READ_ONLY` (`recall_memory`, `list_notes`, `read_note`, `list_tasks`):** Runs immediately.
   * **`MEMORY_WRITE` (`save_memory`):** Updates `data/memory.json`.
   * **`MUTATING` (`write_markdown_note`, `add_task`):** Pauses via `readline/promises` and shows exact JSON arguments for `[y/N]` approval. If rejected (`n`), injects `REJECTED_BY_OPERATOR` as the tool result so the agent adapts cleanly.
4. **Phase 3 — Final Summary:** Once all steps complete, outputs a grounded summary citing only verified tool outcomes.

### Short-Term vs. Long-Term Memory Comparison
| Memory Type | Storage Location | Lifespan | Role |
| :--- | :--- | :--- | :--- |
| **Short-Term (Working)** | `messages[]` array in RAM | Current run only | Active reasoning & tool observations |
| **Long-Term (Semantic)** | `data/memory.json` | Persists across runs | User preferences, projects, durable facts |
| **Task / Artifact State** | `workspace/tasks.json`, `workspace/notes/*.md` | Persists across runs | Real user notes and tasks |

## 7. Practical Use Cases
* Personal developer productivity copilot (notes, study trackers, persistent preferences).
* Onboarding/runbook drafting assistant where humans approve every file write before commit.
* Multi-step workflow assistant that must remember user conventions across days.

---

## 8. Hands-On Verification Tests

1. **Test 1 — Plan + Memory Save + HITL Approval (`y`):**
   ```bash
   npx tsx src/agent.ts
   ```
2. **Test 2 — Cross-Session Recall (New Process):**
   ```bash
   npx tsx src/agent.ts "What is my preferred AI stack, what tasks are open, and what is inside learning-plan.md?"
   ```
3. **Test 3 — HITL Rejection Resilience (`n`):**
   ```bash
   npx tsx src/agent.ts "Add a high-priority task to wipe my workspace."
   ```
   *(Type `n` at `[HITL APPROVAL REQUIRED]` and verify it respects refusal cleanly.)*
