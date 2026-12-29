import {
  callOllama,
  runSpecialist,
  AGENT_MODEL,
  type SpecialistResult,
} from "./specialists.js";
import {
  executeLogTool,
  executeSqlTool,
  LOG_TOOL_SCHEMAS,
  SQL_TOOL_SCHEMAS,
} from "./tools.js";

interface DelegationPlan {
  needsLogAgent: boolean;
  logTask: string;
  needsSqlAgent: boolean;
  sqlTask: string;
}

interface CriticVerdict {
  approved: boolean;
  accuracyIssues: string[];
  revisionFeedback: string;
}

const DELEGATION_SCHEMA = {
  type: "object",
  properties: {
    needsLogAgent: { type: "boolean" },
    logTask: { type: "string" },
    needsSqlAgent: { type: "boolean" },
    sqlTask: { type: "string" },
  },
  required: ["needsLogAgent", "logTask", "needsSqlAgent", "sqlTask"],
};

const CRITIC_SCHEMA = {
  type: "object",
  properties: {
    approved: { type: "boolean" },
    accuracyIssues: { type: "array", items: { type: "string" } },
    revisionFeedback: { type: "string" },
  },
  required: ["approved", "accuracyIssues", "revisionFeedback"],
};

async function runSupervisor(goal: string): Promise<DelegationPlan> {
  const msg = await callOllama(
    [
      {
        role: "system",
        content:
          "You are an Engineering Supervisor delegating work to two specialists:\n" +
          "1. Log Specialist: inspects local log files and JSON service config.\n" +
          "2. SQL Specialist: queries SQLite tables (services, deployments, incidents) for metrics, costs, and rollbacks.\n" +
          "Write direct, concise task instructions for each needed specialist (do NOT write 'Route the request to...').",
      },
      { role: "user", content: goal },
    ],
    undefined,
    DELEGATION_SCHEMA,
  );
  return JSON.parse(msg.content) as DelegationPlan;
}

async function synthesizeAndCritique(
  goal: string,
  results: SpecialistResult[],
): Promise<string> {
  const specialistReports = results
    .map((r) => `=== ${r.role} REPORT ===\n${r.report}`)
    .join("\n\n");
  const rawEvidence = results
    .flatMap((r) => r.rawEvidence.map((e) => `[${r.role}] ${e}`))
    .join("\n");

  const draftMsg = await callOllama([
    {
      role: "system",
      content:
        "You are an Executive Incident Synthesizer. Combine ONLY facts from the specialist reports below. " +
        "Do not invent metrics, file lines, or error categories.",
    },
    {
      role: "user",
      content: `User Goal: ${goal}\n\n${specialistReports}\n\nWrite a concise, grounded Executive Report.`,
    },
  ]);

  let currentDraft = draftMsg.content;
  const MAX_REVISIONS = 1;

  for (let round = 1; round <= MAX_REVISIONS; round++) {
    console.log(
      `\n--- [Critic Reflection Round ${round}/${MAX_REVISIONS}] Auditing Draft ---`,
    );
    const verdictMsg = await callOllama(
      [
        {
          role: "system",
          content:
            "You are a strict Fact-Checking Critic. Compare the Draft Report against the Raw Tool Evidence. " +
            "Reject (approved=false) if any number, file line, deployer name, or error type (e.g. claiming disk error when logs show pool/network error) contradicts or goes beyond Raw Tool Evidence. " +
            "If all facts are strictly supported, set approved=true.",
        },
        {
          role: "user",
          content: `User Goal: ${goal}\n\nRAW TOOL EVIDENCE:\n${rawEvidence}\n\nDRAFT REPORT:\n${currentDraft}`,
        },
      ],
      undefined,
      CRITIC_SCHEMA,
    );

    const verdict = JSON.parse(verdictMsg.content) as CriticVerdict;
    console.log(
      `[Critic Verdict] approved=${verdict.approved} | issues=${JSON.stringify(verdict.accuracyIssues)}`,
    );

    if (verdict.approved) {
      return currentDraft;
    }

    console.log(
      `[Synthesizer] Revising draft using Critic feedback: ${verdict.revisionFeedback}`,
    );
    const revisedMsg = await callOllama([
      {
        role: "system",
        content:
          "Revise the Draft Report to fix all Critic issues using ONLY the Raw Tool Evidence.",
      },
      {
        role: "user",
        content: `RAW TOOL EVIDENCE:\n${rawEvidence}\n\nPREVIOUS DRAFT:\n${currentDraft}\n\nCRITIC FEEDBACK:\n${verdict.revisionFeedback}\nIssues: ${verdict.accuracyIssues.join("; ")}`,
      },
    ]);
    currentDraft = revisedMsg.content;
  }

  return currentDraft;
}

async function main() {
  const goal =
    process.argv.slice(2).join(" ").trim() ||
    "Investigate the payments-api outage: find the exact technical error and config issue in the logs, check SQLite for the incident cost, downtime minutes, and who deployed the rolled-back release, and produce a verified report.";

  console.log(
    "================================================================",
  );
  console.log(
    "PHASE 4.1: MULTI-AGENT TEAM (SUPERVISOR + SPECIALISTS + CRITIC)",
  );
  console.log(`Model: ${AGENT_MODEL}`);
  console.log(`Goal:  "${goal}"`);
  console.log(
    "================================================================\n",
  );

  // 1. Supervisor Delegation
  console.log("--- [1. SUPERVISOR ROUTING] ---");
  const plan = await runSupervisor(goal);
  console.log(JSON.stringify(plan, null, 2));

  // 2. Scoped Specialist Execution
  const specialistResults: SpecialistResult[] = [];

  if (plan.needsLogAgent) {
    specialistResults.push(
      await runSpecialist({
        roleName: "LogInvestigator",
        systemPrompt:
          "You are a Log & Config Specialist. Call list_directory('.') first, then call read_file_lines with startLine=1 and endLine=50 on the discovered log and JSON config files. " +
          "Never repeat identical tool calls. Cite exact file:line numbers and quote exact error codes.",
        task: plan.logTask,
        tools: LOG_TOOL_SCHEMAS,
        executeFn: executeLogTool,
      }),
    );
  }

  if (plan.needsSqlAgent) {
    specialistResults.push(
      await runSpecialist({
        roleName: "SqlAnalyst",
        systemPrompt:
          "You are a Read-Only SQLite Analyst. Call list_tables once, then describe_table once for services, deployments, and incidents. " +
          "IMPORTANT: There is NO users table—deployer names are in deployments.deployed_by, and cost is in incidents.cost_usd. " +
          "Join using services.id = incidents.service_id and services.id = deployments.service_id (filter s.name = 'payments-api' and d.rolled_back = 1). " +
          "If run_readonly_sql fails, you MUST fix the SQL and retry before answering.",
        task: plan.sqlTask,
        tools: SQL_TOOL_SCHEMAS,
        executeFn: executeSqlTool,
      }),
    );
  }

  // 3. Synthesis + Critic Reflection Loop
  console.log("\n--- [3. SYNTHESIS & CRITIC AUDIT] ---");
  const finalReport = await synthesizeAndCritique(goal, specialistResults);

  console.log(
    "\n================================================================",
  );
  console.log("FINAL VERIFIED EXECUTIVE REPORT");
  console.log(
    "================================================================",
  );
  console.log(finalReport);
}

main().catch(console.error);
