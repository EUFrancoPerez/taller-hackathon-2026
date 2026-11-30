import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Lock, Star, GitPullRequest } from "lucide-react";
import { Empty, Kpi, LanguageBar, PageHeader, PrStateChip, Section, Tabs, timeAgo } from "@/components/ui";
import { ThroughputChart } from "@/components/charts";
import { Kanban } from "@/components/Kanban";
import { FindingsTable } from "@/components/FindingsTable";
import { db } from "@/lib/db/client";
import { getRepo, listFindings, listIssues, listJira, listPrs, prThroughput, type PrRow } from "@/lib/queries";
import { ensureFreshJira, jiraConfigFromEnv } from "@/lib/agent/jira";
import { getSetting } from "@/lib/db/client";

export default async function RepoPage({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ tab?: string; page?: string }> }) {
  const { owner, name } = await params;
  const { tab = "overview", page } = await searchParams;
  if (tab === "jira" || tab === "overview") await ensureFreshJira();
  const repo = getRepo(`${owner}/${name}`);
  if (!repo) notFound();
  const prs = listPrs({ repoId: repo.id });
  const issues = listIssues(repo.id);
  const jira = listJira({ repoId: repo.id });
  const findings = listFindings({ repoId: repo.id });
  const project = repo.project_id ? (db.prepare("SELECT slug, name FROM projects WHERE id = ?").get(repo.project_id) as { slug: string; name: string }) : null;
  const openPrs = prs.filter((p) => p.state === "OPEN");
  const openIssues = issues.filter((i) => i.state === "OPEN");
  const base = `/repos/${repo.full_name}`;

  return (
    <>
      <PageHeader
        title={repo.name}
        badge={project ? project.name : repo.org}
        subtitle={
          <>
            {repo.description ?? "No description"}
            <div className="mt-2 flex items-center gap-3 text-[11.5px] text-faint">
              <a href={repo.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-accent">
                {repo.full_name} <ExternalLink size={11} />
              </a>
              {repo.is_private ? (
                <span className="inline-flex items-center gap-1">
                  <Lock size={11} /> private
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <Star size={11} /> {repo.stars}
              </span>
              <span>⎇ {repo.default_branch}</span>
              <span>pushed {timeAgo(repo.pushed_at)}</span>
              {project && (
                <Link href={`/projects/${project.slug}`} className="link">
                  {project.name}
                </Link>
              )}
            </div>
          </>
        }
      />

      <Tabs
        base={base}
        active={tab}
        tabs={[
          { key: "overview", label: "Overview" },
          { key: "prs", label: "Pull requests", count: openPrs.length },
          { key: "issues", label: "Issues", count: openIssues.length },
          { key: "jira", label: "Jira", count: jira.length },
          { key: "vulnerabilities", label: "Vulnerabilities", count: findings.length },
        ]}
      />

      {tab === "overview" && (
        <>
          <div className="mb-10 grid grid-cols-6 gap-3">
            <Kpi label="Open PRs" value={repo.open_prs} href={`${base}?tab=prs`} />
            <Kpi label="Awaiting review" value={repo.awaiting_review} />
            <Kpi label="Failing CI" value={repo.failing_ci} tone={repo.failing_ci ? "critical" : "good"} />
            <Kpi label="Open issues" value={repo.open_issues} href={`${base}?tab=issues`} />
            <Kpi label="Jira in flight" value={jira.filter((j) => j.column_name === "In Progress" || j.column_name === "In Review").length} href={`${base}?tab=jira`} />
            <Kpi label="Critical / High" value={`${repo.critical} / ${repo.high}`} tone={repo.critical ? "critical" : repo.high ? "serious" : "good"} href={`${base}?tab=vulnerabilities`} />
          </div>
          <div className="grid grid-cols-[1fr_340px] gap-8">
            <Section title="PR throughput" hint="last 8 weeks">
              <div className="card p-4">
                <ThroughputChart data={prThroughput({ repoId: repo.id })} />
              </div>
            </Section>
            <Section title="Stack" hint={`${repo.deps} dependencies`}>
              <div className="card p-4">
                <LanguageBar languages={JSON.parse(repo.languages ?? "[]")} />
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {(JSON.parse(repo.topics ?? "[]") as string[]).map((t) => (
                    <span key={t} className="rounded-full bg-[#f5f3ff] px-2 py-0.5 text-[11px] text-[#5b4bd6]">
                      {t}
                    </span>
                  ))}
                </div>
                <PrBreakdown prs={openPrs} />
              </div>
            </Section>
          </div>
          <Section title="Open pull requests" hint={`${openPrs.length}`} right={<Link href={`${base}?tab=prs`} className="link text-[12px]">All PRs</Link>}>
            <PrTable prs={openPrs.slice(0, 8)} />
          </Section>
          {findings.length > 0 && (
            <Section title="Top vulnerabilities" right={<Link href={`${base}?tab=vulnerabilities`} className="link text-[12px]">All findings</Link>}>
              <FindingsTable findings={findings.slice(0, 5)} showRepo={false} />
            </Section>
          )}
        </>
      )}

      {tab === "prs" && <PrTable prs={prs} />}

      {tab === "issues" &&
        (issues.length ? (
          <div className="card overflow-hidden">
            <table className="w-full text-[12.5px]">
              <tbody>
                {issues.map((i) => (
                  <tr key={i.id} className="border-b border-line last:border-0 hover:bg-[#fcfcfd]">
                    <td className="w-16 px-4 py-2.5 font-mono text-[11.5px] text-muted">#{i.number}</td>
                    <td className="px-2 py-2.5">
                      <a href={i.url} target="_blank" rel="noreferrer" className="text-ink hover:text-accent">
                        {i.title}
                      </a>
                      <span className="ml-2 inline-flex gap-1">
                        {(JSON.parse(i.labels ?? "[]") as string[]).map((l) => (
                          <span key={l} className="rounded-full border border-line px-1.5 text-[10.5px] text-muted">
                            {l}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td className="px-2 py-2.5">
                      <span className={i.state === "OPEN" ? "text-[#006c10]" : "text-faint"}>{i.state.toLowerCase()}</span>
                    </td>
                    <td className="px-2 py-2.5 text-muted">{i.assignee ?? "unassigned"}</td>
                    <td className="px-4 py-2.5 text-right text-faint">{timeAgo(i.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No issues" />
        ))}

      {tab === "jira" && (jira.length ? <Kanban issues={jira} editable={Boolean(jiraConfigFromEnv(getSetting("jira_url")))} /> : <Empty title="No Jira tickets linked">Mention a Jira key (e.g. SHOP-12) in a PR title or branch to link it.</Empty>)}

      {tab === "vulnerabilities" && <FindingsTable findings={findings} showRepo={false} page={Number(page ?? 1)} pageHref={(n) => `${base}?tab=vulnerabilities&page=${n}`} />}
    </>
  );
}

function PrBreakdown({ prs }: { prs: PrRow[] }) {
  const rows = [
    ["Draft", prs.filter((p) => p.draft).length],
    ["Review requested", prs.filter((p) => !p.draft && (!p.review_decision || p.review_decision === "REVIEW_REQUIRED")).length],
    ["Changes requested", prs.filter((p) => p.review_decision === "CHANGES_REQUESTED").length],
    ["Approved", prs.filter((p) => p.review_decision === "APPROVED").length],
  ] as const;
  return (
    <div className="mt-5 space-y-1.5 border-t border-line pt-4">
      <div className="label-xs mb-1">Open PRs by review state</div>
      {rows.map(([label, n]) => (
        <div key={label} className="flex justify-between text-[12.5px]">
          <span className="text-muted">{label}</span>
          <span className="tabular-nums text-ink">{n}</span>
        </div>
      ))}
    </div>
  );
}

function PrTable({ prs }: { prs: PrRow[] }) {
  if (!prs.length) return <Empty title="No pull requests" />;
  return (
    <div className="card overflow-hidden">
      <table className="w-full text-[12.5px]">
        <tbody>
          {prs.map((p) => (
            <tr key={p.id} className="border-b border-line last:border-0 hover:bg-[#fcfcfd]">
              <td className="w-16 px-4 py-2.5 font-mono text-[11.5px] text-muted">#{p.number}</td>
              <td className="max-w-[440px] px-2 py-2.5">
                <a href={p.url} target="_blank" rel="noreferrer" className="text-ink hover:text-accent">
                  {p.title}
                </a>
                <div className="font-mono text-[10.5px] text-faint">{p.branch}</div>
              </td>
              <td className="px-2 py-2.5">
                <PrStateChip state={p.state} draft={p.draft} review={p.review_decision} checks={p.checks_state} />
              </td>
              <td className="px-2 py-2.5">
                {p.jira_keys?.split(",").map((k) => (
                  <span key={k} className="mr-1 inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-600">
                    <GitPullRequest size={10} /> {k}
                  </span>
                ))}
              </td>
              <td className="px-2 py-2.5 text-muted">{p.author}</td>
              <td className="px-2 py-2.5 font-mono text-[11px]">
                <span className="text-[#006c10]">+{p.additions}</span> <span className="text-[#b42324]">−{p.deletions}</span>
              </td>
              <td className="px-4 py-2.5 text-right text-faint">{timeAgo(p.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
