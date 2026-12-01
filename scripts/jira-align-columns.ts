/**
 * Align Jira boards with Chiron's Work Orders columns (Backlog · To Do · In Progress · In Review · Done):
 * ensures an "In Review" status exists, adds it to each project's workflow with a global "In Review" transition
 * (any status → In Review, like Jira's other simplified-workflow transitions), and adds an "In Review" board column
 * between "In Progress" and "Done".
 * Backlog needs no column: on Scrum boards it is the backlog list (tickets outside the active sprint).
 *
 *   npm run jira:align -- --project BILL        (one project)
 *   npm run jira:align                          (all company-managed Scrum boards)
 *   add --dry-run to only print the plan
 *
 * Uses the public Statuses API plus the board-configuration endpoint Jira's own board settings page uses
 * (works for boards on Jira's simplified workflow, where board columns drive the workflow).
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const BASE = (process.env.JIRA_BASE_URL ?? "").replace(/\/+$/, "");
const AUTH = "Basic " + Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
const STATUS_NAME = "In Review";
const DRY = process.argv.includes("--dry-run");

async function jira<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: { authorization: AUTH, accept: "application/json", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 400)}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

async function ensureStatus(): Promise<string> {
  const found = await jira("GET", `/rest/api/3/statuses/search?searchString=${encodeURIComponent(STATUS_NAME)}&maxResults=50`);
  const match = (found.values ?? []).find((s: any) => s.name.toLowerCase() === STATUS_NAME.toLowerCase() && s.scope?.type === "GLOBAL");
  if (match) {
    console.log(`• status "${STATUS_NAME}" exists (id ${match.id})`);
    return match.id;
  }
  if (DRY) return "<new>";
  const created = await jira("POST", "/rest/api/3/statuses", {
    scope: { type: "GLOBAL" },
    statuses: [{ name: STATUS_NAME, statusCategory: "IN_PROGRESS", description: "Pull request open, waiting for code review" }],
  });
  console.log(`+ created status "${STATUS_NAME}" (id ${created[0].id})`);
  return created[0].id;
}

/** Add the status + a global transition to the project's workflow (public Workflows API, validated first). */
async function ensureInWorkflow(projectKey: string, statusId: string) {
  const project = await jira("GET", `/rest/api/3/project/${projectKey}`);
  const search = await jira("GET", `/rest/api/3/workflows/search?projectId=${project.id}&maxResults=5`);
  const ids = (search.values ?? []).map((w: any) => w.id);
  if (!ids.length) throw new Error(`${projectKey}: no workflow found`);
  const full = await jira("POST", "/rest/api/3/workflows", { workflowIds: ids });
  for (const wf of full.workflows) {
    if (wf.statuses.some((st: any) => st.statusReference === statusId)) {
      console.log(`  ✓ workflow "${wf.name}" already has ${STATUS_NAME}`);
      continue;
    }
    const resolutionClear = wf.transitions.find((t: any) => t.type === "GLOBAL" && t.toStatusReference === "3")?.actions ?? [
      { ruleKey: "system:update-field", parameters: { field: "resolution", value: "", mode: "" } },
    ];
    const nextId = String(Math.max(...wf.transitions.map((t: any) => Number(t.id) || 0)) + 10);
    const payload = {
      statuses: [
        ...full.statuses.map((st: any) => ({ id: st.id, statusReference: st.statusReference, name: st.name, statusCategory: st.statusCategory, description: st.description ?? "" })),
        { id: statusId, statusReference: statusId, name: STATUS_NAME, statusCategory: "IN_PROGRESS", description: "Pull request open, waiting for code review" },
      ],
      workflows: [
        {
          id: wf.id,
          version: wf.version,
          description: wf.description ?? "",
          statuses: [...wf.statuses, { statusReference: statusId, layout: {}, properties: {} }],
          transitions: [
            ...wf.transitions,
            {
              id: nextId,
              type: "GLOBAL",
              toStatusReference: statusId,
              links: [],
              name: STATUS_NAME,
              description: "Code is in review (pull request open)",
              actions: resolutionClear.map(({ ruleKey, parameters }: any) => ({ ruleKey, parameters })),
              validators: [],
              triggers: [],
              properties: {},
            },
          ],
        },
      ],
    };
    if (DRY) {
      console.log(`  → would add ${STATUS_NAME} to workflow "${wf.name}"`);
      continue;
    }
    const check = await jira("POST", "/rest/api/3/workflows/update/validation", { payload });
    const errors = (check.errors ?? []).filter((e: any) => e.level === "ERROR");
    if (errors.length) throw new Error(`${projectKey}: workflow validation failed: ${JSON.stringify(errors).slice(0, 400)}`);
    await jira("POST", "/rest/api/3/workflows/update", payload);
    console.log(`  ✓ added ${STATUS_NAME} + global transition to workflow "${wf.name}"`);
  }
}

async function alignBoard(projectKey: string, boardId: number, statusId: string) {
  const model = await jira("GET", `/rest/greenhopper/1.0/rapidviewconfig/editmodel.json?rapidViewId=${boardId}`);
  const cfg = model.rapidListConfig;
  const cols: any[] = cfg.mappedColumns;
  const names = cols.map((c) => c.name);
  console.log(`\n${projectKey} board #${boardId}: ${names.join(" | ")}  (simplified workflow: ${cfg.workflow?.usingSimplifiedWorkflow})`);
  if (!cfg.workflow?.usingSimplifiedWorkflow) {
    console.log("  skip: not on Jira's simplified workflow (edit this workflow in Jira's workflow editor instead)");
    return;
  }
  await ensureInWorkflow(projectKey, statusId);
  if (cols.some((c) => c.name.toLowerCase() === STATUS_NAME.toLowerCase())) {
    console.log("  ✓ already has an In Review column");
    return;
  }
  const doneIdx = cols.findIndex((c) => c.mappedStatuses.some((s: any) => s.statusCategory?.key === "done"));
  const insertAt = doneIdx === -1 ? cols.length : doneIdx;
  const next = [
    ...cols.slice(0, insertAt).map(toPayload),
    { name: STATUS_NAME, min: "", max: "", mappedStatuses: [{ id: statusId }] },
    ...cols.slice(insertAt).map(toPayload),
  ];
  console.log(`  → ${next.map((c) => c.name).join(" | ")}`);
  if (DRY) return;
  await jira("PUT", "/rest/greenhopper/1.0/rapidviewconfig/columns", {
    rapidViewId: boardId,
    currentStatisticsField: { id: cfg.currentStatisticsField?.id ?? "none_" },
    mappedColumns: next,
  });
  const after = (await jira("GET", `/rest/greenhopper/1.0/rapidviewconfig/editmodel.json?rapidViewId=${boardId}`)).rapidListConfig;
  const col = after.mappedColumns.find((c: any) => c.name === STATUS_NAME);
  const st = col?.mappedStatuses?.[0];
  console.log(`  ✓ column added · status in workflow: ${st?.isPresentInWorkflow ?? "?"}`);
}

function toPayload(c: any) {
  return { id: c.id, name: c.name, min: c.min ?? "", max: c.max ?? "", mappedStatuses: c.mappedStatuses.map((s: any) => ({ id: s.id })) };
}

async function main() {
  if (!BASE || !process.env.JIRA_API_TOKEN) throw new Error("Set JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN in .env.local");
  const i = process.argv.indexOf("--project");
  const only = i >= 0 ? process.argv[i + 1]?.toUpperCase() : null;
  const statusId = await ensureStatus();
  const projects = (await jira("GET", "/rest/api/3/project/search?maxResults=100")).values.filter((p: any) => p.style === "classic" && (!only || p.key === only));
  for (const p of projects) {
    const boards = (await jira("GET", `/rest/agile/1.0/board?projectKeyOrId=${p.key}&type=scrum`)).values ?? [];
    for (const b of boards) await alignBoard(p.key, b.id, statusId);
  }
  if (!projects.length) console.log("No matching company-managed projects.");
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
