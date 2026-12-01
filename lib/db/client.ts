import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS crawl_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org TEXT NOT NULL,
  jira_url TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  phase TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  stats TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS crawl_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  ts TEXT NOT NULL,
  level TEXT NOT NULL,
  phase TEXT,
  message TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  tech TEXT,
  description TEXT,
  color TEXT,
  source TEXT NOT NULL DEFAULT 'auto'
);

CREATE TABLE IF NOT EXISTS repos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org TEXT NOT NULL,
  name TEXT NOT NULL,
  full_name TEXT UNIQUE NOT NULL,
  description TEXT,
  url TEXT,
  project_id INTEGER,
  primary_language TEXT,
  languages TEXT,
  topics TEXT,
  default_branch TEXT,
  stars INTEGER DEFAULT 0,
  archived INTEGER DEFAULT 0,
  is_private INTEGER DEFAULT 0,
  pushed_at TEXT,
  crawled_at TEXT
);

CREATE TABLE IF NOT EXISTS pull_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  title TEXT,
  url TEXT,
  branch TEXT,
  state TEXT,
  draft INTEGER DEFAULT 0,
  author TEXT,
  author_avatar TEXT,
  review_decision TEXT,
  checks_state TEXT,
  additions INTEGER,
  deletions INTEGER,
  body TEXT,
  created_at TEXT,
  updated_at TEXT,
  merged_at TEXT,
  closed_at TEXT,
  UNIQUE(repo_id, number)
);

CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  title TEXT,
  url TEXT,
  state TEXT,
  labels TEXT,
  author TEXT,
  assignee TEXT,
  comments INTEGER DEFAULT 0,
  created_at TEXT,
  updated_at TEXT,
  closed_at TEXT,
  UNIQUE(repo_id, number)
);

CREATE TABLE IF NOT EXISTS jira_projects (
  key TEXT PRIMARY KEY,
  name TEXT,
  url TEXT,
  lead TEXT,
  project_id INTEGER,
  source TEXT
);

CREATE TABLE IF NOT EXISTS jira_issues (
  key TEXT PRIMARY KEY,
  project_key TEXT,
  summary TEXT,
  status TEXT,
  status_category TEXT,
  column_name TEXT,
  type TEXT,
  priority TEXT,
  assignee TEXT,
  reporter TEXT,
  sprint TEXT,
  epic TEXT,
  labels TEXT,
  url TEXT,
  created_at TEXT,
  updated_at TEXT,
  source TEXT
);

CREATE TABLE IF NOT EXISTS work_order_links (
  jira_key TEXT NOT NULL,
  pr_id INTEGER NOT NULL,
  source TEXT,
  PRIMARY KEY (jira_key, pr_id)
);

-- GitHub issues tracked as (part of) a Jira work order
CREATE TABLE IF NOT EXISTS work_order_issue_links (
  jira_key TEXT NOT NULL,
  issue_id INTEGER NOT NULL,
  source TEXT,
  PRIMARY KEY (jira_key, issue_id)
);

CREATE TABLE IF NOT EXISTS dependencies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL,
  ecosystem TEXT NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  manifest_path TEXT NOT NULL,
  direct INTEGER DEFAULT 1,
  UNIQUE(repo_id, ecosystem, name, version, manifest_path)
);

CREATE TABLE IF NOT EXISTS vulnerabilities (
  id TEXT PRIMARY KEY,
  ghsa TEXT,
  cve TEXT,
  summary TEXT,
  details TEXT,
  severity TEXT,
  ecosystem TEXT,
  package TEXT,
  vulnerable_range TEXT,
  fixed_version TEXT,
  published TEXT,
  url TEXT
);

CREATE TABLE IF NOT EXISTS repo_vulnerabilities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL,
  dependency_id INTEGER NOT NULL,
  vuln_id TEXT NOT NULL,
  fixed_version TEXT,
  vulnerable_range TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  issue_url TEXT,
  pr_url TEXT,
  updated_at TEXT,
  UNIQUE(repo_id, dependency_id, vuln_id)
);

CREATE TABLE IF NOT EXISTS advisories (
  ghsa TEXT NOT NULL,
  cve TEXT,
  summary TEXT,
  severity TEXT,
  ecosystem TEXT NOT NULL,
  package TEXT NOT NULL,
  vulnerable_range TEXT,
  fixed_version TEXT,
  published TEXT,
  url TEXT,
  PRIMARY KEY (ghsa, ecosystem, package)
);

CREATE TABLE IF NOT EXISTS llm_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  purpose TEXT,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost REAL
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  kind TEXT,
  message TEXT,
  url TEXT,
  project_id INTEGER
);

-- threat intel: CISA Known Exploited Vulnerabilities, EPSS, and KEV CVE → package mapping
CREATE TABLE IF NOT EXISTS kev (
  cve TEXT PRIMARY KEY,
  vendor TEXT,
  product TEXT,
  name TEXT,
  date_added TEXT,
  due_date TEXT,
  ransomware INTEGER DEFAULT 0,
  description TEXT,
  required_action TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS epss (
  cve TEXT PRIMARY KEY,
  score REAL,
  percentile REAL,
  date TEXT
);

CREATE TABLE IF NOT EXISTS kev_packages (
  cve TEXT NOT NULL,
  ghsa TEXT NOT NULL,
  ecosystem TEXT NOT NULL,
  package TEXT NOT NULL,
  vulnerable_range TEXT,
  fixed_version TEXT,
  PRIMARY KEY (cve, ghsa, ecosystem, package, vulnerable_range)
);

CREATE TABLE IF NOT EXISTS kev_resolved (
  cve TEXT PRIMARY KEY,
  resolved_at TEXT,
  packages INTEGER
);

CREATE TABLE IF NOT EXISTS intel_meta (
  source TEXT PRIMARY KEY,
  fetched_at TEXT,
  detail TEXT
);
`;

declare global {
  var __chironDb: Database.Database | undefined;
}

function open(): Database.Database {
  const dir = path.join(process.cwd(), "data");
  fs.mkdirSync(dir, { recursive: true });
  const db = new Database(path.join(dir, "chiron.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(SCHEMA);
  // lightweight migrations for DBs created by earlier builds
  for (const sql of [
    "ALTER TABLE repo_vulnerabilities ADD COLUMN vulnerable_range TEXT",
    "ALTER TABLE jira_projects ADD COLUMN review_status TEXT",
    "ALTER TABLE repo_vulnerabilities ADD COLUMN work_order_key TEXT",
  ]) {
    try {
      db.exec(sql);
    } catch {
      /* column exists */
    }
  }
  return db;
}

export const db: Database.Database = globalThis.__chironDb ?? (globalThis.__chironDb = open());

export const now = () => new Date().toISOString();

export function getSetting(key: string): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string) {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function logActivity(kind: string, message: string, url?: string | null, projectId?: number | null) {
  db.prepare("INSERT INTO activity (ts, kind, message, url, project_id) VALUES (?, ?, ?, ?, ?)").run(now(), kind, message, url ?? null, projectId ?? null);
}
