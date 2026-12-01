import Link from "next/link";
import clsx from "clsx";
import { AlertTriangle, GitPullRequest, CircleDashed, Circle, Loader, CircleDotDashed, CircleCheck } from "lucide-react";
import { Kanban } from "./Kanban";
import { Empty, Kpi, PersonPill, PrStateChip, Section, Tabs, timeAgo } from "./ui";
import { linkedPrs, type JiraRow, type PrRow } from "@/lib/queries";
import { JiraSyncButton } from "./JiraSyncButton";
import { CreateWorkOrderButton, TrackAllButton } from "./WorkOrderButtons";
import { CircleDot } from "lucide-react";
import { getSetting } from "@/lib/db/client";
import { jiraConfigFromEnv } from "@/lib/agent/jira";

const COLUMN_ORDER = ["In Progress", "In Review", "To Do", "Backlog", "Done"];
const COLUMN_ICON: Record<string, typeof Circle> = {
  Backlog: CircleDashed,
  "To Do": Circle,
  "In Progress": Loader,
  "In Review": CircleDotDashed,
  Done: CircleCheck,
};

const isBot = (author: string) => author.endsWith("[bot]") || author === "dependabot";

interface Props {
  tickets: JiraRow[];
  openPrs: PrRow[];
  base: string;
  tab: string;
  untrackedIssues?: { id: number; number: number; title: string; url: string; labels: string; created_at: string; repo_name: string; full_name: string }[];
}

/** Jira ⇄ PR tracking: per-ticket PR status, linked work orders, and gaps on either side. */
export function WorkOrdersView({ tickets, openPrs, base, tab, untrackedIssues = [] }: Props) {
  const jiraOn = Boolean(jiraConfigFromEnv(getSetting("jira_url")));
  const inFlight = tickets.filter((t) => t.column_name === "In Progress" || t.column_name === "In Review");
  const linked = tickets.filter((t) => linkedPrs(t).length > 0);
  const stuck = inFlight.filter((t) => linkedPrs(t).length === 0);
  const orphanPrs = openPrs.filter((p) => !p.jira_keys && !isBot(p.author));
  const coverage = inFlight.length ? Math.round(((inFlight.length - stuck.length) / inFlight.length) * 100) : 100;
  const sorted = [...tickets].sort((a, b) => COLUMN_ORDER.indexOf(a.column_name) - COLUMN_ORDER.indexOf(b.column_name) || b.updated_at.localeCompare(a.updated_at));

  const tabs = [
    { key: "board", label: "Board", count: tickets.length },
    { key: "tracking", label: "Tracking", count: tickets.filter((t) => t.column_name !== "Done").length },
    { key: "links", label: "Linked to PRs", count: linked.length },
    { key: "gaps", label: "Gaps", count: orphanPrs.length + untrackedIssues.length + stuck.length },
  ];

  return (
    <>
      <div className="mb-8 grid grid-cols-5 gap-3">
        <Kpi label="Tickets" value={tickets.length} hint={`${tickets.filter((t) => t.column_name === "Done").length} done`} />
        <Kpi label="In flight" value={inFlight.length} hint="in progress or review" />
        <Kpi label="PR coverage" value={`${coverage}%`} hint="in-flight tickets with a PR" tone={coverage >= 80 ? "good" : "serious"} />
        <Kpi label="Open PRs, no ticket" value={orphanPrs.length} tone={orphanPrs.length ? "serious" : "good"} href={`${base}?tab=gaps`} />
        <Kpi label="In flight, no PR" value={stuck.length} tone={stuck.length ? "serious" : "good"} href={`${base}?tab=gaps`} />
      </div>

      <div className="relative">
        <Tabs base={base} active={tab} tabs={tabs} />
        <div className="absolute right-0 top-0">
          <JiraSyncButton lastSynced={getSetting("jira_synced_at")} configured={Boolean(jiraConfigFromEnv(getSetting("jira_url")))} />
        </div>
      </div>

      {tab === "board" && <Kanban issues={tickets} limitPerColumn={25} editable={Boolean(jiraConfigFromEnv(getSetting("jira_url")))} />}

      {(tab === "tracking" || tab === "links") && (
        <TicketTable tickets={tab === "links" ? linked : sorted.filter((t) => t.column_name !== "Done" || linkedPrs(t).length > 0)} />
      )}

      {tab === "gaps" && (
        <>
        <div className="mb-4 flex items-center justify-between">
          <div className="text-[12.5px] text-muted">
            {orphanPrs.length + untrackedIssues.length
              ? `${orphanPrs.length + untrackedIssues.length} open PRs and issues aren't tracked as Jira work orders yet.`
              : "Every open PR and issue is tracked as a work order."}
          </div>
          <TrackAllButton
            disabled={!jiraOn}
            items={[...orphanPrs.map((p) => ({ kind: "pr" as const, id: p.id })), ...untrackedIssues.map((i) => ({ kind: "issue" as const, id: i.id }))]}
          />
        </div>
        <div className="grid grid-cols-2 gap-6">
          <div>
          <Section title="Open PRs without a ticket" hint={`${orphanPrs.length}`}>
            <div className="card divide-y divide-line">
              {orphanPrs.length === 0 && <div className="px-4 py-3 text-[12.5px] text-muted">Every open PR references a ticket.</div>}
              {orphanPrs.slice(0, 50).map((p) => (
                <div key={p.id} className="flex items-start gap-3 px-4 py-2.5">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0 text-serious" aria-label="Missing ticket" />
                  <div className="min-w-0 flex-1">
                    <a href={p.url} target="_blank" rel="noreferrer" className="block truncate text-[12.5px] text-ink hover:text-accent">
                      {p.title}
                    </a>
                    <div className="text-[11px] text-muted">
                      <Link href={`/repos/${p.full_name}`} className="hover:text-accent">
                        {p.repo_name}
                      </Link>
                      #{p.number} · {p.author} · {timeAgo(p.updated_at)}
                    </div>
                  </div>
                  <PrStateChip state={p.state} draft={p.draft} review={p.review_decision} checks={p.checks_state} />
                  <CreateWorkOrderButton kind="pr" id={p.id} disabled={!jiraOn} />
                </div>
              ))}
            </div>
          </Section>
          <Section title="Open issues without a ticket" hint={`${untrackedIssues.length}`}>
            <div className="card divide-y divide-line">
              {untrackedIssues.length === 0 && <div className="px-4 py-3 text-[12.5px] text-muted">Every open issue is tracked.</div>}
              {untrackedIssues.slice(0, 50).map((i) => (
                <div key={i.id} className="flex items-start gap-3 px-4 py-2.5">
                  <CircleDot size={13} className="mt-0.5 shrink-0 text-[#0a7a1f]" aria-label="Open issue" />
                  <div className="min-w-0 flex-1">
                    <a href={i.url} target="_blank" rel="noreferrer" className="block truncate text-[12.5px] text-ink hover:text-accent">
                      {i.title}
                    </a>
                    <div className="text-[11px] text-muted">
                      <Link href={`/repos/${i.full_name}?tab=issues`} className="hover:text-accent">
                        {i.repo_name}
                      </Link>
                      #{i.number} · {(JSON.parse(i.labels ?? "[]") as string[]).join(", ") || "no labels"} · {timeAgo(i.created_at)}
                    </div>
                  </div>
                  <CreateWorkOrderButton kind="issue" id={i.id} disabled={!jiraOn} />
                </div>
              ))}
            </div>
          </Section>
          </div>
          <Section title="In progress / review with no PR" hint={`${stuck.length}`}>
            <div className="card divide-y divide-line">
              {stuck.length === 0 && <div className="px-4 py-3 text-[12.5px] text-muted">Every in-flight ticket has a PR.</div>}
              {stuck.slice(0, 50).map((t) => (
                <div key={t.key} className="flex items-start gap-3 px-4 py-2.5">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0 text-serious" aria-label="Missing PR" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] text-ink">{t.summary}</div>
                    <div className="text-[11px] text-muted">
                      <a href={t.url} target="_blank" rel="noreferrer" className="font-mono hover:text-accent">
                        {t.key}
                      </a>{" "}
                      · {t.column_name} · {t.assignee ?? "unassigned"}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Section>
        </div>
        </>
      )}
    </>
  );
}

function TicketTable({ tickets }: { tickets: JiraRow[] }) {
  if (!tickets.length) return <Empty title="No work orders here">Put the Jira key in a PR title or branch name (e.g. SHOP-12-add-cart) and re-run the agent.</Empty>;
  return (
    <div className="card overflow-hidden">
      <table className="w-full table-fixed text-[12.5px]">
        <colgroup>
          <col className="w-[38%]" />
          <col className="w-[120px]" />
          <col className="w-[170px]" />
          <col />
        </colgroup>
        <thead>
          <tr className="border-b border-line text-left">
            <th className="label-xs px-4 py-2.5 font-normal">Work order</th>
            <th className="label-xs px-3 py-2.5 font-normal">Status</th>
            <th className="label-xs px-3 py-2.5 font-normal">Owner</th>
            <th className="label-xs px-3 py-2.5 font-normal">Pull requests</th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((t) => {
            const prs = linkedPrs(t);
            const Icon = COLUMN_ICON[t.column_name] ?? Circle;
            const needsPr = (t.column_name === "In Progress" || t.column_name === "In Review") && prs.length === 0;
            return (
              <tr key={t.key} className="border-b border-line align-top last:border-0 hover:bg-[#fcfcfd]">
                <td className="px-4 py-3">
                  <a href={t.url} target="_blank" rel="noreferrer" className="font-mono text-[11px] text-muted hover:text-accent">
                    {t.key}
                  </a>
                  <div className="text-ink">{t.summary}</div>
                  <div className="mt-0.5 text-[11px] text-faint">
                    {[t.type, t.priority, t.sprint].filter(Boolean).join(" · ")} · updated {timeAgo(t.updated_at)}
                  </div>
                </td>
                <td className="px-3 py-3">
                  <span className="inline-flex items-center gap-1.5 text-zinc-700">
                    <Icon size={13} strokeWidth={1.7} className="text-zinc-500" /> {t.column_name}
                  </span>
                  {t.status !== t.column_name && <div className="text-[10.5px] text-faint">{t.status}</div>}
                </td>
                <td className="px-3 py-3">
                  <PersonPill name={t.assignee} />
                </td>
                <td className="px-3 py-3">
                  {prs.length === 0 ? (
                    <span className={clsx("text-[11.5px]", needsPr ? "inline-flex items-center gap-1 text-[#b54708]" : "text-faint")}>
                      {needsPr && <AlertTriangle size={12} aria-hidden />}
                      {needsPr ? "In flight with no PR" : "No PR yet"}
                    </span>
                  ) : (
                    <div className="space-y-1.5">
                      {prs.map((p) => (
                        <div key={p.url} className="flex flex-wrap items-center gap-2">
                          <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink hover:text-accent">
                            <GitPullRequest size={12} className="text-muted" />
                            <span className="font-mono text-[11.5px]">
                              {p.repo}#{p.number}
                            </span>
                          </a>
                          <PrStateChip state={p.state} draft={p.draft} review={p.review} checks={p.checks} />
                          <span className="text-[11px] text-faint">
                            {p.author} · {timeAgo(p.updated)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
