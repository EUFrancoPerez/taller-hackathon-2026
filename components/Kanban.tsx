"use client";

import { useEffect, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { CircleDashed, Circle, Loader, CircleDotDashed, CircleCheck, CircleDot, GitPullRequest, GripVertical, Loader2, X } from "lucide-react";
import type { JiraRow, LinkedPr } from "@/lib/queries";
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

const parsePrs = (raw: string | null): LinkedPr[] => (raw && raw !== "[]" ? (JSON.parse(raw) as LinkedPr[]) : []);

interface Toast {
  kind: "ok" | "error";
  text: string;
}

/**
 * Work Orders board. With `editable`, Jira tickets can be dragged between columns. The move is applied to the real
 * Jira workflow (status transition + sprint membership) and the card snaps back if Jira rejects it.
 */
export function Kanban({ issues, limitPerColumn = 30, editable = false }: { issues: JiraRow[]; limitPerColumn?: number; editable?: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState(issues);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => setItems(issues), [issues]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === "error" ? 9000 : 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const canDrag = (i: JiraRow) => editable && i.source === "jira" && !pending;

  async function drop(e: DragEvent, column: string) {
    e.preventDefault();
    setOverCol(null);
    const key = dragKey ?? e.dataTransfer.getData("text/plain");
    setDragKey(null);
    const card = items.find((i) => i.key === key);
    if (!card || card.column_name === column) return;
    const before = items;
    setItems(items.map((i) => (i.key === key ? { ...i, column_name: column } : i)));
    setPending(key);
    try {
      const res = await fetch("/api/jira/move", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, column }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setItems((cur) => cur.map((i) => (i.key === key ? { ...i, column_name: data.column, status: data.status, sprint: data.sprint } : i)));
      setToast({ kind: "ok", text: data.changed ? `${key} moved to "${data.status}" in Jira.${data.note ? ` ${data.note}` : ""}` : `${key}: ${data.note ?? "no change needed in Jira."}` });
      router.refresh();
    } catch (err: any) {
      setItems(before);
      setToast({ kind: "error", text: `${key} wasn't moved. ${err.message}` });
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <div className="scroll-thin -mx-2 flex gap-4 overflow-x-auto px-2 pb-3">
        {COLS.map(({ name, Icon, empty }) => {
          const colItems = items.filter((i) => i.column_name === name);
          const isOver = overCol === name && dragKey !== null;
          return (
            <div
              key={name}
              className="flex min-w-[215px] flex-1 flex-col"
              onDragOver={(e) => {
                if (!dragKey) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overCol !== name) setOverCol(name);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverCol((c) => (c === name ? null : c));
              }}
              onDrop={(e) => drop(e, name)}
            >
              <div className="mb-3 flex items-center gap-2 px-1 text-[13.5px] font-normal text-ink">
                <Icon size={15} strokeWidth={1.6} className="text-zinc-500" />
                {name}
                <span className="text-[11.5px] text-faint">{colItems.length}</span>
              </div>
              <div
                className={clsx(
                  "flex min-h-[420px] flex-1 flex-col gap-2.5 rounded-xl border border-dashed p-2 transition-colors",
                  isOver ? "border-accent bg-[#f5f3ff]" : "border-line bg-[#fcfcfd]",
                )}
              >
                {colItems.length === 0 && <div className="m-auto text-[12px] text-muted">{isOver ? "Drop to move in Jira" : empty}</div>}
                {colItems.slice(0, limitPerColumn).map((i) => (
                  <Card
                    key={i.key}
                    issue={i}
                    draggable={canDrag(i)}
                    pending={pending === i.key}
                    dragging={dragKey === i.key}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", i.key);
                      e.dataTransfer.effectAllowed = "move";
                      setDragKey(i.key);
                    }}
                    onDragEnd={() => {
                      setDragKey(null);
                      setOverCol(null);
                    }}
                  />
                ))}
                {colItems.length > limitPerColumn && <div className="py-1 text-center text-[11.5px] text-muted">+{colItems.length - limitPerColumn} more</div>}
              </div>
            </div>
          );
        })}
      </div>
      {toast && (
        <div
          role="status"
          className={clsx(
            "fixed bottom-5 left-[260px] z-50 flex max-w-[520px] items-start gap-2 rounded-xl border px-4 py-3 text-[12.5px] shadow-lg",
            toast.kind === "ok" ? "border-[#bfe5c5] bg-[#effaf1] text-[#006c10]" : "border-[#f6caca] bg-[#fdecec] text-[#b42324]",
          )}
        >
          <span className="flex-1">{toast.text}</span>
          <button onClick={() => setToast(null)} aria-label="Dismiss" className="opacity-60 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      )}
    </>
  );
}

function Card({
  issue,
  draggable,
  pending,
  dragging,
  onDragStart,
  onDragEnd,
}: {
  issue: JiraRow;
  draggable: boolean;
  pending: boolean;
  dragging: boolean;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
}) {
  const prs = parsePrs(issue.prs);
  const ghIssues: { number: number; repo: string; url: string; state: string }[] = issue.gh_issues && issue.gh_issues !== "[]" ? JSON.parse(issue.gh_issues) : [];
  return (
    <div
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={clsx(
        "group rounded-xl border border-line bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-shadow hover:shadow-md",
        draggable && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
        pending && "opacity-70",
      )}
    >
      <div className="flex items-center justify-between">
        <a href={issue.url} target="_blank" rel="noreferrer" className="font-mono text-[11px] text-zinc-500 hover:text-accent" draggable={false}>
          {issue.key}
        </a>
        {pending ? (
          <Loader2 size={14} className="animate-spin text-accent" aria-label="Updating Jira" />
        ) : draggable ? (
          <GripVertical size={14} className="text-zinc-300 group-hover:text-zinc-500" aria-hidden />
        ) : null}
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
              draggable={false}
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
      {ghIssues.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {ghIssues.map((g) => (
            <a
              key={g.url}
              href={g.url}
              target="_blank"
              rel="noreferrer"
              draggable={false}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-1.5 py-0.5 text-[11px] text-zinc-600 hover:border-accent"
            >
              <CircleDot size={11} className={g.state === "OPEN" ? "text-[#0a7a1f]" : "text-zinc-400"} />
              {g.repo}#{g.number}
              <span className="text-[10.5px] text-faint">· {g.state === "OPEN" ? "issue" : "closed"}</span>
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
