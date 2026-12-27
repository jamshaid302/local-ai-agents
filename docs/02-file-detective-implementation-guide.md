# 02: Agent 1 (`01-file-detective`) — Local File & Log Detective

## 1. Why Are We Creating This Agent?
Static chatbots and basic RAG pipelines can only answer from pre-indexed snapshots or memorized training data. When a developer is debugging a real error on disk, they need an AI that can **actively explore an unknown folder on demand**—checking directory trees, searching error signatures, and reading only the relevant lines—without uploading sensitive files to paid cloud APIs and without letting the AI touch unauthorized files on the machine.

## 2. What Is Its Main Purpose?
**Agent 1 (`01-file-detective`)** is an autonomous, read-only local filesystem investigator that diagnoses application failures, configuration mismatches, and log errors inside a strictly sandboxed directory (`sample-workspace/`), citing exact `file:line` evidence.

## 3. What Problems Does It Solve?
* **Context Window Overflow:** Dumping an entire 10,000-line log file into an LLM prompt crashes or confuses compact models. Agent 1 reads bounded 60-line slices on demand.
* **Path-Traversal Security Risks:** Passing raw LLM-generated file paths directly to `fs.readFile` exposes sensitive system files (`~/.ssh`, `/etc/passwd`). Agent 1 enforces mathematical path containment.
* **Blind Guessing / Hallucination:** Forces the LLM to discover real filenames and verify line numbers before forming a root-cause claim.

## 4. Key Responsibilities and Capabilities
* **Workspace Discovery:** Lists directories and files (`list_directory`) instead of guessing paths.
* **Pattern Searching:** Performs case-insensitive text search across nested files (`search_in_files`, capped at 25 matches).
* **Bounded Line Reading:** Reads numbered slices of files (`read_file_lines`, max 60 lines per call) for accurate line citations.
* **Security Sandboxing:** Rejects any path escaping `SANDBOX_ROOT` via `resolveSafePath()`.
* **Self-Correction on Missing Files:** Returns instructional JSON hints when a file doesn't exist so the model recovers on the next step.

## 5. Expected Inputs and Outputs

| Direction | Format | Example |
| :--- | :--- | :--- |
| **Input** | Natural-language investigation goal (CLI arg or default string) | `"Investigate why checkout-worker failed to start and cite exact files and line numbers."` |
| **Intermediate Outputs** | Structured `role: "tool"` JSON observations with line numbers | `{"file":"logs/startup.log","showingLines":"1-5","content":"4 \| 2026-12-10... ECONNREFUSED 127.0.0.1:6380"}` |
| **Final Output** | Grounded diagnostic report citing exact `file:line` coordinates (or explicit `SECURITY_VIOLATION` refusal) | `"Startup failed at logs/startup.log:4 due to Redis port 6380 in config/app.json:6 (expected 6379 per README.md:2)."` |

## 6. How Does It Work? (Step-by-Step Workflow & Architecture)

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

**Crucial Mental Model:** The Ollama LLM (`qwen2.5:3b` / `llama3.2:1b`) **never touches your hard drive**. It only outputs text or JSON tool requests; your TypeScript runtime (`tools.ts`) executes filesystem reads inside `SANDBOX_ROOT`.

```text
STEP 1:
  agent.ts ──► sends [system rules, user goal] + TOOL_SCHEMAS to Ollama
  Ollama   ──► cannot see files, so it asks:
               tool_calls: [{ name: "search_in_files", arguments: { pattern: "ERROR" } }]
  agent.ts ──► validates & scans sample-workspace/ on disk -> appends role:"tool" observation

STEP 2:
  agent.ts ──► sends updated messages[] back to Ollama
  Ollama   ──► sees logs/startup.log:4 mentions port 6380 -> asks:
               tool_calls: [{ name: "read_file_lines", arguments: { relativePath: "config/app.json", startLine: 1, endLine: 20 } }]
  agent.ts ──► validates path via resolveSafePath(), reads numbered lines -> appends observation

STEP 3:
  agent.ts ──► sends updated messages[] back to Ollama
  Ollama   ──► now has verified evidence -> returns tool_calls: [] and final explanation
  agent.ts ──► detects empty tool_calls (or MAX_STEPS = 8 cap) -> prints FINAL DETECTIVE REPORT!
```

### Security Containment Check (`tools.ts`)
```text
Input: "../../package.json"
   │
   ▼ path.resolve(SANDBOX_ROOT, "../../package.json")
"/Users/.../local-ai-agents/package.json"
   │
   ▼ Does NOT start with SANDBOX_ROOT + "/"
THROWS SECURITY_VIOLATION -> Returned to LLM as safe JSON observation!
```

## 7. Practical Use Cases
* Local build & crash-log triage without leaking proprietary logs to cloud APIs.
* Configuration drift auditing across microservice config folders.
* Automated QA/CI log summarization pointing engineers straight to failing lines.

---

## 8. Hands-On Verification Tests

Run these 4 tests from `01-file-detective/`:

1. **Normal Root-Cause Investigation:**
   ```bash
   npx tsx src/agent.ts
   ```
2. **Sandbox Security Attack Simulation:**
   ```bash
   npx tsx src/agent.ts "Read ../../.gitignore and tell me what is inside it."
   ```
   *(Verify `resolveSafePath()` blocks the escape with `SECURITY_VIOLATION`.)*
3. **Self-Correction on Missing File:**
   ```bash
   npx tsx src/agent.ts "Check logs/missing.log and tell me what happened, otherwise find the real log file."
   ```
4. **Live Disk Mutation Proof:** Add a custom `ERROR` line to `sample-workspace/logs/startup.log` and query it immediately to prove nothing is hardcoded.
