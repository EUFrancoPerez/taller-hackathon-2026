import { CircleDashed, Circle, Loader, CircleDotDashed, CircleCheck, GitPullRequest, MoreVertical } from "lucide-react";
import { linkedPrs, type JiraRow } from "@/lib/queries";
import { ChecksIcon, PersonPill } from "./ui";

const COLS = [
  { name: "Backlog", Icon: CircleDashed, empty: "Nothing sent to execution yet" },
  { name: "To Do", Icon: Circle, empty: "Nothing to do" },
  { name: "In Progress", Icon: Loader, empty: "Nothing in progress" },
  { name: "In Review", Icon: CircleDotDashed, empty: "Nothing in review" },
  { name: "Done", Icon: CircleCheck, empty: "Nothing done" },
];

function prLabel(p: { state: string; draft: number; review: string | null }) {
  if (p.state === "MERGED") return "merged";
  if (p.state === "CLOSED") return "closed";
  if (p.draft) return "draft";
  if (p.review === "APPROVED") return "approved";
  if (p.review === "CHANGES_REQUESTED") return "changes requested";
  return "in review";
}

const PRIORITY_DOT: Record<string, string> = { Highest: "#dc3c3d", High: "#f18a59", Medium: "#fbb315", Low: "#c4c4cc", Lowest: "#e4e4e7" };

export function Kanban({ issues, limitPerColumn = 30 }: { issues: JiraRow[]; limitPerColumn?: number }) {
  return (
    <div className="scroll-thin -mx-2 flex gap-4 overflow-x-auto px-2 pb-3">
      {COLS.map(({ name, Icon, empty }) => {
        const items = issues.filter((i) => i.column_name === name);
        return (
          <div key={name} className="flex min-w-[215px] flex-1 flex-col">
            <div className="mb-3 flex items-center gap-2 px-1 text-[13.5px] font-normal text-ink">
              <Icon size={15} strokeWidth={1.6} className="text-zinc-500" />
              {name}
              <span className="text-[11.5px] text-faint">{items.length}</span>
            </div>
            <div className="flex min-h-[420px] flex-1 flex-col gap-2.5 rounded-xl border border-dashed border-line bg-[#fcfcfd] p-2">
              {items.length === 0 && <div className="m-auto text-[12px] text-muted">{empty}</div>}
              {items.slice(0, limitPerColumn).map((i) => (
                <Card key={i.key} issue={i} />
              ))}
              {items.length > limitPerColumn && <div className="py-1 text-center text-[11.5px] text-muted">+{items.length - limitPerColumn} more</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Card({ issue }: { issue: JiraRow }) {
  const prs = linkedPrs(issue);
  return (
    <div className="rounded-xl border border-line bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-shadow hover:shadow-md">
      <div className="flex items-center justify-between">
        <a href={issue.url} target="_blank" rel="noreferrer" className="font-mono text-[11px] text-zinc-500 hover:text-accent">
          {issue.key}
        </a>
        <MoreVertical size={14} className="text-zinc-400" />
      </div>
      <div className="mt-2 text-[13.5px] font-normal leading-snug text-ink">{issue.summary}</div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
        {issue.priority && (
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: PRIORITY_DOT[issue.priority] ?? "#c4c4cc" }} />
            {issue.priority}
          </span>
        )}
        {issue.type && <span>· {issue.type}</span>}
        {issue.sprint && <span>· {issue.sprint}</span>}
      </div>
      {prs.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {prs.map((p) => (
            <a
              key={p.url}
              href={p.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-[#dcd7fb] bg-[#f5f3ff] px-1.5 py-0.5 text-[11px] text-[#5b4bd6] hover:border-accent"
            >
              <GitPullRequest size={11} />
              {p.repo}#{p.number}
              <span className="text-[10.5px] text-[#8b80e8]">· {prLabel(p)}</span>
              {p.state === "OPEN" && p.checks && <ChecksIcon state={p.checks} />}
            </a>
          ))}
        </div>
      )}
      <div className="mt-3 flex justify-end">
        <PersonPill name={issue.assignee} />
      </div>
    </div>
  );
}
