import { db, now, logActivity, setSetting } from "../db/client";
import { fetchOrgRepos, fetchManifests, fetchRepoActivity, type GhRepo } from "./github";
import { parseManifest } from "./manifests";
import { osvQueryBatch, osvGetVuln, summarizeVuln } from "./osv";
import { syncAdvisoryFeed } from "./advisories";
import { crawlJira } from "./jira";
import { linkWorkOrders } from "./linker";
import { groupProjects } from "./grouping";
import { refreshIntel } from "./intel";

export const PHASES = ["repos", "manifests", "jira", "work-orders", "vulnerabilities", "advisories", "threat-intel", "grouping"] as const;
export type Phase = (typeof PHASES)[number];

export interface CrawlOptions {
  org: string;
  jiraUrl?: string | null;
  onLog?: (level: string, phase: string, message: string) => void;
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift()!);
    }),
  );
}

export function startRun(org: string, jiraUrl?: string | null): number {
  const info = db.prepare("INSERT INTO crawl_runs (org, jira_url, status, phase, started_at) VALUES (?, ?, 'running', 'repos', ?)").run(org, jiraUrl ?? null, now());
  return Number(info.lastInsertRowid);
}

/** Runs the full agent pipeline for one run id. Never throws; failures are recorded on the run. */
export async function runCrawl(runId: number, opts: CrawlOptions): Promise<void> {
  const stats: Record<string, number | string> = {};
  let phase: Phase = "repos";
  const log = (message: string, level = "info") => {
    db.prepare("INSERT INTO crawl_logs (run_id, ts, level, phase, message) VALUES (?, ?, ?, ?, ?)").run(runId, now(), level, phase, message);
    opts.onLog?.(level, phase, message);
  };
  const setPhase = (p: Phase) => {
    phase = p;
    db.prepare("UPDATE crawl_runs SET phase = ?, stats = ? WHERE id = ?").run(p, JSON.stringify(stats), runId);
  };

  try {
    setSetting("github_org", opts.org);
    if (opts.jiraUrl) setSetting("jira_url", opts.jiraUrl);

    // 1. repos, PRs, issues
    setPhase("repos");
    log(`Crawling GitHub org "${opts.org}"`);
    const repos: GhRepo[] = [];
    for await (const batch of fetchOrgRepos(opts.org)) {
      repos.push(...batch);
      log(`Found ${repos.length} repositories so far`);
    }
    let done = 0;
    await pool(repos, 4, async (r) => {
      try {
        Object.assign(r, await fetchRepoActivity(opts.org, r.name));
      } catch (e: any) {
        log(`${r.name}: PR/issue fetch failed (${e.message})`, "warn");
      }
      persistRepos(opts.org, [r]);
      if (++done % 5 === 0 || done === repos.length) log(`PRs & issues: ${done}/${repos.length} repos`);
    });
    stats.repos = repos.length;
    stats.pullRequests = (db.prepare("SELECT COUNT(*) c FROM pull_requests pr JOIN repos r ON r.id = pr.repo_id WHERE r.org = ?").get(opts.org) as any).c;
    stats.issues = (db.prepare("SELECT COUNT(*) c FROM issues i JOIN repos r ON r.id = i.repo_id WHERE r.org = ?").get(opts.org) as any).c;
    log(`${repos.length} repos · ${stats.pullRequests} PRs · ${stats.issues} issues`);

    // 2. dependency manifests
    setPhase("manifests");
    let depCount = 0;
    await pool(
      repos.filter((r) => !r.isArchived && r.defaultBranchRef),
      4,
      async (r) => {
        try {
          const files = await fetchManifests(opts.org, r.name, r.defaultBranchRef!.name);
          const repoId = (db.prepare("SELECT id FROM repos WHERE full_name = ?").get(r.nameWithOwner) as { id: number }).id;
          const ins = db.prepare(
            `INSERT INTO dependencies (repo_id, ecosystem, name, version, manifest_path, direct) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(repo_id, ecosystem, name, version, manifest_path) DO UPDATE SET direct = excluded.direct RETURNING id`,
          );
          const tx = db.transaction(() => {
            const keep: number[] = [];
            for (const f of files) {
              try {
                for (const d of parseManifest(f.fileName, f.content)) {
                  keep.push((ins.get(repoId, d.ecosystem, d.name, d.version, f.path, d.direct ? 1 : 0) as { id: number }).id);
                  depCount++;
                }
              } catch (e: any) {
                log(`${r.name}/${f.path}: parse failed (${e.message})`, "warn");
              }
            }
            // ids stay stable across crawls so issue/PR status on findings survives; drop what disappeared
            const stale = db.prepare("SELECT id FROM dependencies WHERE repo_id = ?").all(repoId) as { id: number }[];
            const keepSet = new Set(keep);
            for (const s of stale) if (!keepSet.has(s.id)) db.prepare("DELETE FROM dependencies WHERE id = ?").run(s.id);
          });
          tx();
          if (files.length) log(`${r.name}: ${files.map((f) => f.path).join(", ")}`);
        } catch (e: any) {
          log(`${r.name}: manifest scan failed (${e.message})`, "warn");
        }
      },
    );
    stats.dependencies = depCount;
    log(`Indexed ${depCount} dependencies`);

    // 3. Jira
    setPhase("jira");
    try {
      const j = await crawlJira(opts.jiraUrl, (m) => log(m), repos.map((r) => r.name));
      stats.jiraProjects = j.projects;
      stats.jiraIssues = j.issues;
      stats.jiraSource = j.source;
      log(`Jira (${j.source}): ${j.projects} projects · ${j.issues} issues`);
    } catch (e: any) {
      log(`Jira crawl failed: ${e.message}`, "error");
    }

    // 4. work orders
    setPhase("work-orders");
    stats.workOrderLinks = linkWorkOrders();
    log(`Linked ${stats.workOrderLinks} PR ⇄ Jira work orders`);

    // 5. vulnerabilities (OSV)
    setPhase("vulnerabilities");
    stats.vulnerableDeps = await scanVulnerabilities(opts.org, (m, lvl) => log(m, lvl));

    // 6. global advisories feed
    setPhase("advisories");
    try {
      stats.advisories = await syncAdvisoryFeed((m) => log(m));
    } catch (e: any) {
      log(`Advisory feed failed: ${e.message}`, "warn");
    }

    // 7. threat intel: CISA KEV (exploited in the wild), EPSS, KEV CVE → package mapping
    setPhase("threat-intel");
    try {
      await refreshIntel((m) => log(m));
      stats.exploited = (
        db
          .prepare("SELECT COUNT(*) c FROM repo_vulnerabilities rv JOIN vulnerabilities v ON v.id = rv.vuln_id JOIN kev k ON k.cve = v.cve WHERE rv.status != 'dismissed'")
          .get() as { c: number }
      ).c;
      log(`${stats.exploited} findings are actively exploited in the wild (CISA KEV)`);
    } catch (e: any) {
      log(`Threat intel failed: ${e.message}`, "warn");
    }

    // 8. Project & Tech grouping
    setPhase("grouping");
    stats.projects = await groupProjects((m) => log(m));

    db.prepare("UPDATE crawl_runs SET status = 'done', finished_at = ?, stats = ? WHERE id = ?").run(now(), JSON.stringify(stats), runId);
    log("Agent run complete ✓");
    logActivity("crawl", `Agent crawled ${opts.org}: ${stats.repos} repos, ${stats.dependencies} deps, ${stats.vulnerableDeps} vulnerable deps`);
  } catch (e: any) {
    log(`Run failed: ${e.message}`, "error");
    db.prepare("UPDATE crawl_runs SET status = 'failed', finished_at = ?, error = ?, stats = ? WHERE id = ?").run(now(), e.message, JSON.stringify(stats), runId);
  }
}

function persistRepos(org: string, batch: GhRepo[]) {
  const upRepo = db.prepare(`
    INSERT INTO repos (org, name, full_name, description, url, primary_language, languages, topics, default_branch, stars, archived, is_private, pushed_at, crawled_at)
    VALUES (@org, @name, @full_name, @description, @url, @primary_language, @languages, @topics, @default_branch, @stars, @archived, @is_private, @pushed_at, @crawled_at)
    ON CONFLICT(full_name) DO UPDATE SET description = excluded.description, url = excluded.url, primary_language = excluded.primary_language,
      languages = excluded.languages, topics = excluded.topics, default_branch = excluded.default_branch, stars = excluded.stars,
      archived = excluded.archived, is_private = excluded.is_private, pushed_at = excluded.pushed_at, crawled_at = excluded.crawled_at
    RETURNING id`);
  const upPr = db.prepare(`
    INSERT INTO pull_requests (repo_id, number, title, url, branch, state, draft, author, author_avatar, review_decision, checks_state, additions, deletions, body, created_at, updated_at, merged_at, closed_at)
    VALUES (@repo_id, @number, @title, @url, @branch, @state, @draft, @author, @author_avatar, @review_decision, @checks_state, @additions, @deletions, @body, @created_at, @updated_at, @merged_at, @closed_at)
    ON CONFLICT(repo_id, number) DO UPDATE SET title = excluded.title, state = excluded.state, draft = excluded.draft, branch = excluded.branch,
      review_decision = excluded.review_decision, checks_state = excluded.checks_state, additions = excluded.additions, deletions = excluded.deletions,
      body = excluded.body, updated_at = excluded.updated_at, merged_at = excluded.merged_at, closed_at = excluded.closed_at`);
  const upIssue = db.prepare(`
    INSERT INTO issues (repo_id, number, title, url, state, labels, author, assignee, comments, created_at, updated_at, closed_at)
    VALUES (@repo_id, @number, @title, @url, @state, @labels, @author, @assignee, @comments, @created_at, @updated_at, @closed_at)
    ON CONFLICT(repo_id, number) DO UPDATE SET title = excluded.title, state = excluded.state, labels = excluded.labels, assignee = excluded.assignee,
      comments = excluded.comments, updated_at = excluded.updated_at, closed_at = excluded.closed_at`);

  const tx = db.transaction(() => {
    for (const r of batch) {
      const total = r.languages.edges.reduce((s, e) => s + e.size, 0) || 1;
      const { id: repoId } = upRepo.get({
        org,
        name: r.name,
        full_name: r.nameWithOwner,
        description: r.description,
        url: r.url,
        primary_language: r.primaryLanguage?.name ?? null,
        languages: JSON.stringify(r.languages.edges.map((e) => ({ name: e.node.name, color: e.node.color, pct: Math.round((e.size / total) * 1000) / 10 }))),
        topics: JSON.stringify(r.repositoryTopics.nodes.map((t) => t.topic.name)),
        default_branch: r.defaultBranchRef?.name ?? null,
        stars: r.stargazerCount,
        archived: r.isArchived ? 1 : 0,
        is_private: r.isPrivate ? 1 : 0,
        pushed_at: r.pushedAt,
        crawled_at: now(),
      }) as { id: number };
      for (const p of r.pullRequests.nodes) {
        upPr.run({
          repo_id: repoId,
          number: p.number,
          title: p.title,
          url: p.url,
          branch: p.headRefName,
          state: p.state,
          draft: p.isDraft ? 1 : 0,
          author: p.author?.login ?? "ghost",
          author_avatar: p.author?.avatarUrl ?? null,
          review_decision: p.reviewDecision,
          checks_state: p.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
          additions: p.additions,
          deletions: p.deletions,
          body: (p.body ?? "").slice(0, 4000),
          created_at: p.createdAt,
          updated_at: p.updatedAt,
          merged_at: p.mergedAt,
          closed_at: p.closedAt,
        });
      }
      for (const i of r.issues.nodes) {
        upIssue.run({
          repo_id: repoId,
          number: i.number,
          title: i.title,
          url: i.url,
          state: i.state,
          labels: JSON.stringify(i.labels.nodes.map((l) => l.name)),
          author: i.author?.login ?? "ghost",
          assignee: i.assignees.nodes[0]?.login ?? null,
          comments: i.comments.totalCount,
          created_at: i.createdAt,
          updated_at: i.updatedAt,
          closed_at: i.closedAt,
        });
      }
    }
  });
  tx();
}

/** Match every indexed dependency of the org against OSV and store affected repo ⇄ vuln pairs. */
export async function scanVulnerabilities(org: string, log: (m: string, level?: string) => void): Promise<number> {
  const deps = db
    .prepare("SELECT d.id, d.repo_id, d.ecosystem, d.name, d.version FROM dependencies d JOIN repos r ON r.id = d.repo_id WHERE r.org = ?")
    .all(org) as { id: number; repo_id: number; ecosystem: string; name: string; version: string }[];
  if (!deps.length) {
    log("No dependencies to scan");
    return 0;
  }
  // query each unique package@version once
  const uniq = new Map<string, { ecosystem: string; name: string; version: string }>();
  for (const d of deps) uniq.set(`${d.ecosystem}|${d.name}|${d.version}`, d);
  const keys = [...uniq.keys()];
  log(`Querying OSV for ${keys.length} unique package versions`);
  const results = await osvQueryBatch(keys.map((k) => uniq.get(k)!));
  const hits = new Map<string, string[]>();
  keys.forEach((k, i) => results[i].length && hits.set(k, results[i]));
  const allIds = [...new Set([...hits.values()].flat())];
  log(`OSV reported ${allIds.length} advisories across ${hits.size} package versions; fetching details`);

  const details = new Map<string, Awaited<ReturnType<typeof osvGetVuln>>>();
  await pool(allIds, 8, async (id) => {
    try {
      details.set(id, await osvGetVuln(id));
    } catch (e: any) {
      log(`OSV ${id}: ${e.message}`, "warn");
    }
  });

  const upV = db.prepare(`
    INSERT INTO vulnerabilities (id, ghsa, cve, summary, details, severity, ecosystem, package, vulnerable_range, fixed_version, published, url)
    VALUES (@id, @ghsa, @cve, @summary, @details, @severity, @ecosystem, @package, @vulnerable_range, @fixed_version, @published, @url)
    ON CONFLICT(id) DO UPDATE SET summary = excluded.summary, severity = excluded.severity, vulnerable_range = excluded.vulnerable_range,
      fixed_version = excluded.fixed_version, details = excluded.details`);
  const upRV = db.prepare(`
    INSERT INTO repo_vulnerabilities (repo_id, dependency_id, vuln_id, fixed_version, vulnerable_range, status, updated_at)
    VALUES (?, ?, ?, ?, ?, 'open', ?)
    ON CONFLICT(repo_id, dependency_id, vuln_id) DO UPDATE SET fixed_version = excluded.fixed_version, vulnerable_range = excluded.vulnerable_range`);

  let affected = 0;
  const tx = db.transaction(() => {
    const seenRV = new Set<string>();
    // drop stale links for deps that no longer exist (deps were re-indexed)
    db.prepare("DELETE FROM repo_vulnerabilities WHERE dependency_id NOT IN (SELECT id FROM dependencies)").run();
    for (const d of deps) {
      const ids = hits.get(`${d.ecosystem}|${d.name}|${d.version}`);
      if (!ids) continue;
      // collapse aliases (e.g. GO-2022-x and GHSA-y) onto a canonical id
      const byCanonical = new Map<string, ReturnType<typeof summarizeVuln>>();
      for (const id of ids) {
        const v = details.get(id);
        if (!v) continue;
        const s = summarizeVuln(v, d.ecosystem, d.name, d.version);
        const prev = byCanonical.get(s.canonical);
        if (!prev || (prev.severity === "UNKNOWN" && s.severity !== "UNKNOWN") || (!prev.fixedVersion && s.fixedVersion)) byCanonical.set(s.canonical, s);
        const aliasKey = [v.id, ...(v.aliases ?? [])].find((a) => byCanonical.has(a) && a !== s.canonical);
        if (aliasKey) byCanonical.delete(aliasKey);
      }
      for (const s of byCanonical.values()) {
        const vid = s.canonical;
        upV.run({
          id: vid,
          ghsa: s.ghsa,
          cve: s.cve,
          summary: s.summary,
          details: s.details,
          severity: s.severity,
          ecosystem: d.ecosystem,
          package: d.name,
          vulnerable_range: s.vulnerableRange,
          fixed_version: s.fixedVersion,
          published: s.published,
          url: s.url,
        });
        const k = `${d.repo_id}|${d.id}|${vid}`;
        if (seenRV.has(k)) continue;
        seenRV.add(k);
        upRV.run(d.repo_id, d.id, vid, s.fixedVersion, s.vulnerableRange, now());
        affected++;
      }
    }
  });
  tx();
  log(`${affected} vulnerable dependency findings stored`);
  return affected;
}
