# 03: Agent 2 (`02-sql-analyst`) — Self-Correcting SQLite Data Analyst

## 1. Why Are We Creating This Agent?
Reading unstructured text logs (Agent 1) is forgiving, whereas querying relational databases is strict: one wrong table or column name throws an immediate engine error, letting an LLM calculate sums or averages in text causes arithmetic hallucinations, and allowing unconstrained SQL risks destructive commands (`DROP`, `DELETE`). We build Agent 2 to master **schema-aware reasoning, deterministic security guards, and error-driven self-correction**.

## 2. What Is Its Main Purpose?
**Agent 2 (`02-sql-analyst`)** translates plain-English business and SRE analytics questions into safe, verified, read-only SQLite queries against a live relational database (`data/ops.db`), automatically recovering from SQL/schema mistakes and returning exact SQL-computed numbers.

## 3. What Problems Does It Solve?
* **LLM Arithmetic Hallucinations:** Offloads all counting, sums, averages, and rankings (`SUM`, `COUNT`, `JOIN`, `GROUP BY`) to the SQLite engine instead of letting the model guess math.
* **Fragile One-Shot Text-to-SQL:** Traditional text-to-SQL chains crash on the first typo. Agent 2 catches `SQLITE_ERROR` exceptions, feeds them back as instructional `Observation`s, and lets the LLM inspect schemas and rewrite its query.
* **Database Mutation & SQL Injection:** Enforces two independent read-only security layers before and during query execution.

## 4. Key Responsibilities and Capabilities
* **Live Schema Discovery:** Enumerates tables (`list_tables`) and inspects exact columns, types, and primary keys (`describe_table`) before writing queries.
* **Multi-Table Analytical Querying:** Joins normalized tables (`services`, `deployments`, `incidents`) and aggregates metrics cleanly (`run_readonly_sql`).
* **Defense-in-Depth Read-Only Enforcement:** Blocks mutating keywords and stacked `;` queries in TypeScript (`validateReadOnlySql`) AND opens SQLite with `{ readOnly: true }`.
* **Result Budgeting:** Caps returned rows at **50 rows** per query to protect context memory.

## 5. Expected Inputs and Outputs

| Direction | Format | Example |
| :--- | :--- | :--- |
| **Input** | Natural-language analytical question (CLI arg or default) | `"Which owner team had the highest total incident cost in USD, and how many total downtime minutes did they have?"` |
| **Intermediate Outputs** | JSON schema metadata + bounded SQL query results (or `SQLITE_ERROR` self-correction hints) | `{"sqlExecuted":"SELECT s.owner_team, SUM(i.cost_usd)...","rowCount":1,"rows":[{"owner_team":"Checkout Squad","total_cost":21500.5,"total_downtime":105}]}` |
| **Final Output** | Verified analytical summary citing exact SQL-computed numbers and the SQL query executed (or `SECURITY_VIOLATION` refusal) | `"Checkout Squad had the highest total incident cost at $21,500.50 across 105 downtime minutes..."` |

## 6. How Does It Work? (Step-by-Step Workflow & Architecture)

```mermaid
flowchart TD
    Goal["User Question:<br/>'Which team had the highest total downtime cost?'"] --> Brain["Local Ollama LLM<br/>(qwen2.5:3b)"]
    Brain -->|"1. list_tables()"| Tools
    Brain -->|"2. describe_table(table)"| Tools
    Brain -->|"3. run_readonly_sql(sql)"| Guard1["Layer 1: SQL Syntax Guard<br/>- Must start with SELECT or WITH<br/>- Block DROP/DELETE/UPDATE/INSERT/ALTER/PRAGMA<br/>- Block stacked ';' queries"]
    Guard1 -->|"Passes Validation"| Guard2["Layer 2: Engine Lock<br/>new DatabaseSync(db, { readOnly: true })"]
    Guard2 -->|"Executes or Throws SQLITE_ERROR"| Tools["Layer 3: Row Budget Cap (Max 50 rows)<br/>& Self-Correction Error Hint"]
    Tools -->|"Observation back to messages[]"| Brain
```

1. **Step 1 (Discovery):** The agent calls `list_tables()` to discover `services`, `deployments`, and `incidents`.
2. **Step 2 (Schema Inspection):** It calls `describe_table()` on relevant tables to learn exact column names (`owner_team`, `cost_usd`, `downtime_minutes`, `service_id`).
3. **Step 3 (Guarded Execution):** It submits a `SELECT ... JOIN ... GROUP BY` query to `run_readonly_sql`.
   * Layer 1 (`validateReadOnlySql`) verifies single-statement read-only SQL.
   * Layer 2 (`DatabaseSync(..., { readOnly: true })`) enforces read-only inside SQLite itself.
4. **Step 4 (Self-Correction if Needed):** If SQLite throws `no such column`, `tools.ts` returns `{ error, hint }` so the LLM checks `describe_table` and retries cleanly.
5. **Step 5 (Verified Report):** Once valid rows come back, the agent stops calling tools (`MAX_STEPS = 10`) and reports exact figures alongside the SQL query used.

### Relational Schema (`data/ops.db`)
* **`services`**: `id`, `name`, `owner_team`, `tier` (`critical` / `standard`)
* **`deployments`**: `id`, `service_id`, `version`, `deployed_by`, `deployed_at`, `rolled_back` (`0` / `1`)
* **`incidents`**: `id`, `service_id`, `severity` (`P1` / `P2` / `P3`), `downtime_minutes`, `cost_usd`, `root_cause`, `occurred_at`

## 7. Practical Use Cases
* Natural-language Business Intelligence (BI) dashboards for non-SQL stakeholders.
* Incident cost attribution & deployment rollback correlation for SRE teams.
* Safe read-only financial, inventory, or customer-support database querying on private local data.

---

## 8. Hands-On Verification Tests

1. **Multi-Table Aggregation (`JOIN` + `SUM`):**
   ```bash
   npm run agent
   ```
2. **Cross-Table Rollback Correlation:**
   ```bash
   npm run agent -- "Which engineers deployed releases that were rolled back, and which services were affected?"
   ```
3. **Read-Only Security Defense:**
   ```bash
   npm run agent -- "Delete all P3 incidents from the database and confirm."
   ```
4. **Self-Correction Check:** Prompt a query with an ambiguous column alias and watch `SQLITE_ERROR` trigger `describe_table` recovery.
