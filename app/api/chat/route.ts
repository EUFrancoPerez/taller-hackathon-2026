import { NextResponse } from "next/server";
import { z } from "zod";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { claude, claudeEnabled, FALLBACK_PARAMS, MODEL, recordUsage, textOf } from "@/lib/llm/claude";
import { db } from "@/lib/db/client";
import { listFindings, listJira, listPrs, listProjects, listRepos, orgStats, getOrg, threatRadar } from "@/lib/queries";

export const runtime = "nodejs";

const json = (v: unknown, max = 24000) => {
  const s = JSON.stringify(v);
  return s.length > max ? s.slice(0, max) + `… (truncated, ${s.length} chars)` : s;
};

const tools = [
  betaZodTool({
    name: "exploited_vulnerabilities",
    description:
      "Vulnerabilities actively exploited in the wild right now (CISA Known Exploited Vulnerabilities, last 12 months plus any in our findings), with EPSS exploitation probability, ransomware use, CISA fix deadline, and which of our repos/packages are affected. Use for questions like 'what is breaking companies', 'are we exposed to X', 'what should we fix first'. Optional stack filter: PHP, Java, Node / JS, Go, Python, Ruby, Rust.",
    inputSchema: z.object({ stack: z.string().optional(), only_affecting_us: z.boolean().optional() }),
    run: async ({ stack, only_affecting_us }) =>
      json(
        threatRadar({ stack })
          .filter((r) => !only_affecting_us || r.affected.length > 0 || r.platformRepos.length > 0)
          .slice(0, 40)
          .map((r) => ({
            cve: r.cve,
            name: r.name,
            vendor_product: `${r.vendor} ${r.product}`,
            stack: r.stack,
            kev_added: r.date_added,
            cisa_due: r.due_date,
            ransomware: Boolean(r.ransomware),
            epss: r.epss,
            affects_us: [...new Set(r.affected.map((a) => `${a.full_name} (${a.package}@${a.version} → fix ${a.fixed ?? "n/a"})`))],
            runtime_check_repos: r.platformRepos.map((p) => p.full_name),
          })),
      ),
  }),
  betaZodTool({
    name: "org_overview",
    description: "Org-wide totals (repos, open PRs/issues, Jira in progress, vulnerability counts) and the list of Chiron projects with per-project counts.",
    inputSchema: z.object({}),
    run: async () =>
      json({
        org: getOrg(),
        stats: orgStats(),
        projects: listProjects().map((p) => ({ name: p.name, slug: p.slug, tech: p.tech, repos: p.repos, open_prs: p.open_prs, critical: p.critical, high: p.high })),
      }),
  }),
  betaZodTool({
    name: "search_repos",
    description: "List repositories with stats (open PRs, PRs awaiting review, failing CI, vulnerability counts). Optional name filter and project slug.",
    inputSchema: z.object({ query: z.string().optional(), project_slug: z.string().optional() }),
    run: async ({ query, project_slug }) => {
      const pid = project_slug ? listProjects().find((p) => p.slug === project_slug)?.id : undefined;
      return json(
        listRepos(pid)
          .filter((r) => !query || r.name.toLowerCase().includes(query.toLowerCase()))
          .map((r) => ({
            repo: r.full_name,
            language: r.primary_language,
            open_prs: r.open_prs,
            awaiting_review: r.awaiting_review,
            failing_ci: r.failing_ci,
            open_issues: r.open_issues,
            critical: r.critical,
            high: r.high,
            findings: r.findings,
            last_push: r.pushed_at,
          })),
      );
    },
  }),
  betaZodTool({
    name: "list_vulnerabilities",
    description: "Vulnerable dependency findings (advisory, package, version, fixed version, repo, remediation status), most severe first, max 60. Filter by severity (CRITICAL/HIGH/MODERATE/LOW), OSV ecosystem (npm, Packagist, Go, Maven, PyPI, RubyGems, crates.io), repo name or package name substring (e.g. 'log4j'). Use filters to keep results small.",
    inputSchema: z.object({ severity: z.string().optional(), ecosystem: z.string().optional(), repo: z.string().optional(), package: z.string().optional() }),
    run: async ({ severity, ecosystem, repo, package: pkgName }) =>
      json(
        listFindings({ severity: severity?.toUpperCase(), ecosystem })
          .filter((f) => !repo || f.repo_name.toLowerCase().includes(repo.toLowerCase()))
          .filter((f) => !pkgName || f.package.toLowerCase().includes(pkgName.toLowerCase()))
          .slice(0, 60)
          .map((f) => ({
            repo: f.full_name,
            advisory: f.vuln_id,
            cve: f.cve,
            severity: f.severity,
            summary: f.summary.slice(0, 120),
            package: `${f.package}@${f.version}`,
            manifest: f.manifest_path,
            ecosystem: f.ecosystem,
            fixed_in: f.fixed_version,
            status: f.status,
            issue: f.issue_url,
            pr: f.pr_url,
          })),
      ),
  }),
  betaZodTool({
    name: "list_pull_requests",
    description: "Pull requests with review/CI status and linked Jira keys. Filter by repo name and state (OPEN, MERGED, CLOSED).",
    inputSchema: z.object({ repo: z.string().optional(), state: z.enum(["OPEN", "MERGED", "CLOSED"]).optional() }),
    run: async ({ repo, state }) =>
      json(
        listPrs({ state })
          .filter((p) => !repo || p.repo_name.toLowerCase().includes(repo.toLowerCase()))
          .slice(0, 60)
          .map((p) => ({
            pr: `${p.full_name}#${p.number}`,
            title: p.title,
            url: p.url,
            state: p.state,
            draft: Boolean(p.draft),
            review: p.review_decision,
            checks: p.checks_state,
            author: p.author,
            jira: p.jira_keys,
            updated: p.updated_at,
          })),
      ),
  }),
  betaZodTool({
    name: "list_jira_issues",
    description: "Jira work orders with board column (Backlog, To Do, In Progress, In Review, Done), assignee and linked PRs. Optional filters: column, Jira project key, only tickets without any linked PR.",
    inputSchema: z.object({ column: z.string().optional(), project_key: z.string().optional(), without_pr: z.boolean().optional() }),
    run: async ({ column, project_key, without_pr }) =>
      json(
        listJira()
          .filter((j) => (!column || j.column_name.toLowerCase() === column.toLowerCase()) && (!project_key || j.project_key === project_key.toUpperCase()))
          .filter((j) => !without_pr || !j.prs || j.prs === "[]")
          .slice(0, 80)
          .map((j) => ({ key: j.key, summary: j.summary, column: j.column_name, assignee: j.assignee, priority: j.priority, sprint: j.sprint, prs: j.prs ? JSON.parse(j.prs) : [] })),
      ),
  }),
];

export async function POST(req: Request) {
  if (!claudeEnabled()) return NextResponse.json({ reply: "Chiron chat needs `ANTHROPIC_API_KEY` in `.env.local`." });
  const { messages } = (await req.json()) as { messages: { role: "user" | "assistant"; content: string }[] };
  const hasData = (db.prepare("SELECT COUNT(*) c FROM repos").get() as { c: number }).c > 0;
  try {
    const runner = claude().beta.messages.toolRunner({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "low" },
      max_iterations: 8,
      system: `You are Chiron chat, an assistant inside Chiron's CVS dashboard for the GitHub org "${getOrg() ?? "unknown"}". You answer questions about repositories, pull requests, issues, Jira work orders and vulnerable dependencies using the provided tools, which read the data the Chiron agent crawled. Always call tools instead of guessing. Answer concisely in markdown: short lists or a small table, include repo names, PR numbers, Jira keys and advisory ids, and link URLs when available. ${hasData ? "" : "No data has been crawled yet; tell the user to run the agent from the Agent page."}`,
      tools,
      messages: messages.slice(-12).map((m) => ({ role: m.role, content: m.content })),
      ...FALLBACK_PARAMS,
    } as any);
    let final: any = null;
    // each iteration is one model turn; record usage for all of them so the Cost tile is accurate
    for await (const message of runner as AsyncIterable<any>) {
      recordUsage("chat", message.usage);
      final = message;
    }
    if (!final) throw new Error("no response");
    return NextResponse.json({ reply: textOf(final) || "(no answer)" });
  } catch (e: any) {
    console.error("[chat]", e);
    return NextResponse.json({ error: `Claude error: ${e.message}` }, { status: 500 });
  }
}
