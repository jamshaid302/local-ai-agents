# Local AI Agents Lab (`local-ai-agents`)

> **100% Free, 100% Local AI Agents Built from First Principles**  
> Mastering AI Agent internals—tool execution, security sandboxing, error self-correction, planning, and persistent memory—using **TypeScript, Node.js, and local Ollama** with zero paid APIs or black-box agent frameworks.

---

## 🎯 Learning Philosophy

1. **Zero Paid APIs:** Runs completely offline on local Ollama models (`qwen2.5:3b` / `qwen2.5:7b` / `llama3.2:1b`).
2. **Real Tools, Not Mock Data:** Every agent interacts with real local resources—filesystems, SQLite databases, and persistent memory stores.
3. **Master Single Agents Before Multi-Agent Systems:** Build 3 progressively deeper single-agent architectures before advancing to multi-agent orchestration (**Agentic AI**), LangGraph, MCP, and n8n.

---

## 🗺️ 3-Agent Learning Roadmap

```mermaid
flowchart TD
    A1["✅ Agent 1: Local File & Log Detective (01-file-detective)<br/>- Real OS Read-Only Tools (list, grep, read lines)<br/>- Path-Traversal Security Sandboxing<br/>- Context Budgeting & Line Citations"]
    A2["✅ Agent 2: Self-Correcting SQLite Analyst (02-sql-analyst)<br/>- Live SQLite Schema Discovery<br/>- Deterministic Read-Only SQL Guardrails<br/>- Error-Driven Self-Correction Loops"]
    A3["✅ Agent 3: Stateful Memory & Planner Assistant (03-memory-planner)<br/>- Plan-and-Execute Architecture<br/>- Short-Term & Persistent Long-Term Memory<br/>- Risk-Tiered Human-in-the-Loop (HITL) Writes"]
    A4["✅ Phase 4.1: Multi-Agent Orchestration (04-multi-agent-team)<br/>- Supervisor Routing + Isolated Specialists<br/>- Log Investigator + SQLite Analyst<br/>- Critic Reflection & Verification Loop"]
    A5["🔄 Phase 4.2: Model Context Protocol (05-mcp-tool-server)<br/>- JSON-RPC 2.0 MCP Server over stdio<br/>- Dynamic Tool & Resource Discovery<br/>- Zero-Coupling MCP Client Agent (Ollama)"]
    A6["Phase 4.3: Self-Hosted n8n + Ollama<br/>- Visual Trigger & Cron Workflows<br/>- Dockerized n8n + Local LLM Automations"]

    A1 --> A2 --> A3 --> A4 --> A5 --> A6
```

---

## 📂 Repository Structure

Each agent lives in its own isolated TypeScript project folder inside this single repository:

```text
local-ai-agents/
├── README.md
├── docs/
│   ├── 01-agent-anatomy-and-tool-sandboxing.md
│   ├── 02-file-detective-implementation-guide.md
│   ├── 03-sql-analyst-and-self-correction.md
│   ├── 04-memory-and-planning-agent.md
│   ├── 05-multi-agent-orchestration.md
│   └── 06-model-context-protocol-mcp.md
├── 01-file-detective/        # Agent 1 (Completed)
├── 02-sql-analyst/           # Agent 2 (Completed)
├── 03-memory-planner/        # Agent 3 (Completed)
├── 04-multi-agent-team/      # Phase 4.1 Multi-Agent System (Completed)
└── 05-mcp-tool-server/       # Phase 4.2 MCP Server & Client (Current)
```

---

## 📚 Technical Documentation Index

1. [**01: Agent Anatomy, Real Tool Design & Security Sandboxing**](./docs/01-agent-anatomy-and-tool-sandboxing.md)
   * The 4 core building blocks of any AI agent.
   * Why tool contracts, bounded outputs, and instructional error messages matter.
   * Preventing path-traversal vulnerabilities with `path.resolve()` containment checks.
   * Local model sizing (`1B` vs `3B`/`7B`) for reliable tool calling.

2. [**02: Building Agent 1 (`01-file-detective`) — Tools, Loop & Verification**](./docs/02-file-detective-implementation-guide.md)
   * Clean separation between `tools.ts` (sandboxed filesystem hands) and `agent.ts` (runtime loop).
   * Bounded context budgeting (`read_file_lines` 60-line cap, `search_in_files` 25-match cap).
   * Verification tests: real failure diagnosis + path-traversal escape attempt.

3. [**03: Agent 2 (`02-sql-analyst`) — Schema Discovery, SQL Guardrails & Self-Correction**](./docs/03-sql-analyst-and-self-correction.md)
   * Built-in `node:sqlite` (`DatabaseSync`) with zero C++ native build dependencies.
   * Defense-in-depth read-only security (`validateReadOnlySql` + `{ readOnly: true }`).
   * Error-driven self-correction when SQLite returns schema/syntax errors.
   * Offloading arithmetic (`SUM`, `JOIN`, `GROUP BY`) to SQL to prevent LLM math hallucinations.

4. [**04: Agent 3 (`03-memory-planner`) — Stateful Memory, Plan-and-Execute & HITL Writes**](./docs/04-memory-and-planning-agent.md)
   * Short-term working memory vs. persistent long-term disk memory (`data/memory.json`).
   * 2-Phase **Plan-and-Execute** architecture with grammar-constrained JSON planning (`format: PLAN_SCHEMA`).
   * Risk-tiered Human-in-the-Loop (`READ_ONLY` vs. `MEMORY_WRITE` vs. `MUTATING`) approval gates for real disk writes.

5. [**05: Phase 4.1 (`04-multi-agent-team`) — Multi-Agent Orchestration, Specialists & Critic Reflection**](./docs/05-multi-agent-orchestration.md)
   * Transitioning from single agents to **Agentic AI** teams.
   * **Supervisor Delegation** + **Scoped Context Isolation** across specialized agents.
   * **Log Specialist** + **SQL Specialist** cross-domain correlation.
   * **Critic Reviewer Reflection Loop** verifying drafts against raw tool observations.

6. [**06: Phase 4.2 (`05-mcp-tool-server`) — Model Context Protocol (MCP) Server & Client**](./docs/06-model-context-protocol-mcp.md)
   * Decoupling infrastructure tools from individual agent codebases via JSON-RPC 2.0 over `stdio`.
   * Implementing `initialize`, `tools/list`, `tools/call`, `resources/list`, and `resources/read` from first principles.
   * Dynamic runtime tool discovery inside an Ollama-powered MCP host agent.

---

## 🛠️ Core Stack

* **Runtime:** Node.js v22+ with TypeScript (`tsx`)
* **Local LLM Engine:** Ollama (`http://localhost:11434`)
* **Recommended Local Models:** `qwen2.5:3b` or `qwen2.5:7b` (fallback: `llama3.2:1b`)

---

## 🚀 Running the Agents

```bash
# Agent 1: Local File & Log Detective
cd 01-file-detective
npx tsx src/agent.ts

# Or pass a custom investigation goal (or test a path-traversal escape!):
npx tsx src/agent.ts "Read ../../.gitignore and tell me what is inside it."

# Agent 2: Self-Correcting SQLite Data Analyst
cd ../02-sql-analyst
npm run seed
npm run agent

# Or test SQL mutation defense:
npm run agent -- "Delete all P3 incidents from the database"

# Agent 3: Stateful Memory & Plan-and-Execute Assistant
cd ../03-memory-planner
npx tsx src/agent.ts

# Phase 4.1: Multi-Agent Orchestration Team (Supervisor + Specialists + Critic)
cd ../04-multi-agent-team
npm run seed
npm run team

# Phase 4.2: Model Context Protocol (MCP) Tool Server + Ollama Client Agent
cd ../05-mcp-tool-server
npm run seed
npm run agent
```
