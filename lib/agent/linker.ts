import { db } from "../db/client";

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,6})\b/g;

export function extractJiraKeys(text: string | null | undefined, knownProjects: Set<string>): string[] {
  if (!text) return [];
  const keys = new Set<string>();
  for (const m of text.toUpperCase().matchAll(KEY_RE)) {
    if (knownProjects.has(m[1])) keys.add(`${m[1]}-${m[2]}`);
  }
  return [...keys];
}

/** Connect Jira work orders to PRs by scanning PR title, branch and body for issue keys. */
export function linkWorkOrders(): number {
  const known = new Set((db.prepare("SELECT key FROM jira_projects").all() as { key: string }[]).map((r) => r.key));
  const prs = db.prepare("SELECT id, title, branch, body FROM pull_requests").all() as {
    id: number;
    title: string;
    branch: string;
    body: string;
  }[];
  const ins = db.prepare("INSERT OR IGNORE INTO work_order_links (jira_key, pr_id, source) VALUES (?, ?, ?)");
  let n = 0;
  const tx = db.transaction(() => {
    // links Chiron created on purpose (work orders made from a PR) survive re-linking
    db.prepare("DELETE FROM work_order_links WHERE source IS NULL OR source != 'chiron'").run();
    for (const pr of prs) {
      const fromTitle = extractJiraKeys(pr.title, known);
      const fromBranch = extractJiraKeys(pr.branch?.replace(/[/_]/g, " "), known);
      const fromBody = extractJiraKeys(pr.body, known);
      for (const k of fromTitle) n += ins.run(k, pr.id, "title").changes;
      for (const k of fromBranch) n += ins.run(k, pr.id, "branch").changes;
      for (const k of fromBody) n += ins.run(k, pr.id, "body").changes;
    }
  });
  tx();

  // GitHub issues that mention a Jira key in their title are part of that work order
  const issues = db.prepare("SELECT id, title FROM issues").all() as { id: number; title: string }[];
  const insI = db.prepare("INSERT OR IGNORE INTO work_order_issue_links (jira_key, issue_id, source) VALUES (?, ?, 'title')");
  db.transaction(() => {
    db.prepare("DELETE FROM work_order_issue_links WHERE source IS NULL OR source != 'chiron'").run();
    for (const i of issues) for (const k of extractJiraKeys(i.title, known)) insI.run(k, i.id);
  })();

  // Workflows without a review status: an in-progress ticket whose PR is open and ready for review shows as "In Review".
  // Projects that do have a review status follow Jira exactly, so Chiron and the Jira board always show the same column.
  db.prepare(
    `UPDATE jira_issues SET column_name = 'In Review'
     WHERE column_name = 'In Progress'
       AND project_key NOT IN (SELECT key FROM jira_projects WHERE review_status IS NOT NULL)
       AND key IN (SELECT w.jira_key FROM work_order_links w JOIN pull_requests p ON p.id = w.pr_id WHERE p.state = 'OPEN' AND p.draft = 0)`,
  ).run();
  return n;
}
