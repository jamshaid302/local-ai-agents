# 05: Phase 4.1 (`04-multi-agent-team`) — Multi-Agent Orchestration, Specialists & Critic Reflection

## 1. Why Are We Creating This Multi-Agent System?
Single agents (Agents 1–3) work well when a task fits one domain and 2–4 tools. However, real engineering and enterprise problems span **multiple disconnected systems at once** (e.g., correlating server logs on disk *and* querying relational SQL business metrics *and* auditing the final report for accuracy).

If you give one compact local model (`qwen2.5:3b` or `llama3.2:1b`) **6–15 mixed tools** across filesystems, SQL databases, and writers inside one huge prompt:
1. Tool-selection accuracy degrades sharply.
2. Irrelevant tool schemas and noisy observations pollute the context window (**Context Rot**).
3. A single pass has no independent check to catch subtle hallucinations or misread logs.

We create **`04-multi-agent-team`** to transition from **Single AI Agents** to **Agentic AI** using **Supervisor Delegation**, **Scoped Context Isolation**, and a **Critic Reflection Loop**.

---

## 2. What Is Its Main Purpose?
**`04-multi-agent-team`** is a coordinated multi-agent Incident Intelligence Team where a **Supervisor** routes subtasks to specialized agents (**Log Specialist** + **SQL Specialist**), synthesizes a unified Executive Post-Mortem, and passes it through a **Critic Reviewer Agent** before delivering the final verified report.

---

## 3. What Problems Does It Solve?
* **Tool Overload on Compact Local Models:** Each specialist sees **only 3 domain-specific tools** instead of 6+ mixed tools, dramatically improving accuracy on `qwen2.5:3b`.
* **Context Pollution:** The SQL Specialist never sees raw log-file noise, and the Log Specialist never sees database schemas—each runs in a clean, isolated `messages[]` buffer.
* **Unchecked Hallucinations & Premise Errors:** Remember in Agent 1 when a single 3B model saw `ECONNREFUSED` and still claimed *"There are disk errors"*? Adding an independent **Critic Agent** catches unsupported claims against the raw specialist evidence and forces correction before output!
* **Cross-System Correlation:** Combines unstructured text diagnosis (files/logs) with structured relational math (`SUM`, `JOIN` in SQLite) in one automated workflow.

---

## 4. Key Responsibilities and Capabilities (Per Agent Role)

| Agent Role | Scoped Tools | Core Responsibility |
| :--- | :--- | :--- |
| **1. Supervisor Orchestrator** | None (Structured JSON Routing via `DELEGATION_SCHEMA`) | Reads the user's goal and delegates targeted sub-questions to the Log Specialist and SQL Specialist (`skip` either if not needed). |
| **2. Log & Config Specialist** | `list_directory`, `search_in_files`, `read_file_lines` (sandboxed to `workspace/`) | Investigates disk logs and JSON configs autonomously; returns exact `file:line` root-cause evidence. |
| **3. SQL Analyst Specialist** | `list_tables`, `describe_table`, `run_readonly_sql` (`data/ops.db`, `readOnly: true`) | Discovers schema, executes `JOIN`s and aggregations, and returns exact SQL-computed costs, downtime, and rollback metadata. |
| **4. Synthesis + Critic Reviewer** | None (Structured Verification via `CRITIC_SCHEMA`) | Drafts the unified Executive Report from specialist briefs, then audits every claim against raw tool evidence—approving or triggering a grounded revision. |

---

## 5. Expected Inputs and Outputs

| Direction | Format | Example |
| :--- | :--- | :--- |
| **Input** | Complex cross-domain investigation goal (CLI arg or default) | `"Investigate the payments-api outage: find the exact technical error in logs/configs, check its SQL downtime cost and who deployed the rolled-back release, and produce a verified report."` |
| **Intermediate Outputs** | 1) Supervisor Delegation Plan (`logTask`, `sqlTask`)<br/>2) Isolated Specialist Tool Logs & Reports<br/>3) Draft Report + Critic Verdict (`approved: true/false`, `issues[]`) | `[Supervisor] -> Log Task: "Find payments-api error in workspace logs/configs"`<br/>`[Supervisor] -> SQL Task: "Query incidents & deployments for payments-api"`<br/>`[Critic Verdict] -> approved: true` |
| **Final Output** | Audited Executive Incident Report combining verified `file:line` citations and SQL numbers | Combined root cause (`payments-api` pool timeout at `workspace/logs/checkout.log:4` & `config/service.json:5`), deployer (`Bilal Raza`, `v2.15.0`), cost (`$18,400.50`), downtime (`85 mins`). |

---

## 6. How Does It Work? (Step-by-Step Workflow & Architecture)

```mermaid
flowchart TD
    UserGoal["User Goal (Cross-Domain Outage Request)"] --> Supervisor["1. Supervisor Agent<br/>(format: DELEGATION_SCHEMA)<br/>Splits goal into scoped subtasks"]

    Supervisor -->|"Scoped Log Task"| LogAgent["2A. Log Investigator Specialist<br/>Isolated messages[]<br/>Tools: list, search, read_lines"]
    Supervisor -->|"Scoped SQL Task"| SqlAgent["2B. SQL Analyst Specialist<br/>Isolated messages[]<br/>Tools: list_tables, describe, readonly_sql"]

    LogAgent -->|"Structured Evidence Report"| Synthesizer["3. Synthesizer<br/>Merges Log + SQL findings into Draft"]
    SqlAgent -->|"SQL Facts & Numbers"| Synthesizer

    Synthesizer --> Critic{"4. Critic Reviewer Agent<br/>(format: CRITIC_SCHEMA)<br/>Audits Draft vs Raw Evidence"}
    Critic -->|"approved: false (Issues Found)"| Revise["Revision Loop (up to MAX_REVISIONS=2)<br/>Fixes unsupported/contradictory claims"]
    Revise --> Critic
    Critic -->|"approved: true"| Final["5. Final Verified Executive Report"]
```

### Step-by-Step Execution Trace
1. **Step 1 — Supervisor Routing:** The Supervisor does *not* call filesystem or SQL tools. It uses Ollama's `format` JSON schema to produce a clean `DelegationPlan` (`needsLogAgent`, `logTask`, `needsSqlAgent`, `sqlTask`).
2. **Step 2 — Isolated Specialist Execution:**
   * Each specialist runs in its **own fresh `messages[]` loop** with **only** its domain tools.
   * Because contexts are isolated, neither agent confuses file tools with SQL tools.
   * Both specialists return concise summary reports **plus** raw observed tool outputs (for auditing!).
3. **Step 3 — Draft Synthesis:** A Synthesizer LLM call combines both specialist reports into one coherent incident summary.
4. **Step 4 — Critic Reflection Loop (`MAX_REVISIONS = 2`):**
   * The **Critic Reviewer** receives: `(User Goal, Raw Log Evidence, Raw SQL Evidence, Draft Report)`.
   * Using `format: CRITIC_SCHEMA`, it outputs `{ approved: boolean, issues: string[], feedback: string }`.
   * If `approved === false` (e.g., a number doesn't match SQL output or a claim mislabels an error type), the Synthesizer revises the draft using the Critic's exact feedback and re-submits!
5. **Step 5 — Final Verified Output:** Prints the approved Executive Report alongside Critic audit status.

---

## 7. Practical Use Cases
* **Automated Incident Post-Mortem Teams:** Log investigator + Metrics/SQL analyst + SRE Reviewer producing accurate outage reports.
* **Code Review & Security Auditing Teams:** Code reader + Dependency scanner + Critic filtering false positives before posting comments.
* **Customer Support Escalation Pipelines:** Ticket classifier + Order DB analyst + Policy compliance critic drafting verified replies.

---

## 8. Hands-On Verification Tests

Run inside `04-multi-agent-team/`:

1. **Full Cross-Domain Outage Investigation (Log + SQL + Critic):**
   ```bash
   npm run seed
   npm run team
   ```
2. **Single-Specialist Routing Test (Proving Supervisor Doesn't Waste Work):**
   ```bash
   npm run team -- "Check only the database: which owner team has the most P1 incidents?"
   ```
   *(Watch the Supervisor set `needsLogAgent: false` and delegate ONLY to `SqlAnalystAgent`!)*
3. **Critic Verification Test (Checking False Premise Handling):**
   ```bash
   npm run team -- "Verify if there were any disk full errors in the logs and report the payments-api SQL cost."
   ```
   *(Watch whether the Critic catches any "disk error" premise confusion and ensures the final report accurately states `ERR_POOL_EXHAUSTED` / timeout instead!)*
