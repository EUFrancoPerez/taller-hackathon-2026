import Link from "next/link";
import { ArrowRight, Bot, Kanban as KanbanIcon } from "lucide-react";
import { Empty, Kpi, PageHeader, ProjectAvatar, Section, timeAgo, ECOSYSTEM_LABEL, GithubIcon } from "@/components/ui";
import { SeverityByEcosystemChart, ThroughputChart } from "@/components/charts";
import { getJiraUrl, getOrg, latestRun, listActivity, listProjects, llmCost, orgStats, prThroughput, severityByEcosystem } from "@/lib/queries";

export default function Home() {
  const org = getOrg();
  const run = latestRun();
  if (!org || !run) {
    return (
      <>
        <PageHeader
          title="Connect Work Orders with every CVS repo & Jira board"
          subtitle="Chiron's CVS agent crawls a GitHub organization and Jira, tracks every repository, PR, issue and ticket in one place, and flags vulnerable dependencies with one-click remediation."
        />
        <div className="card flex items-center justify-between px-6 py-6">
          <div>
            <div className="text-[14px] text-ink">No sources connected yet</div>
            <div className="mt-1 text-[12.5px] text-muted">Point the agent at a GitHub org (and optionally Jira) to build the graph.</div>
          </div>
          <Link href="/agent" className="btn-primary">
            <Bot size={14} /> Run the agent
          </Link>
        </div>
      </>
    );
  }

  const stats = orgStats();
  const projects = listProjects();
  const sev = severityByEcosystem().map((r) => ({ ...r, ecosystem: ECOSYSTEM_LABEL[r.ecosystem] ?? r.ecosystem }));
  const cost = llmCost();
  const activity = listActivity(8);

  return (
    <>
      <PageHeader
        title={org}
        badge="organization"
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <GithubIcon size={13} /> github.com/{org}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <KanbanIcon size={13} /> {getJiraUrl() ?? "Jira: demo data"}
            </span>
            <span>
              Last crawl {timeAgo(run.finished_at ?? run.started_at)} · {run.status}
            </span>
          </span>
        }
        right={
          <Link href="/agent" className="btn-ghost">
            <Bot size={13} /> Re-run agent
          </Link>
        }
      />

      <div className="mb-10 grid grid-cols-6 gap-3">
        <Kpi label="Repositories" value={stats.repos} hint={`${stats.deps} dependencies indexed`} />
        <Kpi label="Open PRs" value={stats.openPrs} href="/work-orders" />
        <Kpi label="Open issues" value={stats.openIssues} />
        <Kpi label="Jira in flight" value={stats.jiraInProgress} hint={`${stats.workOrders} linked to PRs`} href="/work-orders" />
        <Kpi label="Critical findings" value={stats.critical} tone={stats.critical ? "critical" : "good"} hint={`${stats.high} high`} href="/vulnerabilities?severity=CRITICAL" />
        <Kpi label="Remediating" value={stats.remediating} hint={`of ${stats.findings} findings`} tone="good" href="/vulnerabilities" />
      </div>

      <Section title="Project & Tech" hint={`${projects.length} projects`}>
        <div className="grid grid-cols-3 gap-3">
          {projects.map((p) => (
            <Link key={p.slug} href={`/projects/${p.slug}`} className="card group p-4 transition-colors hover:border-zinc-300">
              <div className="flex items-center gap-2.5">
                <ProjectAvatar name={p.name} color={p.color} size={24} />
                <div className="min-w-0">
                  <div className="truncate text-[14px] text-ink">{p.name}</div>
                  <div className="truncate text-[11.5px] text-muted">{p.tech}</div>
                </div>
                <ArrowRight size={14} className="ml-auto text-faint opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
              <div className="mt-3 line-clamp-2 min-h-[34px] text-[12px] text-muted">{p.description}</div>
              <div className="mt-3 flex gap-4 border-t border-line pt-3 text-[11.5px] text-muted">
                <span>
                  <span className="text-ink tabular-nums">{p.repos}</span> repos
                </span>
                <span>
                  <span className="text-ink tabular-nums">{p.open_prs}</span> open PRs
                </span>
                <span className={p.critical ? "text-[#b42324]" : ""}>
                  <span className="tabular-nums">{p.critical}</span> critical
                </span>
                <span>
                  <span className="text-ink tabular-nums">{p.high}</span> high
                </span>
              </div>
            </Link>
          ))}
        </div>
      </Section>

      <div className="grid grid-cols-2 gap-8">
        <Section title="Vulnerable dependencies by ecosystem" hint="open findings">
          <div className="card p-4">{sev.length ? <SeverityByEcosystemChart data={sev} /> : <div className="text-[12.5px] text-muted">No vulnerable dependencies found.</div>}</div>
        </Section>
        <Section title="PR throughput" hint="last 8 weeks, all repos">
          <div className="card p-4">
            <ThroughputChart data={prThroughput({})} />
          </div>
        </Section>
      </div>

      <div className="grid grid-cols-[1fr_320px] gap-8">
        <Section title="Activity" hint={`${activity.length} events`}>
          {activity.length ? (
            <div className="grid grid-cols-2 gap-x-8 gap-y-4 px-1">
              {activity.map((a) => (
                <div key={a.id}>
                  <div className="text-[13px] text-ink">{a.url ? <a href={a.url} target="_blank" rel="noreferrer" className="hover:text-accent">{a.message}</a> : a.message}</div>
                  <div className="text-[11px] text-faint">{timeAgo(a.ts)}</div>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="No activity yet" />
          )}
        </Section>
        <Section title="Cost" hint="Claude usage">
          <div className="px-1">
            <div className="text-[34px] font-light tracking-tight">${cost.cost.toFixed(2)}</div>
            <div className="text-[11px] text-faint">this workspace</div>
            <div className="mt-6 flex justify-between text-[11px] text-faint">
              <span>Tokens in · out</span>
              <span className="text-accent tabular-nums">
                {cost.input.toLocaleString("en-US")} · {cost.output.toLocaleString("en-US")}
              </span>
            </div>
          </div>
        </Section>
      </div>
    </>
  );
}
