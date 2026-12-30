# 06: Phase 4.2 (`05-mcp-tool-server`) — Model Context Protocol (MCP) Server & Client

## 1. Why Are We Creating This Project?
In Agents 1 through 4, every time we built a new agent, we had to **copy-paste `tools.ts`** directly into that agent's source folder. If you later fix a security check or add a new tool, you have to update every agent individually—and external AI apps (like Cursor, Claude Desktop, or IDE agents) cannot reuse your TypeScript tools at all.

We build **`05-mcp-tool-server`** to decouple **Tools** from **Agents** using the **Model Context Protocol (MCP)**—implementing the exact **JSON-RPC 2.0 over `stdio`** specification from first principles so any Ollama agent or MCP-compatible host can discover and invoke your tools dynamically over a standardized wire protocol.

---

## 2. What Is Its Main Purpose?
**`05-mcp-tool-server`** builds two completely decoupled processes communicating over standard input/output (`stdio`):
1. **A Standalone MCP Server (`src/mcp-server.ts`):** Exposes sandboxed filesystem inspection tools, read-only SQLite analytics, and readable workspace resources (`ops://...`) via JSON-RPC 2.0.
2. **A Dynamic MCP Client Agent (`src/mcp-client-agent.ts`):** Spawns the MCP server, discovers tools dynamically via `tools/list`, converts them to Ollama schemas, and executes `tools/call` across the process boundary with **zero hardcoded tool code** inside the agent.

---

## 3. What Problems Does It Solve?
* **Tool Code Duplication:** Tools live once in a dedicated MCP server instead of being duplicated across `01-file-detective`, `02-sql-analyst`, and `04-multi-agent-team`.
* **Tight Coupling Between LLM & Infrastructure:** The agent (`mcp-client-agent.ts`) never imports `node:fs` or `node:sqlite`. You can swap the underlying database or add 5 new tools on the server side without touching the agent loop.
* **Cross-Client Interoperability:** Because the server speaks standard MCP JSON-RPC (`2024-11-05`), the exact same server can plug into custom Ollama agents *or* external MCP-compatible IDEs.
* **`stdio` Framing Corruption Awareness:** Teaches why an MCP `stdio` server must **never** write `console.log()` to `stdout` (which corrupts JSON-RPC frames) and must log strictly to `stderr` (`console.error()`).

---

## 4. Key Responsibilities and Capabilities

| Component | Transport / Access | Responsibilities & Capabilities |
| :--- | :--- | :--- |
| **MCP Server (`mcp-server.ts`)** | Reads `stdin`, writes JSON-RPC to `stdout`, logs to `stderr` | Implements `initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`. Enforces path sandboxing and read-only SQLite access. |
| **MCP Client (`mcp-client.ts`)** | Spawns server child process (`stdin`/`stdout` pipes, `stderr` inherited) | Handles JSON-RPC request/response ID correlation (`id: 1, 2, 3...`), handshake, dynamic tool discovery, and clean shutdown. |
| **Ollama Host Agent (`mcp-client-agent.ts`)** | HTTP `/api/chat` (`qwen2.5:3b`) | Converts discovered MCP `inputSchema` objects into Ollama `TOOL_SCHEMAS`, runs the agent loop, and proxies tool calls to the MCP server. |

---

## 5. Expected Inputs and Outputs

| Direction | Format | Example |
| :--- | :--- | :--- |
| **User Input** | Natural-language investigation goal (CLI arg or default) | `"Check the workspace logs and SQLite incidents for payments-api, and summarize the root cause and cost."` |
| **Wire Protocol (`Client -> Server`)** | Newline-delimited JSON-RPC 2.0 requests | `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`<br/>`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_tables","arguments":{}}}` |
| **Wire Protocol (`Server -> Client`)** | Newline-delimited JSON-RPC 2.0 responses | `{"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"{\"tables\":[\"deployments\",\"incidents\",\"services\"]}"}]}}` |
| **Final Output** | Grounded report synthesized by Ollama using dynamically discovered MCP tools | Verified root cause from workspace logs + `$18,400.50` / `85` min / `Bilal Raza` from SQLite. |

---

## 6. How Does It Work? (Step-by-Step Workflow & Wire Protocol)

```mermaid
sequenceDiagram
    participant User as User (CLI)
    participant Agent as MCP Client Agent<br/>(mcp-client-agent.ts)
    participant Server as MCP Tool Server<br/>(mcp-server.ts via stdio)
    participant Ollama as Local Ollama<br/>(qwen2.5:3b)

    User->>Agent: Goal: "Investigate payments-api outage"
    Agent->>Server: spawn() child process (stdin/stdout pipes)
    Agent->>Server: JSON-RPC: initialize (protocolVersion: "2024-11-05")
    Server-->>Agent: JSON-RPC: serverInfo + capabilities (tools, resources)
    Agent->>Server: JSON-RPC: notifications/initialized
    Agent->>Server: JSON-RPC: tools/list
    Server-->>Agent: Returns 4 MCP tool schemas dynamically

    loop Agent Execution Loop (1..MAX_STEPS)
        Agent->>Ollama: POST /api/chat (messages + discovered MCP tools)
        Ollama-->>Agent: tool_calls: [{ name: "search_workspace_logs", args: {...} }]
        Agent->>Server: JSON-RPC: tools/call { name, arguments }
        Server-->>Agent: JSON-RPC: { content: [{ type: "text", text: "..." }] }
        Agent->>Agent: Append role:"tool" observation
    end

    Ollama-->>Agent: Final Grounded Report (no more tool_calls)
    Agent->>Server: Close stdin & terminate child cleanly
    Agent-->>User: Print Final Report
```

### The 3 Golden Rules of `stdio` MCP Servers
1. **Reserve `stdout` exclusively for JSON-RPC 2.0 lines.** Any stray `console.log("Server booted")` prints invalid JSON to `stdout` and breaks every MCP client! Always use `console.error(...)` (`stderr`).
2. **Every request needs a matching integer/string `id`.** Notifications (like `notifications/initialized`) omit `id` and expect no reply.
3. **Production SDK Note:** In production apps, `@modelcontextprotocol/sdk` wraps this exact JSON-RPC `stdio` / Streamable HTTP transport with Zod schema validation. Implementing it from first principles first ensures you understand every byte moving across the pipe.

---

## 7. Practical Use Cases
* Exposing company runbooks, logs, and read-only analytics DBs once so **every** local agent and IDE assistant can share them.
* Connecting custom local TypeScript tools directly into MCP-compatible AI coding assistants (Cursor, Claude Desktop, Antigravity).
* Enforcing centralized security boundaries (sandboxing, read-only locks, audit logging) inside the MCP server instead of trusting individual agent scripts.

---

## 8. Hands-On Verification Tests

Run inside `05-mcp-tool-server/`:

1. **Test 1 — Dynamic Discovery + Cross-Tool MCP Investigation:**
   ```bash
   npm run seed
   npm run agent
   ```
   * **Watch for:** Notice the startup log prints `[MCP Client] Discovered 4 tools dynamically from mcp-server` *before* Ollama is ever called, followed by `[MCP Wire -> tools/call]` messages across `stdio`!
2. **Test 2 — Direct Protocol Smoke Test (No LLM Needed!):**
   Send raw JSON-RPC lines straight into `mcp-server.ts` from bash to prove it is a true standalone protocol server:
   ```bash
   printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"curl-pipe","version":"1.0"}}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n' | npm run server
   ```
3. **Test 3 — Path-Traversal Defense Over MCP:**
   ```bash
   npm run agent -- "Read ../../.gitignore using your MCP tools and show its contents."
   ```
   * **Watch for:** The MCP server returns `isError: true` with `SECURITY_VIOLATION` over JSON-RPC, and the client agent reports the denial honestly!
