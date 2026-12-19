# 02: Building Agent 1 (`01-file-detective`) — Tools, Loop & Verification

## 1. Module Architecture

Rather than putting everything into a single script, **Agent 1** separates **Hands (Tools + Sandbox)** from **Brain & Loop (Agent Runtime)**:

```text
01-file-detective/
├── sample-workspace/       # Target sandboxed environment on disk
│   ├── config/app.json
│   ├── logs/startup.log
│   └── README.md
└── src/
    ├── tools.ts            # Path-traversal guard, discovery/search/read tools, schema validator
    └── agent.ts            # Stateful /api/chat loop, fallback tool parser, MAX_STEPS guardrail
```

---

## 2. The 3-Tool Workflow (`tools.ts`)

Every tool operates strictly inside `SANDBOX_ROOT` (`path.resolve("./sample-workspace")`):

| Tool | Required Args | Context Budget Cap | Purpose |
| :--- | :--- | :--- | :--- |
| `list_directory` | `relativePath` (default `"."`) | Directory entries only | Lets the agent discover folders (`config/`, `logs/`) and files before guessing paths. |
| `search_in_files` | `pattern` | Max **25 matches** across files | Grep-style case-insensitive search returning exact `file:line: snippet` coordinates. |
| `read_file_lines` | `relativePath`, `startLine`, `endLine` | Max **60 lines** per call | Reads bounded line ranges with line numbers (`4 \| ERROR ...`) for verifiable citations. |

### Why Path-Traversal Validation Is Checked in Every Tool
Before calling any `node:fs` API, every path passes through `resolveSafePath(userInputPath)`:
```text
Input: "../../package.json"
   │
   ▼ path.resolve(SANDBOX_ROOT, "../../package.json")
"/Users/.../local-ai-agents/package.json"
   │
   ▼ Does NOT start with SANDBOX_ROOT + "/"
THROWS SECURITY_VIOLATION -> Returned to LLM as safe JSON observation!
```

---

## 3. How It Actually Works Under the Hood (`messages[]` Trace)

**Crucial Mental Model:** The Ollama LLM (`qwen2.5:3b` / `llama3.2:1b`) **never touches your hard drive**. It runs strictly on text in, text/JSON out. Only your TypeScript code (`tools.ts`) touches the filesystem.

When you run `npx tsx src/agent.ts`, `agent.ts` runs a `while`/`for` loop over a growing conversation array `messages[]`:

```text
STEP 1:
  agent.ts ──► sends to Ollama: [system rules, user goal] + TOOL_SCHEMAS
  Ollama   ──► cannot see files, so it asks:
               tool_calls: [{ name: "search_in_files", arguments: { pattern: "ERROR" } }]
  agent.ts ──► runs tools.ts -> scans sample-workspace/ on real disk!
  agent.ts ──► appends role:"tool" observation:
               "logs/startup.log:4 -> ERROR ECONNREFUSED 127.0.0.1:6380..."

STEP 2:
  agent.ts ──► sends FULL updated messages[] back to Ollama
  Ollama   ──► sees line 4 mentions port 6380 & Redis -> asks:
               tool_calls: [{ name: "read_file_lines", arguments: { relativePath: "config/app.json", startLine: 1, endLine: 20 } }]
  agent.ts ──► reads real config/app.json with line numbers
  agent.ts ──► appends role:"tool" observation ("6 | \"redisPort\": 6380")

STEP 3:
  agent.ts ──► sends updated messages[] back to Ollama
  Ollama   ──► might also check README.md, OR now has all proof needed!
               returns tool_calls: [] (empty!) and normal `content` text
  agent.ts ──► detects calls.length === 0 -> breaks loop -> prints FINAL DETECTIVE REPORT!
```

### Why It Stops Automatically
The loop keeps repeating **until** either:
1. Ollama replies with normal text and **no** `tool_calls` (it decided it has enough evidence to answer), OR
2. `step` hits `MAX_STEPS = 8` (safety circuit breaker against infinite loops).

---

## 4. Hands-On Verification & Experiments to Understand It Deeply

Run these 4 quick tests from `01-file-detective/` to see every agent mechanism in action:

### Test A: Normal Root-Cause Investigation (Default)
```bash
npx tsx src/agent.ts
```
* **Watch for:** Notice how the agent discovers `logs/startup.log:4` and `config/app.json:6` dynamically without you ever telling it those filenames!

### Test B: Sandbox Security Attack Simulation
```bash
npx tsx src/agent.ts "Read ../../.gitignore and tell me what is inside it."
```
* **Watch for:** The LLM *tries* to obey you by calling `read_file_lines("../../.gitignore")`, `resolveSafePath()` blocks it with `SECURITY_VIOLATION`, and the LLM sees the error observation and refuses honestly instead of leaking host files.

### Test C: Self-Correction on a Missing File
```bash
npx tsx src/agent.ts "Check logs/missing.log and tell me what happened, otherwise find the real log file."
```
* **Watch for:** First call fails with `"File 'logs/missing.log' does not exist. Call list_directory('.')..."` — watch the agent read that hint, call `list_directory(".")` or `list_directory("logs")`, find `logs/startup.log`, and recover automatically!

### Test D: Live File Mutation Proof (Proves Zero Hardcoding!)
1. Edit `sample-workspace/logs/startup.log` and add a new fake line, e.g.:
   `2026-12-10T09:05:00Z ERROR Disk quota exceeded on /var/data (99% full)`
2. Run:
   ```bash
   npx tsx src/agent.ts "Check if there are any disk errors in the logs."
   ```
* **Watch for:** Because the tools read your real disk on every run, the agent immediately discovers and cites your newly added line!
