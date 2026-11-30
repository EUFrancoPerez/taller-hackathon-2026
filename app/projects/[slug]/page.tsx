import Link from "next/link";
import { notFound } from "next/navigation";
import { Kanban as KanbanIcon, GitBranch } from "lucide-react";
import { Kpi, PageHeader, Section, timeAgo, PersonPill, GithubIcon } from "@/components/ui";
import { ThroughputChart } from "@/components/charts";
import { getProject, jiraProjects, listActivity, listJira, listRepos, llmCost, prThroughput } from "@/lib/queries";
import { ensureFreshJira } from "@/lib/agent/jira";

export default async function ProjectOverview({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await ensureFreshJira();
  const project = getProject(slug);
  if (!project) notFound();
  const repos = listRepos(project.id);
  const jira = jiraProjects(project.id);
  const tickets = listJira({ projectId: project.id });
  const people = [...new Set(tickets.map((t) => t.assignee).filter(Boolean))] as string[];
  const activity = listActivity(6, project.id);
  const cost = llmCost();
  const inFlight = tickets.filter((t) => t.column_name === "In Progress" || t.column_name === "In Review").length;

  return (
    <>
      <PageHeader
        title={project.name}
        badge="owner"
        subtitle={
          <>
            {project.description}
            <div className="mt-3 font-mono text-[11px] text-faint">⎇ {project.tech}</div>
          </>
        }
      />

      <div className="mb-10 grid grid-cols-5 gap-3">
        <Kpi label="Repositories" value={project.repos} href={`/projects/${slug}/cvs`} />
        <Kpi label="Open PRs" value={project.open_prs} href={`/projects/${slug}/cvs`} />
        <Kpi
          label="Work orders in flight"
          value={inFlight}
          hint={`${tickets.filter((t) => t.prs && t.prs !== "[]").length} linked to PRs · ${tickets.length} tickets`}
          href={`/projects/${slug}/work-orders`}
        />
        <Kpi label="Critical" value={project.critical} tone={project.critical ? "critical" : "good"} href={`/projects/${slug}/vulnerabilities`} />
        <Kpi label="High" value={project.high} tone={project.high ? "serious" : "good"} href={`/projects/${slug}/vulnerabilities`} />
      </div>

      <Section title="Knowledge" hint={`${repos.length + jira.length} sources connected`}>
        <div className="grid grid-cols-2 gap-3">
          <div className="card p-4">
            <div className="label-xs mb-2 flex items-center gap-1.5">
              <GithubIcon size={12} /> Repositories
            </div>
            <div className="space-y-1.5">
              {repos.map((r) => (
                <Link key={r.id} href={`/repos/${r.full_name}`} className="flex items-center gap-2 text-[13px] hover:text-accent">
                  <GitBranch size={13} className="text-muted" /> {r.name}
                  <span className="ml-auto text-[11px] text-faint">
                    {r.primary_language ?? "—"} · pushed {timeAgo(r.pushed_at)}
                  </span>
                </Link>
              ))}
            </div>
          </div>
          <div className="card p-4">
            <div className="label-xs mb-2 flex items-center gap-1.5">
              <KanbanIcon size={12} /> Jira projects
            </div>
            {jira.length === 0 && <div className="text-[12.5px] text-muted">No Jira project attached.</div>}
            <div className="space-y-1.5">
              {jira.map((j) => (
                <a key={j.key} href={j.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-[13px] hover:text-accent">
                  <span className="font-mono text-[11px] text-muted">{j.key}</span> {j.name}
                  <span className="ml-auto text-[11px] text-faint">
                    {j.issues} tickets {j.source === "seed" && "· demo"}
                  </span>
                </a>
              ))}
            </div>
          </div>
        </div>
      </Section>

      <div className="grid grid-cols-2 gap-8">
        <Section title="PR throughput" hint="last 8 weeks">
          <div className="card p-4">
            <ThroughputChart data={prThroughput({ projectId: project.id })} />
          </div>
        </Section>
        <Section title="Members" hint="from Jira assignees">
          <div className="flex flex-wrap gap-2 px-1">
            {people.length ? people.map((p) => <PersonPill key={p} name={p} />) : <span className="text-[12.5px] text-muted">No assignees yet.</span>}
          </div>
          <div className="mt-8 px-1">
            <div className="label-xs">Cost</div>
            <div className="mt-1 text-[30px] font-light">${cost.cost.toFixed(2)}</div>
            <div className="text-[11px] text-faint">Claude usage, workspace-wide</div>
          </div>
        </Section>
      </div>

      <Section title="Activity" hint={`${activity.length} events`}>
        <div className="grid grid-cols-2 gap-x-8 gap-y-4 px-1">
          {activity.map((a) => (
            <div key={a.id}>
              <div className="text-[13px] text-ink">
                {a.url ? (
                  <a href={a.url} target="_blank" rel="noreferrer" className="hover:text-accent">
                    {a.message}
                  </a>
                ) : (
                  a.message
                )}
              </div>
              <div className="text-[11px] text-faint">{timeAgo(a.ts)}</div>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}
