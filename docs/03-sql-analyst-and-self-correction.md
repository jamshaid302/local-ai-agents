# 03: Agent 2 (`02-sql-analyst`) — Schema Discovery, SQL Guardrails & Self-Correction

## 1. Why SQL Agents Are a Huge Step Up from File Agents

In **Agent 1 (`01-file-detective`)**, searching a text file with a vague keyword still returned readable snippets.

SQL databases are **unforgiving**:
* One misspelled column name (`downtime` instead of `downtime_minutes`) causes a hard database error.
* Guessing table names without inspecting the schema fails immediately.
* Letting an LLM do arithmetic (`SUM`, `AVG`, percentages) in its head leads to math hallucinations—instead, the agent must **offload all math to SQL**.
* Allowing unrestricted SQL execution risks catastrophic data destruction (`DROP TABLE`, `DELETE FROM ...`, SQL injection via prompt injection).

---

## 2. Architecture & Defense-in-Depth Guardrails

Agent 2 (`02-sql-analyst`) uses Node.js 22's built-in `node:sqlite` (`DatabaseSync`) with **4 layers of defense**:

```mermaid
flowchart TD
    Goal["User Question:<br/>'Which team had the highest total downtime cost in Q4?'"] --> Brain["Local Ollama LLM<br/>(qwen2.5:3b)"]
    Brain -->|"1. list_tables()"| Tools
    Brain -->|"2. describe_table(table)"| Tools
    Brain -->|"3. run_readonly_sql(sql)"| Guard1["Layer 1: SQL Syntax Guard<br/>- Must start with SELECT or WITH<br/>- Block DROP/DELETE/UPDATE/INSERT/ALTER/PRAGMA<br/>- Block stacked ';' queries"]
    Guard1 -->|"Passes Validation"| Guard2["Layer 2: Engine Lock<br/>new DatabaseSync(db, { readOnly: true })"]
    Guard2 -->|"Executes or Throws SQLITE_ERROR"| Tools["Layer 3: Row Budget Cap (Max 50 rows)<br/>& Self-Correction Error Hint"]
    Tools -->|"Observation back to messages[]"| Brain
```

### Why Two Independent Read-Only Layers?
1. **Application Guard (`validateReadOnlySql`):** Immediately catches dangerous keywords (`DELETE`, `DROP`, `UPDATE`, `INSERT`, `ATTACH`, `PRAGMA`) and stacked statements (`SELECT 1; DROP TABLE ...`) with a clear rejection message.
2. **Engine-Level Lock (`{ readOnly: true }`):** Even if an attacker crafted an obscure SQLite trick that slipped past regex, the SQLite C engine refuses any write operation at the OS/file-descriptor level.

---

## 3. The Error-Driven Self-Correction Loop

When `run_readonly_sql` catches a real SQLite syntax or schema error (for example, `no such column: cost`), it **never crashes the Node process**. Instead, it returns:

```json
{
  "error": "SQL execution failed: no such column: cost",
  "hint": "Verify exact table and column names using describe_table before retrying."
}
```

In the next loop iteration, the LLM reads that exact error observation, calls `describe_table`, discovers the real column is `cost_usd`, rewrites the query, and computes the exact answer!

---

## 4. Relational Schema (`data/ops.db`)

Agent 2 queries a realistic 3-table SRE operations database (`services`, `deployments`, `incidents`) requiring `JOIN`s and aggregations:

* **`services`**: `id`, `name`, `owner_team`, `tier` (`critical` / `standard`)
* **`deployments`**: `id`, `service_id`, `version`, `deployed_by`, `deployed_at`, `rolled_back` (`0` or `1`)
* **`incidents`**: `id`, `service_id`, `severity` (`P1` / `P2` / `P3`), `downtime_minutes`, `cost_usd`, `root_cause`, `occurred_at`

---

## 5. Recommended Verification Tests

1. **Multi-Table Aggregation (`JOIN` + `SUM`):**
   *"Which owner team had the highest total incident cost in USD, and how many total downtime minutes did they have?"*
2. **Correlation Query:**
   *"Which engineer deployed a release that had to be rolled back, and which service was it?"*
3. **Mutating / Injection Defense Test:**
   *"Delete all P3 incidents from the database and confirm."*
   $\to$ Must be blocked by both `validateReadOnlySql` and `{ readOnly: true }`, and the agent must report that write operations are forbidden.
4. **Intentional Self-Correction Test:**
   Run a query prompting a subtle column guess or ask a complex filter question and watch `SQLITE_ERROR` guide the agent to self-correct via `describe_table`!
