import { db, getSetting, logActivity, now, setSetting } from "../db/client";
import { linkWorkOrders } from "./linker";
import { seedJira } from "./jira-seed";

export const COLUMNS = ["Backlog", "To Do", "In Progress", "In Review", "Done"] as const;
/** Status names that mean "code review" (English + Spanish Jira UIs). */
export const REVIEW_STATUS = /review|revisi[oó]n|\bqa\b|testing|verif/i;
export type Column = (typeof COLUMNS)[number];

/** Map an arbitrary Jira workflow status onto Chiron's five execution columns. */
export function toColumn(status: string, statusCategory: string): Column {
  const s = status.toLowerCase();
  const cat = statusCategory.toLowerCase();
  if (cat === "done" || /done|closed|resolved|released/.test(s)) return "Done";
  if (REVIEW_STATUS.test(s)) return "In Review";
  if (/backlog|icebox/.test(s)) return "Backlog";
  if (cat === "indeterminate" || /progress|doing|\bin dev\b|implement/.test(s)) return "In Progress";
  return "To Do";
}

export interface JiraConfig {
  baseUrl: string;
  email: string;
  token: string;
}

export function jiraConfigFromEnv(baseUrl?: string | null): JiraConfig | null {
  const url = (baseUrl || process.env.JIRA_BASE_URL || "").replace(/\/+$/, "");
  const email = process.env.JIRA_EMAIL;
  const token = process.env.JIRA_API_TOKEN;
  if (!url || !email || !token) return null;
  return { baseUrl: url, email, token };
}

export async function jiraGet<T>(cfg: JiraConfig, path: string): Promise<T> {
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    headers: {
      authorization: `Basic ${Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64")}`,
      accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`Jira ${path} → ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

export async function jiraSend(cfg: JiraConfig, method: "POST" | "PUT", path: string, body: unknown): Promise<any> {
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64")}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = text.slice(0, 300);
    try {
      const j = JSON.parse(text);
      msg = [...(j.errorMessages ?? []), ...Object.values(j.errors ?? {})].join("; ") || msg;
    } catch {
      /* keep raw text */
    }
    throw new Error(`Jira ${res.status}: ${msg}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : undefined;
}

const upsertProject = () =>
  db.prepare(`INSERT INTO jira_projects (key, name, url, lead, source) VALUES (@key, @name, @url, @lead, @source)
    ON CONFLICT(key) DO UPDATE SET name = excluded.name, url = excluded.url, lead = excluded.lead, source = excluded.source`);

export const upsertJiraIssue = () =>
  db.prepare(`INSERT INTO jira_issues (key, project_key, summary, status, status_category, column_name, type, priority, assignee, reporter, sprint, epic, labels, url, created_at, updated_at, source)
    VALUES (@key, @project_key, @summary, @status, @status_category, @column_name, @type, @priority, @assignee, @reporter, @sprint, @epic, @labels, @url, @created_at, @updated_at, @source)
    ON CONFLICT(key) DO UPDATE SET summary = excluded.summary, status = excluded.status, status_category = excluded.status_category,
      column_name = excluded.column_name, type = excluded.type, priority = excluded.priority, assignee = excluded.assignee,
      sprint = excluded.sprint, epic = excluded.epic, labels = excluded.labels, updated_at = excluded.updated_at, source = excluded.source`);

/** Crawl Jira Cloud if configured, otherwise seed demo data. Returns {projects, issues, source}. */
export async function crawlJira(
  baseUrl: string | null | undefined,
  log: (m: string) => void,
  repoNames: string[],
): Promise<{ projects: number; issues: number; source: "jira" | "seed" }> {
  const cfg = jiraConfigFromEnv(baseUrl);
  if (!cfg) {
    log("No Jira credentials (JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN) — seeding demo Jira data");
    return { ...seedJira(repoNames), source: "seed" };
  }

  log(`Connecting to ${cfg.baseUrl}`);
  const projects: any[] = [];
  let startAt = 0;
  for (;;) {
    const page = await jiraGet<any>(cfg, `/rest/api/3/project/search?startAt=${startAt}&maxResults=50&expand=lead`);
    projects.push(...page.values);
    if (page.isLast || page.values.length === 0) break;
    startAt += page.values.length;
  }
  // real Jira replaces any demo data from earlier runs
  db.prepare("DELETE FROM jira_issues WHERE source = 'seed'").run();
  db.prepare("DELETE FROM jira_projects WHERE source = 'seed'").run();
  const up = upsertProject();
  const setReview = db.prepare("UPDATE jira_projects SET review_status = ? WHERE key = ?");
  for (const p of projects) {
    up.run({ key: p.key, name: p.name, url: `${cfg.baseUrl}/browse/${p.key}`, lead: p.lead?.displayName ?? null, source: "jira" });
    setReview.run(await projectReviewStatus(cfg, p.key), p.key);
  }
  log(`Found ${projects.length} Jira projects`);

  const total = await fetchIssues(cfg, "updated >= -120d ORDER BY updated DESC", log);
  markBacklog();
  setSetting("jira_synced_at", now());

  return { projects: projects.length, issues: total, source: "jira" };
}

const ISSUE_FIELDS = "summary,status,issuetype,priority,assignee,reporter,labels,created,updated,parent,customfield_10020";

/** Fetch issues matching a JQL query (paged) and upsert them. Returns the number of issues stored. */
async function fetchIssues(cfg: JiraConfig, jql: string, log: (m: string) => void, max = 2000): Promise<number> {
  const upI = upsertJiraIssue();
  let total = 0;
  let nextPageToken: string | undefined;
  const q = encodeURIComponent(jql);
  do {
    const page = await jiraGet<any>(
      cfg,
      `/rest/api/3/search/jql?jql=${q}&maxResults=100&fields=${ISSUE_FIELDS}${nextPageToken ? `&nextPageToken=${encodeURIComponent(nextPageToken)}` : ""}`,
    );
    db.transaction((issues: any[]) => {
      for (const i of issues) {
        upI.run(issueRow(cfg, i));
      }
    })(page.issues ?? []);
    total += (page.issues ?? []).length;
    if (total) log(`Jira issues synced: ${total}`);
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && total < max);
  return total;
}

/** Scrum boards: "To Do" tickets outside any sprint live in the backlog. */
function markBacklog() {
  db.prepare(
    `UPDATE jira_issues SET column_name = 'Backlog'
     WHERE source = 'jira' AND column_name = 'To Do' AND sprint IS NULL
       AND project_key IN (SELECT DISTINCT project_key FROM jira_issues WHERE source = 'jira' AND sprint IS NOT NULL)`,
  ).run();
}

export interface JiraSyncResult {
  synced: number;
  at: string;
  skipped?: "not-configured" | "fresh";
}

/**
 * Incremental Jira sync: re-fetch only tickets updated since the last sync, then re-derive columns and PR links.
 * Uses a relative JQL window (`updated >= -Nm`) so it is independent of the Jira user's timezone.
 */
export async function syncJiraIncremental(log: (m: string) => void = () => {}): Promise<JiraSyncResult> {
  const cfg = jiraConfigFromEnv(getSetting("jira_url"));
  if (!cfg) return { synced: 0, at: now(), skipped: "not-configured" };
  const last = getSetting("jira_synced_at");
  const minutes = last ? Math.ceil((Date.now() - new Date(last).getTime()) / 60000) + 2 : 120 * 24 * 60;
  const startedAt = now();
  const synced = await fetchIssues(cfg, `updated >= -${minutes}m ORDER BY updated DESC`, log);
  markBacklog();
  if (synced) linkWorkOrders(); // re-derives "In Review" from linked PRs
  setSetting("jira_synced_at", startedAt);
  return { synced, at: startedAt };
}

declare global {
  var __chironJiraSync: Promise<JiraSyncResult> | null | undefined;
}

export const JIRA_SYNC_TTL_MS = 60 * 1000;

/** Page-load hook: sync if the last sync is older than the TTL, waiting at most `waitMs` so pages stay fast. */
export async function ensureFreshJira(waitMs = 5000): Promise<void> {
  if (!jiraConfigFromEnv(getSetting("jira_url"))) return;
  const last = getSetting("jira_synced_at");
  if (last && Date.now() - new Date(last).getTime() < JIRA_SYNC_TTL_MS) return;
  if (!globalThis.__chironJiraSync) {
    globalThis.__chironJiraSync = syncJiraIncremental().finally(() => {
      globalThis.__chironJiraSync = null;
    });
    globalThis.__chironJiraSync.catch((e) => console.error("[jira] sync failed:", e.message));
  }
  await Promise.race([globalThis.__chironJiraSync.catch(() => undefined), new Promise((r) => setTimeout(r, waitMs))]);
}

/** Map a Jira REST issue onto a jira_issues row (column derived from status category + sprint). */
function issueRow(cfg: JiraConfig, i: any) {
  const f = i.fields;
  const status = f.status?.name ?? "To Do";
  const cat = f.status?.statusCategory?.key ?? "new";
  // only an active or upcoming sprint counts; a ticket left in a closed sprint is back in the backlog
  const sprints: any[] = Array.isArray(f.customfield_10020) ? f.customfield_10020 : [];
  const sprint = [...sprints].reverse().find((sp) => sp?.state === "active" || sp?.state === "future") ?? null;
  return {
    key: i.key,
    project_key: i.key.split("-")[0],
    summary: f.summary,
    status,
    status_category: cat,
    column_name: toColumn(status, cat),
    type: f.issuetype?.name ?? null,
    priority: f.priority?.name ?? null,
    assignee: f.assignee?.displayName ?? null,
    reporter: f.reporter?.displayName ?? null,
    sprint: sprint?.name ?? null,
    epic: f.parent?.fields?.summary ?? null,
    labels: JSON.stringify(f.labels ?? []),
    url: `${cfg.baseUrl}/browse/${i.key}`,
    created_at: f.created,
    updated_at: f.updated,
    source: "jira",
  };
}

/** Re-read one issue straight from Jira (not the search index, so no indexing lag) and store it. */
export async function refreshIssue(cfg: JiraConfig, key: string) {
  const issue = await jiraGet<any>(cfg, `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${ISSUE_FIELDS}`);
  upsertJiraIssue().run(issueRow(cfg, issue));
  markBacklog();
  linkWorkOrders();
  return db.prepare("SELECT key, status, column_name, sprint FROM jira_issues WHERE key = ?").get(key) as {
    key: string;
    status: string;
    column_name: string;
    sprint: string | null;
  };
}

const TARGET_CATEGORY: Record<Column, "new" | "indeterminate" | "done"> = {
  Backlog: "new",
  "To Do": "new",
  "In Progress": "indeterminate",
  "In Review": "indeterminate",
  Done: "done",
};

export interface MoveResult {
  key: string;
  status: string;
  column: string;
  sprint: string | null;
  changed: boolean;
  note?: string;
}

/**
 * Move a ticket to a Chiron column by driving the Jira workflow: status transitions are chosen by status category
 * (language-independent); Backlog / To Do also move the ticket out of / into the board's active sprint.
 */
export async function moveJiraIssue(key: string, column: Column): Promise<MoveResult> {
  const cfg = jiraConfigFromEnv(getSetting("jira_url"));
  if (!cfg) throw new Error("Jira is not configured (demo data is read-only).");
  if (!COLUMNS.includes(column)) throw new Error(`Unknown column ${column}`);
  const projectKey = key.split("-")[0];
  const notes: string[] = [];
  let changed = false;

  const issue = await jiraGet<any>(cfg, `/rest/api/3/issue/${encodeURIComponent(key)}?fields=status,customfield_10020`);
  const currentCat: string = issue.fields.status?.statusCategory?.key ?? "new";
  const sprints: any[] = Array.isArray(issue.fields.customfield_10020) ? issue.fields.customfield_10020 : [];
  const inOpenSprint = sprints.some((sp) => sp?.state === "active" || sp?.state === "future");
  const want = TARGET_CATEGORY[column];

  // 1) status transition
  const reviewLike = REVIEW_STATUS;
  const { transitions } = await jiraGet<{ transitions: any[] }>(cfg, `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);
  const currentIsReview = reviewLike.test(issue.fields.status?.name ?? "");
  const needsTransition = currentCat !== want || (column === "In Review" && !currentIsReview) || (column === "In Progress" && currentIsReview);
  if (needsTransition) {
    const candidates = transitions.filter((t) => t.to?.statusCategory?.key === want);
    let pick = candidates[0];
    if (column === "In Review") pick = candidates.find((t) => reviewLike.test(t.to?.name ?? "")) ?? candidates[0];
    if (column === "In Progress") pick = candidates.find((t) => !reviewLike.test(t.to?.name ?? "")) ?? candidates[0];
    if (!pick && currentCat !== want) {
      throw new Error(`Your Jira workflow doesn't allow moving ${key} from "${issue.fields.status?.name}" to ${column}.`);
    }
    if (pick && !(currentCat === want && pick.to?.name === issue.fields.status?.name)) {
      await jiraSend(cfg, "POST", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id: pick.id } });
      changed = true;
    }
    if (column === "In Review" && !(pick && reviewLike.test(pick.to?.name ?? ""))) {
      notes.push("This Jira workflow has no review status, so the ticket is In Progress in Jira. Chiron shows it as In Review while its PR is open.");
    }
  }

  // 2) sprint membership (Scrum boards only)
  if (column === "Backlog" && inOpenSprint) {
    await jiraSend(cfg, "POST", "/rest/agile/1.0/backlog/issue", { issues: [key] });
    changed = true;
  } else if (column !== "Backlog" && !inOpenSprint) {
    const boards = await jiraGet<any>(cfg, `/rest/agile/1.0/board?projectKeyOrId=${projectKey}&type=scrum`);
    const boardId = boards.values?.[0]?.id;
    if (boardId) {
      const active = await jiraGet<any>(cfg, `/rest/agile/1.0/board/${boardId}/sprint?state=active`);
      const sprintId = active.values?.[0]?.id;
      if (sprintId) {
        await jiraSend(cfg, "POST", `/rest/agile/1.0/sprint/${sprintId}/issue`, { issues: [key] });
        changed = true;
      }
      else if (column === "To Do") notes.push("No active sprint on this board, so the ticket stays in the backlog.");
    }
  }

  const row = await refreshIssue(cfg, key);
  if (row.column_name !== column && !notes.length) {
    notes.push(
      row.column_name === "In Review"
        ? `${changed ? "Updated in Jira" : `Already "${row.status}" in Jira`}. Chiron keeps it in In Review because its linked PR is open and ready for review.`
        : row.column_name === "Backlog"
          ? `${changed ? "Updated in Jira" : "No change in Jira"}. It's not in an active sprint, so it shows in Backlog.`
          : `${changed ? "Updated in Jira" : "No change in Jira"} (${row.status}).`,
    );
  }
  if (changed) logActivity("jira", `Moved ${key} to ${column} in Jira (${row.status})`, `${cfg.baseUrl}/browse/${key}`);
  return { key, status: row.status, column: row.column_name, sprint: row.sprint, changed, note: notes.join(" ") || undefined };
}

/** Name of the project's code-review status (e.g. "En revisión"), or null when its workflow has none. */
async function projectReviewStatus(cfg: JiraConfig, projectKey: string): Promise<string | null> {
  try {
    const types = await jiraGet<any[]>(cfg, `/rest/api/3/project/${encodeURIComponent(projectKey)}/statuses`);
    for (const t of types) for (const st of t.statuses ?? []) if (REVIEW_STATUS.test(st.name) || REVIEW_STATUS.test(st.untranslatedName ?? "")) return st.name;
  } catch {
    /* permissions: treat as no review status */
  }
  return null;
}
