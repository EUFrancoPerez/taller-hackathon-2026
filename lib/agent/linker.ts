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
    db.prepare("DELETE FROM work_order_links").run();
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
  // Many Jira workflows have no review status: an in-progress ticket whose PR is open and ready for review is "In Review"
  db.prepare(
    `UPDATE jira_issues SET column_name = 'In Review'
     WHERE column_name = 'In Progress' AND key IN (
       SELECT w.jira_key FROM work_order_links w JOIN pull_requests p ON p.id = w.pr_id WHERE p.state = 'OPEN' AND p.draft = 0)`,
  ).run();
  return n;
}
