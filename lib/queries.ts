import { db, getSetting } from "./db/client";
import { inGithubRange } from "./agent/version";
import { PLATFORM_KEYWORDS } from "./agent/intel";

export const SEV_ORDER = `CASE v.severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MODERATE' THEN 2 WHEN 'LOW' THEN 3 ELSE 4 END`;

export interface ProjectRow {
  id: number;
  slug: string;
  name: string;
  tech: string | null;
  description: string | null;
  color: string;
  repos: number;
  open_prs: number;
  open_issues: number;
  critical: number;
  high: number;
  findings: number;
}

export interface RepoRow {
  id: number;
  org: string;
  name: string;
  full_name: string;
  description: string | null;
  url: string;
  project_id: number | null;
  primary_language: string | null;
  languages: string;
  topics: string;
  default_branch: string | null;
  stars: number;
  archived: number;
  is_private: number;
  pushed_at: string | null;
  open_prs: number;
  open_issues: number;
  awaiting_review: number;
  failing_ci: number;
  findings: number;
  critical: number;
  high: number;
  deps: number;
}

export interface PrRow {
  id: number;
  repo_id: number;
  repo_name: string;
  full_name: string;
  number: number;
  title: string;
  url: string;
  branch: string;
  state: string;
  draft: number;
  author: string;
  author_avatar: string | null;
  review_decision: string | null;
  checks_state: string | null;
  additions: number;
  deletions: number;
  created_at: string;
  updated_at: string;
  merged_at: string | null;
  jira_keys: string | null;
}

export interface IssueRow {
  id: number;
  repo_name: string;
  number: number;
  title: string;
  url: string;
  state: string;
  labels: string;
  author: string;
  assignee: string | null;
  comments: number;
  created_at: string;
  closed_at: string | null;
}

export interface JiraRow {
  key: string;
  project_key: string;
  summary: string;
  status: string;
  column_name: string;
  type: string | null;
  priority: string | null;
  assignee: string | null;
  sprint: string | null;
  epic: string | null;
  url: string;
  updated_at: string;
  source: string;
  prs: string | null; // json array of LinkedPr
  gh_issues: string | null; // json array of {number, repo, url, state, title}
}

export interface FindingRow {
  id: number;
  repo_id: number;
  repo_name: string;
  full_name: string;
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
  severity: string;
  vulnerable_range: string;
  fixed_version: string | null;
  published: string | null;
  url: string;
  status: string;
  issue_url: string | null;
  pr_url: string | null;
  kev_added: string | null;
  kev_due: string | null;
  ransomware: number | null;
  epss: number | null;
  epss_pct: number | null;
}

export const getOrg = () => getSetting("github_org");
export const getJiraUrl = () => getSetting("jira_url") ?? process.env.JIRA_BASE_URL ?? null;

const REPO_STATS = `
  (SELECT COUNT(*) FROM pull_requests p WHERE p.repo_id = r.id AND p.state = 'OPEN') AS open_prs,
  (SELECT COUNT(*) FROM issues i WHERE i.repo_id = r.id AND i.state = 'OPEN') AS open_issues,
  (SELECT COUNT(*) FROM pull_requests p WHERE p.repo_id = r.id AND p.state = 'OPEN' AND p.draft = 0 AND (p.review_decision IS NULL OR p.review_decision = 'REVIEW_REQUIRED')) AS awaiting_review,
  (SELECT COUNT(*) FROM pull_requests p WHERE p.repo_id = r.id AND p.state = 'OPEN' AND p.checks_state IN ('FAILURE','ERROR')) AS failing_ci,
  (SELECT COUNT(*) FROM repo_vulnerabilities rv WHERE rv.repo_id = r.id AND rv.status != 'dismissed') AS findings,
  (SELECT COUNT(*) FROM repo_vulnerabilities rv JOIN vulnerabilities v ON v.id = rv.vuln_id WHERE rv.repo_id = r.id AND v.severity = 'CRITICAL' AND rv.status != 'dismissed') AS critical,
  (SELECT COUNT(*) FROM repo_vulnerabilities rv JOIN vulnerabilities v ON v.id = rv.vuln_id WHERE rv.repo_id = r.id AND v.severity = 'HIGH' AND rv.status != 'dismissed') AS high,
  (SELECT COUNT(*) FROM dependencies d WHERE d.repo_id = r.id) AS deps`;

export function listProjects(): ProjectRow[] {
  return db
    .prepare(
      `SELECT p.*, COUNT(r.id) AS repos,
        COALESCE(SUM(s.open_prs), 0) AS open_prs, COALESCE(SUM(s.open_issues), 0) AS open_issues,
        COALESCE(SUM(s.critical), 0) AS critical, COALESCE(SUM(s.high), 0) AS high, COALESCE(SUM(s.findings), 0) AS findings
       FROM projects p
       LEFT JOIN repos r ON r.project_id = p.id AND r.archived = 0
       LEFT JOIN (SELECT r.id, ${REPO_STATS} FROM repos r) s ON s.id = r.id
       GROUP BY p.id
       ORDER BY CASE WHEN p.slug = 'other' THEN 1 ELSE 0 END, p.name`,
    )
    .all() as ProjectRow[];
}

export function getProject(slug: string): ProjectRow | null {
  return listProjects().find((p) => p.slug === slug) ?? null;
}

export function listRepos(projectId?: number): RepoRow[] {
  return db
    .prepare(
      `SELECT r.*, ${REPO_STATS} FROM repos r WHERE r.archived = 0 ${projectId ? "AND r.project_id = ?" : ""}
       ORDER BY critical DESC, high DESC, r.pushed_at DESC`,
    )
    .all(...(projectId ? [projectId] : [])) as RepoRow[];
}

export function getRepo(fullName: string): RepoRow | null {
  return (db.prepare(`SELECT r.*, ${REPO_STATS} FROM repos r WHERE r.full_name = ? COLLATE NOCASE`).get(fullName) as RepoRow) ?? null;
}

export function listPrs(where: { repoId?: number; projectId?: number; state?: string } = {}): PrRow[] {
  const cond: string[] = [];
  const args: unknown[] = [];
  if (where.repoId) {
    cond.push("p.repo_id = ?");
    args.push(where.repoId);
  }
  if (where.projectId) {
    cond.push("r.project_id = ?");
    args.push(where.projectId);
  }
  if (where.state) {
    cond.push("p.state = ?");
    args.push(where.state);
  }
  return db
    .prepare(
      `SELECT p.*, r.name AS repo_name, r.full_name,
        (SELECT GROUP_CONCAT(jira_key) FROM work_order_links w WHERE w.pr_id = p.id) AS jira_keys
       FROM pull_requests p JOIN repos r ON r.id = p.repo_id
       ${cond.length ? `WHERE ${cond.join(" AND ")}` : ""}
       ORDER BY p.updated_at DESC`,
    )
    .all(...args) as PrRow[];
}

export function listIssues(repoId: number): IssueRow[] {
  return db
    .prepare(`SELECT i.*, r.name AS repo_name FROM issues i JOIN repos r ON r.id = i.repo_id WHERE i.repo_id = ? ORDER BY i.updated_at DESC`)
    .all(repoId) as IssueRow[];
}

const JIRA_SELECT = `SELECT j.*,
  (SELECT json_group_array(json_object('number', p.number, 'repo', r.name, 'full_name', r.full_name, 'url', p.url, 'state', p.state, 'draft', p.draft, 'title', p.title, 'review', p.review_decision, 'checks', p.checks_state, 'author', p.author, 'updated', p.updated_at))
     FROM work_order_links w JOIN pull_requests p ON p.id = w.pr_id JOIN repos r ON r.id = p.repo_id WHERE w.jira_key = j.key) AS prs,
  (SELECT json_group_array(json_object('number', i.number, 'repo', r.name, 'url', i.url, 'state', i.state, 'title', i.title))
     FROM work_order_issue_links wi JOIN issues i ON i.id = wi.issue_id JOIN repos r ON r.id = i.repo_id WHERE wi.jira_key = j.key) AS gh_issues
  FROM jira_issues j`;

export function listJira(where: { projectId?: number; repoId?: number } = {}): JiraRow[] {
  if (where.repoId) {
    // tickets linked to this repo's PRs + tickets of the Jira projects attached to the repo's Chiron project
    return db
      .prepare(
        `${JIRA_SELECT} WHERE j.key IN (SELECT w.jira_key FROM work_order_links w JOIN pull_requests p ON p.id = w.pr_id WHERE p.repo_id = ?)
          OR j.project_key IN (SELECT jp.key FROM jira_projects jp JOIN repos r ON r.project_id = jp.project_id WHERE r.id = ?)
         ORDER BY j.updated_at DESC`,
      )
      .all(where.repoId, where.repoId) as JiraRow[];
  }
  if (where.projectId) {
    return db
      .prepare(
        `${JIRA_SELECT} WHERE j.project_key IN (SELECT key FROM jira_projects WHERE project_id = ?)
           OR j.key IN (SELECT w.jira_key FROM work_order_links w JOIN pull_requests p ON p.id = w.pr_id JOIN repos r ON r.id = p.repo_id WHERE r.project_id = ?)
         ORDER BY j.updated_at DESC`,
      )
      .all(where.projectId, where.projectId) as JiraRow[];
  }
  return db.prepare(`${JIRA_SELECT} ORDER BY j.updated_at DESC`).all() as JiraRow[];
}

export function jiraProjects(projectId?: number) {
  return db
    .prepare(`SELECT jp.*, (SELECT COUNT(*) FROM jira_issues j WHERE j.project_key = jp.key) AS issues FROM jira_projects jp ${projectId ? "WHERE project_id = ?" : ""} ORDER BY key`)
    .all(...(projectId ? [projectId] : [])) as { key: string; name: string; url: string; lead: string; source: string; issues: number }[];
}

export function listFindings(
  where: { repoId?: number; projectId?: number; ecosystem?: string; severity?: string; status?: string; exploited?: boolean } = {},
): FindingRow[] {
  const cond: string[] = ["rv.status != 'dismissed'"];
  const args: unknown[] = [];
  if (where.repoId) {
    cond.push("rv.repo_id = ?");
    args.push(where.repoId);
  }
  if (where.projectId) {
    cond.push("r.project_id = ?");
    args.push(where.projectId);
  }
  if (where.ecosystem) {
    cond.push("d.ecosystem = ?");
    args.push(where.ecosystem);
  }
  if (where.severity) {
    cond.push("v.severity = ?");
    args.push(where.severity);
  }
  if (where.exploited) cond.push("k.cve IS NOT NULL");
  if (where.status) {
    cond.push("rv.status = ?");
    args.push(where.status);
  }
  return db
    .prepare(
      `SELECT rv.id, rv.repo_id, r.name AS repo_name, r.full_name, r.project_id, d.ecosystem, d.name AS package, d.version, d.manifest_path, d.direct,
        v.id AS vuln_id, v.ghsa, v.cve, v.summary, v.severity, COALESCE(rv.vulnerable_range, v.vulnerable_range) AS vulnerable_range, COALESCE(rv.fixed_version, v.fixed_version) AS fixed_version,
        v.published, v.url, rv.status, rv.issue_url, rv.pr_url,
        k.date_added AS kev_added, k.due_date AS kev_due, k.ransomware, e.score AS epss, e.percentile AS epss_pct
       FROM repo_vulnerabilities rv
       JOIN repos r ON r.id = rv.repo_id
       JOIN dependencies d ON d.id = rv.dependency_id
       JOIN vulnerabilities v ON v.id = rv.vuln_id
       LEFT JOIN kev k ON k.cve = v.cve
       LEFT JOIN epss e ON e.cve = v.cve
       WHERE ${cond.join(" AND ")}
       ORDER BY (k.cve IS NOT NULL) DESC, COALESCE(k.ransomware, 0) DESC, ${SEV_ORDER}, COALESCE(e.score, 0) DESC, v.published DESC, r.name`,
    )
    .all(...args) as FindingRow[];
}

export interface AdvisoryRow {
  ghsa: string;
  cve: string | null;
  summary: string;
  severity: string;
  ecosystem: string;
  package: string;
  vulnerable_range: string | null;
  fixed_version: string | null;
  published: string;
  url: string;
  affected: { depId: number; repo: string; full_name: string; version: string; manifest: string; findingId: number | null; issueUrl: string | null; prUrl: string | null }[];
}

/** Latest global advisories for an ecosystem, each matched against the org's indexed dependencies. */
export function advisoryFeed(ecosystem?: string, limit = 60): AdvisoryRow[] {
  const rows = db
    .prepare(`SELECT * FROM advisories ${ecosystem ? "WHERE ecosystem = ?" : ""} ORDER BY published DESC LIMIT ?`)
    .all(...(ecosystem ? [ecosystem, limit] : [limit])) as Omit<AdvisoryRow, "affected">[];
  const depStmt = db.prepare(
    `SELECT d.id, d.version, d.manifest_path, r.name AS repo, r.full_name FROM dependencies d JOIN repos r ON r.id = d.repo_id WHERE d.ecosystem = ? AND lower(d.name) = lower(?)`,
  );
  const findingStmt = db.prepare(`SELECT rv.id, rv.issue_url, rv.pr_url FROM repo_vulnerabilities rv WHERE rv.dependency_id = ? AND rv.vuln_id = ?`);
  return rows.map((a) => {
    const deps = depStmt.all(a.ecosystem, a.package) as { id: number; version: string; manifest_path: string; repo: string; full_name: string }[];
    const affected = deps
      .filter((d) => inGithubRange(d.version, a.vulnerable_range))
      .map((d) => {
        const f = findingStmt.get(d.id, a.ghsa) as { id: number; issue_url: string | null; pr_url: string | null } | undefined;
        return { depId: d.id, repo: d.repo, full_name: d.full_name, version: d.version, manifest: d.manifest_path, findingId: f?.id ?? null, issueUrl: f?.issue_url ?? null, prUrl: f?.pr_url ?? null };
      });
    return { ...a, affected };
  }).sort((x, y) => Number(y.affected.length > 0) - Number(x.affected.length > 0));
}

export function orgStats() {
  const one = (sql: string, ...a: unknown[]) => (db.prepare(sql).get(...a) as { c: number }).c;
  return {
    repos: one("SELECT COUNT(*) c FROM repos WHERE archived = 0"),
    openPrs: one("SELECT COUNT(*) c FROM pull_requests WHERE state = 'OPEN'"),
    openIssues: one("SELECT COUNT(*) c FROM issues WHERE state = 'OPEN'"),
    jiraInProgress: one("SELECT COUNT(*) c FROM jira_issues WHERE column_name IN ('In Progress', 'In Review')"),
    deps: one("SELECT COUNT(*) c FROM dependencies"),
    critical: one("SELECT COUNT(*) c FROM repo_vulnerabilities rv JOIN vulnerabilities v ON v.id = rv.vuln_id WHERE v.severity = 'CRITICAL' AND rv.status != 'dismissed'"),
    high: one("SELECT COUNT(*) c FROM repo_vulnerabilities rv JOIN vulnerabilities v ON v.id = rv.vuln_id WHERE v.severity = 'HIGH' AND rv.status != 'dismissed'"),
    findings: one("SELECT COUNT(*) c FROM repo_vulnerabilities WHERE status != 'dismissed'"),
    remediating: one("SELECT COUNT(*) c FROM repo_vulnerabilities WHERE status IN ('issue_opened', 'pr_opened')"),
    workOrders: one("SELECT COUNT(DISTINCT jira_key) c FROM work_order_links"),
    exploited: one(
      "SELECT COUNT(*) c FROM repo_vulnerabilities rv JOIN vulnerabilities v ON v.id = rv.vuln_id JOIN kev k ON k.cve = v.cve WHERE rv.status != 'dismissed'",
    ),
  };
}

export function severityByEcosystem(projectId?: number) {
  return db
    .prepare(
      `SELECT d.ecosystem,
         SUM(v.severity = 'CRITICAL') AS critical, SUM(v.severity = 'HIGH') AS high,
         SUM(v.severity = 'MODERATE') AS moderate, SUM(v.severity NOT IN ('CRITICAL','HIGH','MODERATE')) AS low
       FROM repo_vulnerabilities rv JOIN dependencies d ON d.id = rv.dependency_id JOIN vulnerabilities v ON v.id = rv.vuln_id
       JOIN repos r ON r.id = rv.repo_id
       WHERE rv.status != 'dismissed' ${projectId ? "AND r.project_id = ?" : ""}
       GROUP BY d.ecosystem ORDER BY critical DESC, high DESC`,
    )
    .all(...(projectId ? [projectId] : [])) as { ecosystem: string; critical: number; high: number; moderate: number; low: number }[];
}

export function listActivity(limit = 12, projectId?: number) {
  return db
    .prepare(`SELECT * FROM activity ${projectId ? "WHERE project_id = ? OR project_id IS NULL" : ""} ORDER BY id DESC LIMIT ?`)
    .all(...(projectId ? [projectId, limit] : [limit])) as { id: number; ts: string; kind: string; message: string; url: string | null }[];
}

export function llmCost() {
  return db.prepare("SELECT COALESCE(SUM(cost), 0) AS cost, COALESCE(SUM(input_tokens), 0) AS input, COALESCE(SUM(output_tokens), 0) AS output, COUNT(*) AS calls FROM llm_usage").get() as {
    cost: number;
    input: number;
    output: number;
    calls: number;
  };
}

export function latestRun() {
  return db.prepare("SELECT * FROM crawl_runs ORDER BY id DESC LIMIT 1").get() as
    | { id: number; org: string; status: string; phase: string; started_at: string; finished_at: string | null; stats: string | null; error: string | null }
    | undefined;
}

/** PR throughput per ISO week (opened vs merged), last `weeks` weeks. */
export function prThroughput(where: { repoId?: number; projectId?: number }, weeks = 8) {
  const prs = listPrs(where);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay() - 7 * (weeks - 1));
  const buckets = Array.from({ length: weeks }, (_, i) => {
    const d = new Date(start.getTime() + i * 7 * 86400000);
    return { week: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }), start: d.getTime(), opened: 0, merged: 0 };
  });
  const idx = (iso: string | null) => {
    if (!iso) return -1;
    const t = new Date(iso).getTime();
    return Math.floor((t - start.getTime()) / (7 * 86400000));
  };
  for (const p of prs) {
    const o = idx(p.created_at);
    if (o >= 0 && o < weeks) buckets[o].opened++;
    const m = idx(p.merged_at);
    if (m >= 0 && m < weeks) buckets[m].merged++;
  }
  return buckets.map(({ week, opened, merged }) => ({ week, opened, merged }));
}

export interface LinkedPr {
  number: number;
  repo: string;
  full_name: string;
  url: string;
  state: string;
  draft: number;
  title: string;
  review: string | null;
  checks: string | null;
  author: string;
  updated: string;
}

export const linkedPrs = (j: Pick<JiraRow, "prs">): LinkedPr[] => (j.prs && j.prs !== "[]" ? (JSON.parse(j.prs) as LinkedPr[]) : []);

// ---------------- threat radar ----------------

const LANGUAGE_FOR_PLATFORM: Record<string, string[]> = {
  PHP: ["PHP", "Hack"],
  Java: ["Java", "Kotlin", "Scala", "Groovy"],
  "Node / JS": ["JavaScript", "TypeScript"],
  Go: ["Go"],
  Python: ["Python", "Jupyter Notebook"],
  Ruby: ["Ruby"],
  Rust: ["Rust"],
};

export interface RadarAffected {
  depId: number;
  repo: string;
  full_name: string;
  package: string;
  version: string;
  manifest: string;
  fixed: string | null;
  findingId: number | null;
  issueUrl: string | null;
  prUrl: string | null;
}

export interface RadarItem {
  cve: string;
  vendor: string;
  product: string;
  name: string;
  description: string;
  date_added: string;
  due_date: string;
  ransomware: number;
  required_action: string;
  epss: number | null;
  epss_pct: number | null;
  /** ecosystem label (PHP, Java, ...) */
  stack: string | null;
  /** package = mapped to manifests; runtime = language runtime CVE; product = app/server product not detectable from manifests */
  kind: "package" | "runtime" | "product";
  packages: { ecosystem: string; package: string; vulnerable_range: string; fixed_version: string | null; ghsa: string }[];
  affected: RadarAffected[];
  /** platform CVEs (PHP runtime, WordPress core...): repos using that stack, to check manually */
  platformRepos: { repo: string; full_name: string }[];
}

const OSV_LABEL: Record<string, string> = { npm: "Node / JS", Packagist: "PHP", Go: "Go", Maven: "Java", PyPI: "Python", RubyGems: "Ruby", "crates.io": "Rust" };

/** "Breaking companies right now": CISA KEV entries relevant to the org's stacks, matched against every repo. */
export function threatRadar(opts: { days?: number; stack?: string } = {}): RadarItem[] {
  const since = new Date(Date.now() - (opts.days ?? 365) * 86400000).toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT k.*, e.score AS epss, e.percentile AS epss_pct FROM kev k LEFT JOIN epss e ON e.cve = k.cve
       WHERE k.date_added >= ? OR k.cve IN (SELECT cve FROM vulnerabilities WHERE cve IS NOT NULL)
       ORDER BY k.date_added DESC`,
    )
    .all(since) as any[];
  const pkgStmt = db.prepare("SELECT ecosystem, package, vulnerable_range, fixed_version, ghsa FROM kev_packages WHERE cve = ?");
  const depStmt = db.prepare(
    "SELECT d.id, d.name, d.version, d.manifest_path, r.name AS repo, r.full_name FROM dependencies d JOIN repos r ON r.id = d.repo_id WHERE d.ecosystem = ? AND lower(d.name) = lower(?)",
  );
  const findingStmt = db.prepare(
    `SELECT rv.id, rv.issue_url, rv.pr_url FROM repo_vulnerabilities rv JOIN vulnerabilities v ON v.id = rv.vuln_id
     WHERE rv.dependency_id = ? AND (v.cve = ? OR v.ghsa = ? OR v.id = ?) LIMIT 1`,
  );
  const repos = db.prepare("SELECT name, full_name, primary_language, id FROM repos WHERE archived = 0").all() as { name: string; full_name: string; primary_language: string | null; id: number }[];
  const ecoByRepo = new Map<number, Set<string>>();
  for (const r of db.prepare("SELECT DISTINCT repo_id, ecosystem FROM dependencies").all() as { repo_id: number; ecosystem: string }[]) {
    ecoByRepo.set(r.repo_id, (ecoByRepo.get(r.repo_id) ?? new Set()).add(r.ecosystem));
  }

  const items: RadarItem[] = [];
  for (const k of rows) {
    const packages = pkgStmt.all(k.cve) as RadarItem["packages"];
    const text = `${k.vendor} ${k.product} ${k.name}`;
    const platform = PLATFORM_KEYWORDS.find((p) => p.re.test(text));
    if (!packages.length && !platform) continue; // not in the stacks Chiron tracks (routers, Windows, ...)
    const affected: RadarAffected[] = [];
    const seen = new Set<number>();
    for (const p of packages) {
      if (!p.vulnerable_range) continue;
      for (const d of depStmt.all(p.ecosystem, p.package) as any[]) {
        if (seen.has(d.id) || !inGithubRange(d.version, p.vulnerable_range)) continue;
        seen.add(d.id);
        const f = findingStmt.get(d.id, k.cve, p.ghsa, p.ghsa) as { id: number; issue_url: string | null; pr_url: string | null } | undefined;
        affected.push({
          depId: d.id,
          repo: d.repo,
          full_name: d.full_name,
          package: d.name,
          version: d.version,
          manifest: d.manifest_path,
          fixed: p.fixed_version,
          findingId: f?.id ?? null,
          issueUrl: f?.issue_url ?? null,
          prUrl: f?.pr_url ?? null,
        });
      }
    }
    const stack = packages.length ? OSV_LABEL[packages[0].ecosystem] ?? null : platform?.label ?? null;
    const isRuntime = Boolean(platform && platform.runtime.test(`${k.vendor} ${k.product}`.trim()));
    const platformRepos =
      !packages.length && platform && isRuntime
        ? repos
            .filter(
              (r) =>
                (r.primary_language && LANGUAGE_FOR_PLATFORM[platform.label]?.includes(r.primary_language)) ||
                platform.osv.some((o) => ecoByRepo.get(r.id)?.has(o)),
            )
            .map((r) => ({ repo: r.name, full_name: r.full_name }))
        : [];
    if (opts.stack && stack !== opts.stack) continue;
    items.push({
      cve: k.cve,
      vendor: k.vendor,
      product: k.product,
      name: k.name,
      description: k.description,
      date_added: k.date_added,
      due_date: k.due_date,
      ransomware: k.ransomware,
      required_action: k.required_action,
      epss: k.epss,
      epss_pct: k.epss_pct,
      stack,
      kind: packages.length ? "package" : isRuntime ? "runtime" : "product",
      packages,
      affected,
      platformRepos,
    });
  }
  // what hits you first, then platform exposure, then newest
  const rank = (i: RadarItem) => (i.affected.length ? 0 : i.platformRepos.length ? 1 : 2);
  return items.sort((a, b) => rank(a) - rank(b) || b.date_added.localeCompare(a.date_added));
}
