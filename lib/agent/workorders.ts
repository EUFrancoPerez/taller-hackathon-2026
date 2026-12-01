/**
 * Work orders = Jira tickets. Turns untracked GitHub PRs/issues (and Chiron's own security fixes) into Jira tickets,
 * links them both ways and places them in the matching board column, so Chiron and Jira always show the same work.
 */
import { db, getSetting, logActivity, now } from "../db/client";
import { gh } from "../github";
import { extractJiraKeys } from "./linker";
import { jiraConfigFromEnv, jiraGet, jiraSend, moveJiraIssue, type Column, type JiraConfig } from "./jira";

function cfgOrThrow(): JiraConfig {
  const cfg = jiraConfigFromEnv(getSetting("jira_url"));
  if (!cfg) throw new Error("Jira is not configured. Set JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN.");
  return cfg;
}

export function jiraEnabled(): boolean {
  return Boolean(jiraConfigFromEnv(getSetting("jira_url")));
}

/** Jira project for a repo: the (real) Jira project attached to the repo's Chiron project. */
export function jiraProjectForRepo(repoId: number): string | null {
  const row = db
    .prepare(
      `SELECT jp.key FROM jira_projects jp JOIN repos r ON r.project_id = jp.project_id
       WHERE r.id = ? AND jp.source = 'jira' ORDER BY jp.key LIMIT 1`,
    )
    .get(repoId) as { key: string } | undefined;
  return row?.key ?? null;
}

const typeCache = new Map<string, { id: string; name: string }[]>();

/** Standard (non-epic, non-subtask) issue type, matched in English or Spanish. */
async function issueTypeId(cfg: JiraConfig, projectKey: string, want: "Task" | "Bug"): Promise<string> {
  let types = typeCache.get(projectKey);
  if (!types) {
    const meta = await jiraGet<any>(cfg, `/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
    types = (meta.issueTypes ?? meta.values ?? []).filter((t: any) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
    typeCache.set(projectKey, types!);
  }
  const alias = want === "Bug" ? /^(bug|error)$/i : /^(task|tarea)$/i;
  const pick = types!.find((t) => alias.test(t.name)) ?? types!.find((t) => /^(task|tarea)$/i.test(t.name)) ?? types![0];
  if (!pick) throw new Error(`${projectKey}: no usable issue type`);
  return pick.id;
}

const adf = (text: string) => ({
  type: "doc",
  version: 1,
  content: text
    .split(/\n{2,}/)
    .filter(Boolean)
    .slice(0, 30)
    .map((para) => ({ type: "paragraph", content: [{ type: "text", text: para.slice(0, 3000) }] })),
});

/** Create a Jira ticket, add a remote link to the GitHub item and move it to the requested column. */
export async function createJiraWorkOrder(opts: {
  projectKey: string;
  summary: string;
  description: string;
  type: "Task" | "Bug";
  column: Column;
  link?: { url: string; title: string };
  labels?: string[];
  /** idempotency key stored as a Jira label: a retry finds the ticket instead of creating a duplicate */
  ref?: string;
}): Promise<string> {
  const cfg = cfgOrThrow();
  if (opts.ref) {
    const found = await jiraGet<any>(cfg, `/rest/api/3/search/jql?jql=${encodeURIComponent(`labels = "${opts.ref}"`)}&maxResults=1&fields=summary`);
    const key: string | undefined = found.issues?.[0]?.key;
    if (key) {
      if (opts.link) await addRemoteLink(key, opts.link.url, opts.link.title).catch(() => undefined);
      await moveJiraIssue(key, opts.column).catch(() => undefined);
      return key;
    }
  }
  const created = await jiraSend(cfg, "POST", "/rest/api/3/issue", {
    fields: {
      project: { key: opts.projectKey },
      summary: opts.summary.slice(0, 250),
      issuetype: { id: await issueTypeId(cfg, opts.projectKey, opts.type) },
      description: adf(opts.description || opts.summary),
      labels: [...(opts.labels ?? ["chiron"]), ...(opts.ref ? [opts.ref] : [])],
    },
  });
  const key: string = created.key;
  if (opts.link) await addRemoteLink(key, opts.link.url, opts.link.title);
  await moveJiraIssue(key, opts.column);
  return key;
}

export async function addRemoteLink(key: string, url: string, title: string) {
  // globalId = URL makes this an upsert: re-adding the same link updates it instead of duplicating
  await jiraSend(cfgOrThrow(), "POST", `/rest/api/3/issue/${key}/remotelink`, { globalId: url, object: { url, title } });
}

/** Jira label used as an idempotency key for a GitHub item, e.g. chiron-ref-shop-web-issue-2. */
export const refLabel = (fullName: string, kind: "pr" | "issue", number: number) =>
  `chiron-ref-${fullName.split("/")[1]}-${kind}-${number}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");

const withKey = (key: string, title: string) => (title.toUpperCase().includes(key) ? title : `${key}: ${title}`);

function prColumn(pr: { state: string; draft: number }): Column {
  if (pr.state === "MERGED" || pr.state === "CLOSED") return "Done";
  return pr.draft ? "In Progress" : "In Review";
}

/** Link a PR row to a work order (Chiron-made link survives re-crawls) and prefix its GitHub title with the key. */
export async function linkPrToWorkOrder(prId: number, key: string) {
  const pr = db.prepare("SELECT p.*, r.full_name FROM pull_requests p JOIN repos r ON r.id = p.repo_id WHERE p.id = ?").get(prId) as any;
  db.prepare("INSERT OR IGNORE INTO work_order_links (jira_key, pr_id, source) VALUES (?, ?, 'chiron')").run(key, prId);
  const title = withKey(key, pr.title);
  if (title !== pr.title) {
    const [owner, repo] = pr.full_name.split("/");
    await gh().pulls.update({ owner, repo, pull_number: pr.number, title });
    db.prepare("UPDATE pull_requests SET title = ? WHERE id = ?").run(title, prId);
  }
}

export async function linkIssueToWorkOrder(issueId: number, key: string) {
  const is = db.prepare("SELECT i.*, r.full_name FROM issues i JOIN repos r ON r.id = i.repo_id WHERE i.id = ?").get(issueId) as any;
  db.prepare("INSERT OR IGNORE INTO work_order_issue_links (jira_key, issue_id, source) VALUES (?, ?, 'chiron')").run(key, issueId);
  const title = withKey(key, is.title);
  if (title !== is.title) {
    const [owner, repo] = is.full_name.split("/");
    await gh().issues.update({ owner, repo, issue_number: is.number, title });
    db.prepare("UPDATE issues SET title = ? WHERE id = ?").run(title, issueId);
  }
}

/** Security findings fixed/tracked by this GitHub URL, and the work order already attached to them (if any). */
function securityContext(column: "pr_url" | "issue_url", url: string): { ids: number[]; key: string | null } {
  const rows = db.prepare(`SELECT id, dependency_id, work_order_key FROM repo_vulnerabilities WHERE ${column} = ?`).all(url) as {
    id: number;
    dependency_id: number;
    work_order_key: string | null;
  }[];
  const key = rows.find((r) => r.work_order_key)?.work_order_key ?? rows.map((r) => findingWorkOrder(r.dependency_id)).find(Boolean) ?? null;
  return { ids: rows.map((r) => r.id), key };
}

function attachFindings(ids: number[], key: string) {
  const set = db.prepare("UPDATE repo_vulnerabilities SET work_order_key = ? WHERE id = ? AND work_order_key IS NULL");
  for (const id of ids) set.run(key, id);
}

/** "Create work order" for an untracked PR: ticket in the repo's Jira project, column from the PR state. */
export async function createWorkOrderForPr(prId: number): Promise<{ key: string; column: Column }> {
  const pr = db
    .prepare("SELECT p.*, r.full_name, r.id AS rid FROM pull_requests p JOIN repos r ON r.id = p.repo_id WHERE p.id = ?")
    .get(prId) as any;
  if (!pr) throw new Error("PR not found");
  const existing = db.prepare("SELECT jira_key FROM work_order_links WHERE pr_id = ? LIMIT 1").get(prId) as { jira_key: string } | undefined;
  if (existing) {
    await linkPrToWorkOrder(prId, existing.jira_key); // finishes a half-done run (title prefix)
    return { key: existing.jira_key, column: prColumn(pr) };
  }
  const projectKey = jiraProjectForRepo(pr.rid);
  if (!projectKey) throw new Error(`No Jira project is attached to ${pr.full_name}'s Chiron project.`);
  const column = prColumn(pr);
  const sec = securityContext("pr_url", pr.url);
  if (sec.key) {
    // same security fix as an existing work order (e.g. its issue): reuse the ticket
    await addRemoteLink(sec.key, pr.url, `${pr.full_name}#${pr.number} (GitHub PR)`).catch(() => undefined);
    await moveJiraIssue(sec.key, column);
    await linkPrToWorkOrder(prId, sec.key);
    attachFindings(sec.ids, sec.key);
    return { key: sec.key, column };
  }
  const key = await createJiraWorkOrder({
    projectKey,
    summary: pr.title,
    description: `Work tracked from GitHub pull request ${pr.full_name}#${pr.number} (${pr.url}) by ${pr.author}.\n\n${(pr.body ?? "").slice(0, 2000)}`,
    type: sec.ids.length ? "Bug" : "Task",
    column,
    link: { url: pr.url, title: `${pr.full_name}#${pr.number} (GitHub PR)` },
    labels: sec.ids.length ? ["chiron", "security"] : ["chiron"],
    ref: refLabel(pr.full_name, "pr", pr.number),
  });
  await linkPrToWorkOrder(prId, key);
  attachFindings(sec.ids, key);
  logActivity("work-order", `Created ${key} for ${pr.full_name}#${pr.number}`, pr.url);
  return { key, column };
}

/** "Create work order" for an untracked GitHub issue: lands in To Do (active sprint). */
export async function createWorkOrderForIssue(issueId: number): Promise<{ key: string; column: Column }> {
  const is = db
    .prepare("SELECT i.*, r.full_name, r.id AS rid FROM issues i JOIN repos r ON r.id = i.repo_id WHERE i.id = ?")
    .get(issueId) as any;
  if (!is) throw new Error("Issue not found");
  const existing = db.prepare("SELECT jira_key FROM work_order_issue_links WHERE issue_id = ? LIMIT 1").get(issueId) as { jira_key: string } | undefined;
  if (existing) {
    await linkIssueToWorkOrder(issueId, existing.jira_key); // finishes a half-done run (title prefix)
    return { key: existing.jira_key, column: "To Do" };
  }
  const projectKey = jiraProjectForRepo(is.rid);
  if (!projectKey) throw new Error(`No Jira project is attached to ${is.full_name}'s Chiron project.`);
  const labels: string[] = JSON.parse(is.labels ?? "[]");
  const security = labels.some((l) => /security/i.test(l));
  const column: Column = is.state === "CLOSED" ? "Done" : "To Do";
  const sec = securityContext("issue_url", is.url);
  if (sec.key) {
    // the fix already has a work order (e.g. from its PR): attach the issue without moving the ticket backwards
    await addRemoteLink(sec.key, is.url, `${is.full_name}#${is.number} (GitHub issue)`).catch(() => undefined);
    await linkIssueToWorkOrder(issueId, sec.key);
    attachFindings(sec.ids, sec.key);
    const row = db.prepare("SELECT column_name FROM jira_issues WHERE key = ?").get(sec.key) as { column_name: Column } | undefined;
    return { key: sec.key, column: row?.column_name ?? column };
  }
  const key = await createJiraWorkOrder({
    projectKey,
    summary: is.title,
    description: `Work tracked from GitHub issue ${is.full_name}#${is.number} (${is.url}).`,
    type: security || labels.some((l) => /bug/i.test(l)) ? "Bug" : "Task",
    column,
    link: { url: is.url, title: `${is.full_name}#${is.number} (GitHub issue)` },
    labels: security ? ["chiron", "security"] : ["chiron"],
    ref: refLabel(is.full_name, "issue", is.number),
  });
  await linkIssueToWorkOrder(issueId, key);
  attachFindings(sec.ids, key);
  logActivity("work-order", `Created ${key} for ${is.full_name}#${is.number}`, is.url);
  return { key, column };
}

/** Untracked work for the Gaps tab. */
export function untrackedIssues(projectId?: number) {
  return db
    .prepare(
      `SELECT i.id, i.number, i.title, i.url, i.labels, i.created_at, r.name AS repo_name, r.full_name
       FROM issues i JOIN repos r ON r.id = i.repo_id
       WHERE i.state = 'OPEN' AND i.id NOT IN (SELECT issue_id FROM work_order_issue_links) ${projectId ? "AND r.project_id = ?" : ""}
       ORDER BY i.created_at DESC`,
    )
    .all(...(projectId ? [projectId] : [])) as {
    id: number;
    number: number;
    title: string;
    url: string;
    labels: string;
    created_at: string;
    repo_name: string;
    full_name: string;
  }[];
}

// ---------- security fixes opened by Chiron ----------

/** Existing work order for a finding or any sibling finding on the same dependency. */
export function findingWorkOrder(dependencyId: number): string | null {
  const row = db
    .prepare("SELECT work_order_key FROM repo_vulnerabilities WHERE dependency_id = ? AND work_order_key IS NOT NULL LIMIT 1")
    .get(dependencyId) as { work_order_key: string } | undefined;
  return row?.work_order_key ?? null;
}

/** Get or create the Jira work order for a security fix, before the GitHub issue/PR is created. */
export async function ensureSecurityWorkOrder(f: { repo_id: number; dependency_id: number; full_name: string; package: string; vuln_id: string; cve: string | null; severity: string; summary: string }, title: string, body: string, column: Column) {
  const existing = findingWorkOrder(f.dependency_id);
  if (existing) {
    await moveJiraIssue(existing, column).catch(() => undefined);
    return existing;
  }
  const projectKey = jiraProjectForRepo(f.repo_id);
  if (!projectKey) throw new Error(`No Jira project is attached to ${f.full_name}'s Chiron project.`);
  return createJiraWorkOrder({
    projectKey,
    summary: title,
    description: `Security work order created by Chiron for ${f.full_name}.\n\n${f.severity} · ${f.vuln_id}${f.cve ? ` / ${f.cve}` : ""} · ${f.package}\n\n${body.slice(0, 2500)}`,
    type: "Bug",
    column,
    labels: ["chiron", "security"],
  });
}

/** Record a just-created GitHub PR/issue locally (before the next crawl) and link it to its work order. */
export function recordGithubItem(kind: "pr" | "issue", repoId: number, data: { number: number; title: string; url: string; draft?: boolean; author?: string; branch?: string }, key: string) {
  if (kind === "pr") {
    const row = db
      .prepare(
        `INSERT INTO pull_requests (repo_id, number, title, url, branch, state, draft, author, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?)
         ON CONFLICT(repo_id, number) DO UPDATE SET title = excluded.title RETURNING id`,
      )
      .get(repoId, data.number, data.title, data.url, data.branch ?? null, data.draft ? 1 : 0, data.author ?? "chiron", now(), now()) as { id: number };
    db.prepare("INSERT OR IGNORE INTO work_order_links (jira_key, pr_id, source) VALUES (?, ?, 'chiron')").run(key, row.id);
  } else {
    const row = db
      .prepare(
        `INSERT INTO issues (repo_id, number, title, url, state, labels, author, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'OPEN', '["security","chiron"]', ?, ?, ?)
         ON CONFLICT(repo_id, number) DO UPDATE SET title = excluded.title RETURNING id`,
      )
      .get(repoId, data.number, data.title, data.url, data.author ?? "chiron", now(), now()) as { id: number };
    db.prepare("INSERT OR IGNORE INTO work_order_issue_links (jira_key, issue_id, source) VALUES (?, ?, 'chiron')").run(key, row.id);
  }
}

export { extractJiraKeys };
