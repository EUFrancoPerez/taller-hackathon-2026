import { db } from "../db/client";
import { seedJira } from "./jira-seed";

export const COLUMNS = ["Backlog", "To Do", "In Progress", "In Review", "Done"] as const;
export type Column = (typeof COLUMNS)[number];

/** Map an arbitrary Jira workflow status onto Chiron's five execution columns. */
export function toColumn(status: string, statusCategory: string): Column {
  const s = status.toLowerCase();
  const cat = statusCategory.toLowerCase();
  if (cat === "done" || /done|closed|resolved|released/.test(s)) return "Done";
  if (/review|qa|testing|verify/.test(s)) return "In Review";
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

async function jiraGet<T>(cfg: JiraConfig, path: string): Promise<T> {
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    headers: {
      authorization: `Basic ${Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64")}`,
      accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`Jira ${path} → ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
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
  for (const p of projects) {
    up.run({ key: p.key, name: p.name, url: `${cfg.baseUrl}/browse/${p.key}`, lead: p.lead?.displayName ?? null, source: "jira" });
  }
  log(`Found ${projects.length} Jira projects`);

  const upI = upsertJiraIssue();
  let total = 0;
  const fields = "summary,status,issuetype,priority,assignee,reporter,labels,created,updated,parent,customfield_10020";
  let nextPageToken: string | undefined;
  const jql = encodeURIComponent("updated >= -120d ORDER BY updated DESC");
  do {
    const page = await jiraGet<any>(
      cfg,
      `/rest/api/3/search/jql?jql=${jql}&maxResults=100&fields=${fields}${nextPageToken ? `&nextPageToken=${encodeURIComponent(nextPageToken)}` : ""}`,
    );
    const tx = db.transaction((issues: any[]) => {
      for (const i of issues) {
        const f = i.fields;
        const status = f.status?.name ?? "To Do";
        const cat = f.status?.statusCategory?.key ?? "new";
        const sprints = Array.isArray(f.customfield_10020) ? f.customfield_10020 : [];
        upI.run({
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
          sprint: sprints.length ? sprints[sprints.length - 1].name : null,
          epic: f.parent?.fields?.summary ?? null,
          labels: JSON.stringify(f.labels ?? []),
          url: `${cfg.baseUrl}/browse/${i.key}`,
          created_at: f.created,
          updated_at: f.updated,
          source: "jira",
        });
      }
    });
    tx(page.issues ?? []);
    total += (page.issues ?? []).length;
    log(`Jira issues crawled: ${total}`);
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && total < 2000);

  // Scrum boards: "To Do" tickets outside any sprint live in the backlog
  db.prepare(
    `UPDATE jira_issues SET column_name = 'Backlog'
     WHERE source = 'jira' AND column_name = 'To Do' AND sprint IS NULL
       AND project_key IN (SELECT DISTINCT project_key FROM jira_issues WHERE sprint IS NOT NULL)`,
  ).run();

  return { projects: projects.length, issues: total, source: "jira" };
}
