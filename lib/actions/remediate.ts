import { db, now, logActivity } from "../db/client";
import { gh } from "../github";
import { generateJson } from "../llm/claude";
import { applyBump, bumpTargetFor, lineDiff } from "./bump";
import { addRemoteLink, ensureSecurityWorkOrder, jiraEnabled, recordGithubItem } from "../agent/workorders";
import { moveJiraIssue } from "../agent/jira";
import { coerce, compareVersions } from "../agent/version";

export interface Finding {
  id: number;
  repo_id: number;
  dependency_id: number;
  full_name: string;
  repo_name: string;
  org: string;
  default_branch: string;
  project_id: number | null;
  ecosystem: string;
  package: string;
  version: string;
  manifest_path: string;
  direct: number;
  vuln_id: string;
  ghsa: string | null;
  cve: string | null;
  summary: string;
  details: string;
  severity: string;
  vulnerable_range: string;
  fixed_version: string | null;
  url: string;
  status: string;
  issue_url: string | null;
  pr_url: string | null;
}

export function getFinding(id: number): Finding | null {
  return (
    (db
      .prepare(
        `SELECT rv.id, rv.repo_id, rv.dependency_id, r.full_name, r.name AS repo_name, r.org, r.default_branch, r.project_id,
                d.ecosystem, d.name AS package, d.version, d.manifest_path, d.direct,
                v.id AS vuln_id, v.ghsa, v.cve, v.summary, v.details, v.severity, COALESCE(rv.vulnerable_range, v.vulnerable_range) AS vulnerable_range,
                COALESCE(rv.fixed_version, v.fixed_version) AS fixed_version, v.url,
                rv.status, rv.issue_url, rv.pr_url
         FROM repo_vulnerabilities rv
         JOIN repos r ON r.id = rv.repo_id
         JOIN dependencies d ON d.id = rv.dependency_id
         JOIN vulnerabilities v ON v.id = rv.vuln_id
         WHERE rv.id = ?`,
      )
      .get(id) as Finding | undefined) ?? null
  );
}

export interface Sibling {
  id: number;
  vuln_id: string;
  cve: string | null;
  severity: string;
  fixed_version: string | null;
}

/** Every open finding on the same dependency (same repo, manifest, package and version). */
export function siblingFindings(f: Finding): Sibling[] {
  return db
    .prepare(
      `SELECT rv.id, v.id AS vuln_id, v.cve, v.severity, COALESCE(rv.fixed_version, v.fixed_version) AS fixed_version
       FROM repo_vulnerabilities rv JOIN vulnerabilities v ON v.id = rv.vuln_id
       WHERE rv.dependency_id = ? AND rv.status != 'dismissed'`,
    )
    .all(f.dependency_id) as Sibling[];
}

/**
 * Version a PR should bump to: the highest fixed version across all advisories on this dependency,
 * preferring the installed major so one PR clears as much as possible without a surprise major upgrade.
 */
export function prTarget(f: Finding): { version: string | null; resolves: Sibling[]; remaining: Sibling[] } {
  const sibs = siblingFindings(f);
  const fixes = sibs.map((s) => s.fixed_version).filter((v): v is string => Boolean(v) && compareVersions(v as string, f.version) > 0);
  if (!fixes.length) return { version: f.fixed_version, resolves: sibs.filter((s) => s.id === f.id), remaining: [] };
  const major = coerce(f.version)?.major;
  const sameMajor = fixes.filter((v) => coerce(v)?.major === major);
  const pool = (sameMajor.length ? sameMajor : fixes).sort(compareVersions);
  const version = pool[pool.length - 1];
  const resolves = sibs.filter((s) => s.fixed_version && compareVersions(s.fixed_version, version) <= 0);
  const remaining = sibs.filter((s) => !resolves.includes(s));
  return { version, resolves, remaining };
}

const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "body"],
  properties: { title: { type: "string" }, body: { type: "string" } },
};

const SYSTEM =
  "You are Chiron's security agent. You write GitHub issues and pull request descriptions that remediate vulnerable dependencies. Be precise, actionable and brief. Use GitHub-flavoured markdown with short sections. Never invent CVE numbers, versions or URLs; only use the facts given. Titles stay under 90 characters.";

function facts(f: Finding, extra = ""): string {
  return [
    `Repository: ${f.full_name}`,
    `Advisory: ${f.vuln_id}${f.cve ? ` (${f.cve})` : ""} — ${f.summary}`,
    `Severity: ${f.severity}`,
    `Advisory URL: ${f.url}`,
    `Package: ${f.package} (${f.ecosystem}) version ${f.version} found in ${f.manifest_path} (${f.direct ? "direct" : "transitive"} dependency)`,
    `Vulnerable range: ${f.vulnerable_range}`,
    `Fixed version: ${f.fixed_version ?? "no fix published yet"}`,
    `Advisory details (truncated):\n${(f.details || "").slice(0, 1500)}`,
    extra,
  ].join("\n");
}

function templateIssue(f: Finding) {
  return {
    title: `[Security] ${f.severity} ${f.vuln_id} in ${f.package} ${f.version}`,
    body: `## Vulnerable dependency detected by Chiron

| | |
|---|---|
| **Advisory** | [${f.vuln_id}](${f.url})${f.cve ? ` · ${f.cve}` : ""} |
| **Severity** | ${f.severity} |
| **Package** | \`${f.package}\` (${f.ecosystem}) |
| **Installed** | \`${f.version}\` in \`${f.manifest_path}\` (${f.direct ? "direct" : "transitive"}) |
| **Vulnerable range** | ${f.vulnerable_range} |
| **Fixed in** | ${f.fixed_version ? `\`${f.fixed_version}\`` : "no fix yet"} |

### Summary
${f.summary}

### Remediation
${f.fixed_version ? `Upgrade \`${f.package}\` to \`${f.fixed_version}\` or later and regenerate the lockfile.` : "No patched version exists yet. Evaluate mitigations or replace the dependency."}

_Opened by Chiron CVS agent._`,
  };
}

export interface IssuePreview {
  kind: "issue";
  title: string;
  body: string;
}

export interface PrPreview {
  kind: "pr";
  title: string;
  body: string;
  path: string;
  diff: string;
  branch: string;
  lockfileHint?: string;
  version: string;
  resolves: Sibling[];
  remaining: Sibling[];
}

export async function previewIssue(f: Finding): Promise<IssuePreview> {
  const ai = await generateJson<{ title: string; body: string }>(
    "issue-draft",
    SYSTEM,
    `Write a GitHub issue asking the team to remediate this vulnerability. Include: a one-paragraph impact summary, an affected-dependency table, concrete remediation steps (upgrade command for the ecosystem), and a references section. End with "_Opened by Chiron CVS agent._".\n\n${facts(f)}`,
    DRAFT_SCHEMA,
  );
  return { kind: "issue", ...(ai ?? templateIssue(f)) };
}

async function readFile(f: Finding, path: string): Promise<{ content: string; sha: string } | null> {
  const [owner, repo] = f.full_name.split("/");
  try {
    const { data } = await gh().repos.getContent({ owner, repo, path, ref: f.default_branch });
    if (Array.isArray(data) || data.type !== "file") return null;
    return { content: Buffer.from((data as any).content, "base64").toString("utf8"), sha: data.sha };
  } catch (e: any) {
    if (e.status === 404) return null;
    throw e;
  }
}

/** Builds the manifest change; returns null when this finding can't be fixed by a PR. */
export async function computePrChange(f: Finding) {
  const plan = prTarget(f);
  if (!plan.version) return null;
  const target = bumpTargetFor(f.ecosystem, f.manifest_path);
  if (!target) return null;
  const file = await readFile(f, target.path);
  if (!file) return null;
  const updated = applyBump(f.ecosystem, target.path, file.content, f.package, plan.version);
  if (!updated || updated === file.content) return null;
  const slug = (f.ghsa ?? f.vuln_id).toLowerCase().replace(/[^a-z0-9-]/g, "");
  const pkgSlug = f.package.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return {
    path: target.path,
    original: file,
    updated,
    diff: lineDiff(file.content, updated),
    branch: `chiron/fix-${pkgSlug}-${plan.resolves.length > 1 ? plan.version.replace(/[^\w.-]/g, "") : slug}`.slice(0, 80),
    lockfileHint: target.lockfileHint,
    version: plan.version,
    resolves: plan.resolves,
    remaining: plan.remaining,
  };
}

function prFacts(change: { version: string; resolves: Sibling[]; remaining: Sibling[]; path: string; diff: string }): string {
  const line = (r: Sibling) => `- ${r.vuln_id}${r.cve ? ` (${r.cve})` : ""} ${r.severity}, fixed in ${r.fixed_version ?? "n/a"}`;
  return [
    `Target version: ${change.version}`,
    `Advisories resolved by this upgrade (${change.resolves.length}):`,
    ...change.resolves.map(line),
    ...(change.remaining.length ? ["Not resolved by this upgrade (need a newer major):", ...change.remaining.map(line)] : []),
    `Diff applied to ${change.path}:`,
    change.diff,
  ].join("\n");
}

export async function previewPr(f: Finding): Promise<PrPreview | { kind: "unsupported"; reason: string }> {
  const change = await computePrChange(f);
  if (!change) {
    return {
      kind: "unsupported",
      reason: !f.fixed_version
        ? "No patched version has been published, so there is nothing to bump. Open an issue instead."
        : `Chiron can't safely edit ${f.manifest_path} for ${f.ecosystem} yet. Open an issue instead.`,
    };
  }
  const ai = await generateJson<{ title: string; body: string }>(
    "pr-draft",
    SYSTEM,
    `Write a pull request title and description for this dependency upgrade to ${change.version}. Sections: Summary, Vulnerabilities resolved (a table of every advisory listed below), Change, How to verify, Follow-up${change.lockfileHint ? ` (state clearly that reviewers must run \`${change.lockfileHint}\` to refresh the lockfile before merging)` : ""}${change.remaining.length ? " (also list the advisories this upgrade does NOT resolve because they need a newer major version)" : ""}. End with "_Opened by Chiron CVS agent._".\n\n${facts(f, prFacts(change))}`,
    DRAFT_SCHEMA,
  );
  const fallback = {
    title: `fix(deps): bump ${f.package} to ${change.version} (${change.resolves.length > 1 ? `${change.resolves.length} advisories` : f.vuln_id})`,
    body: `${templateIssue(f).body.replace("## Vulnerable dependency detected by Chiron", "## Security upgrade")}\n\n### Change\n\`\`\`diff\n${change.diff}\n\`\`\`${change.lockfileHint ? `\n\n> ⚠️ Run \`${change.lockfileHint}\` to refresh the lockfile before merging.` : ""}`,
  };
  return {
    kind: "pr",
    ...(ai ?? fallback),
    path: change.path,
    diff: change.diff,
    branch: change.branch,
    lockfileHint: change.lockfileHint,
    version: change.version,
    resolves: change.resolves,
    remaining: change.remaining,
  };
}

export interface OpenResult {
  url: string;
  workOrder?: string;
  workOrderError?: string;
}

/** Get/create the Jira work order for this fix; never blocks the GitHub action if Jira fails. */
async function securityWorkOrder(f: Finding, title: string, body: string, column: "To Do" | "In Progress"): Promise<{ key?: string; error?: string }> {
  if (!jiraEnabled()) return {};
  try {
    return { key: await ensureSecurityWorkOrder(f, title, body, column) };
  } catch (e: any) {
    return { error: e.message };
  }
}

function linkFindingWorkOrder(f: Finding, key: string, ids: number[]) {
  const set = db.prepare("UPDATE repo_vulnerabilities SET work_order_key = ? WHERE id = ?");
  for (const id of ids) set.run(key, id);
  void f;
}

export async function openIssue(f: Finding, title: string, body: string, opts: { workOrder?: boolean } = {}): Promise<OpenResult> {
  const [owner, repo] = f.full_name.split("/");
  const wo = opts.workOrder === false ? {} : await securityWorkOrder(f, title, body, "To Do");
  const finalTitle = wo.key && !title.toUpperCase().includes(wo.key) ? `${wo.key}: ${title}` : title;
  let data: any;
  try {
    ({ data } = await gh().issues.create({ owner, repo, title: finalTitle, body, labels: ["security", "chiron"] }));
  } catch (e: any) {
    if (e.status !== 422 && e.status !== 403) throw e;
    ({ data } = await gh().issues.create({ owner, repo, title: finalTitle, body }));
  }
  const url: string = data.html_url;
  db.prepare("UPDATE repo_vulnerabilities SET status = CASE WHEN status = 'pr_opened' THEN status ELSE 'issue_opened' END, issue_url = ?, updated_at = ? WHERE id = ?").run(url, now(), f.id);
  if (wo.key) {
    linkFindingWorkOrder(f, wo.key, [f.id]);
    recordGithubItem("issue", f.repo_id, { number: data.number, title: finalTitle, url }, wo.key);
    await addRemoteLink(wo.key, url, `${f.full_name}#${data.number} (GitHub issue)`).catch(() => undefined);
  }
  logActivity("issue", `Opened issue for ${f.vuln_id} (${f.package}) in ${f.repo_name}${wo.key ? ` · work order ${wo.key}` : ""}`, url, f.project_id);
  return { url, workOrder: wo.key, workOrderError: wo.error };
}

export async function openPr(f: Finding, title: string, body: string, opts: { workOrder?: boolean } = {}): Promise<OpenResult> {
  const change = await computePrChange(f);
  if (!change) throw new Error("This finding can no longer be fixed automatically (manifest changed?).");
  const [owner, repo] = f.full_name.split("/");
  const api = gh();
  // draft PRs sit in "In Progress" until marked ready for review
  const wo = opts.workOrder === false ? {} : await securityWorkOrder(f, title, body, "In Progress");
  const finalTitle = wo.key && !title.toUpperCase().includes(wo.key) ? `${wo.key}: ${title}` : title;
  const { data: ref } = await api.git.getRef({ owner, repo, ref: `heads/${f.default_branch}` });
  let branch = change.branch;
  try {
    await api.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: ref.object.sha });
  } catch (e: any) {
    if (e.status !== 422) throw e;
    branch = `${change.branch}-${Date.now().toString(36)}`;
    await api.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: ref.object.sha });
  }
  await api.repos.createOrUpdateFileContents({
    owner,
    repo,
    path: change.path,
    branch,
    sha: change.original.sha,
    message: `${wo.key ? `${wo.key} ` : ""}fix(deps): bump ${f.package} to ${change.version}\n\nResolves ${change.resolves.map((r) => r.cve ?? r.vuln_id).join(", ")}.`,
    content: Buffer.from(change.updated, "utf8").toString("base64"),
  });
  let data: any;
  let draft = true;
  try {
    ({ data } = await api.pulls.create({ owner, repo, title: finalTitle, body, head: branch, base: f.default_branch, draft: true }));
  } catch (e: any) {
    // draft PRs aren't available on private repos in free orgs
    if (e.status !== 422) throw e;
    draft = false;
    ({ data } = await api.pulls.create({ owner, repo, title: finalTitle, body, head: branch, base: f.default_branch }));
  }
  const url: string = data.html_url;
  const mark = db.prepare("UPDATE repo_vulnerabilities SET status = 'pr_opened', pr_url = ?, updated_at = ? WHERE id = ?");
  for (const r of change.resolves) mark.run(url, now(), r.id);
  if (wo.key) {
    linkFindingWorkOrder(f, wo.key, change.resolves.map((r) => r.id));
    recordGithubItem("pr", f.repo_id, { number: data.number, title: finalTitle, url, draft, branch, author: data.user?.login }, wo.key);
    await addRemoteLink(wo.key, url, `${f.full_name}#${data.number} (GitHub PR)`).catch(() => undefined);
    if (!draft) await moveJiraIssue(wo.key, "In Review").catch(() => undefined);
  }
  logActivity("pr", `Opened PR bumping ${f.package} → ${change.version} in ${f.repo_name} (${change.resolves.length} advisories)${wo.key ? ` · work order ${wo.key}` : ""}`, url, f.project_id);
  return { url, workOrder: wo.key, workOrderError: wo.error };
}
