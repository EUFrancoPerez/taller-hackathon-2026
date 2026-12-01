"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CircleDot, GitPullRequestArrow, Loader2, X, ExternalLink, Sparkles, Eye, Pencil } from "lucide-react";
import { Markdown } from "./Markdown";

type Preview =
  | { kind: "issue"; title: string; body: string }
  | {
      kind: "pr";
      title: string;
      body: string;
      path: string;
      diff: string;
      branch: string;
      lockfileHint?: string;
      version: string;
      resolves: { vuln_id: string; cve: string | null }[];
      remaining: { vuln_id: string; cve: string | null; fixed_version: string | null }[];
    }
  | { kind: "unsupported"; reason: string };

interface Props {
  findingId: number;
  repo: string;
  issueUrl: string | null;
  prUrl: string | null;
  canPr: boolean;
  compact?: boolean;
}

export function FindingActions({ findingId, repo, issueUrl, prUrl, canPr, compact }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<"issue" | "pr" | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [workOrder, setWorkOrder] = useState(true);
  const [woInfo, setWoInfo] = useState<{ project: string | null; existing: string | null } | null>(null);
  const [doneWo, setDoneWo] = useState<{ key?: string; error?: string } | null>(null);

  async function openModal(kind: "issue" | "pr") {
    setMode(kind);
    setPreview(null);
    setError(null);
    setDone(null);
    setEdit(false);
    setLoading(true);
    try {
      const res = await fetch(`/api/findings/${findingId}/${kind}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setPreview(data);
      setWoInfo(data.workOrder ?? null);
      if (data.kind !== "unsupported") {
        setTitle(data.title);
        setBody(data.body);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function submit() {
    if (!mode) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/findings/${findingId}/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, body, workOrder: Boolean(woInfo?.project) && workOrder }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setDone(data.url);
      setDoneWo({ key: data.workOrder, error: data.workOrderError });
      router.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="flex items-center justify-end gap-1.5">
        {issueUrl ? (
          <a href={issueUrl} target="_blank" rel="noreferrer" className="btn-ghost text-[#5b4bd6]">
            <CircleDot size={13} /> Issue <ExternalLink size={11} />
          </a>
        ) : (
          <button className="btn-ghost" onClick={() => openModal("issue")}>
            <CircleDot size={13} /> {compact ? "Issue" : "Open issue"}
          </button>
        )}
        {prUrl ? (
          <a href={prUrl} target="_blank" rel="noreferrer" className="btn-ghost text-[#006c10]">
            <GitPullRequestArrow size={13} /> PR <ExternalLink size={11} />
          </a>
        ) : (
          <button className="btn-primary py-[6px] text-[12.5px]" onClick={() => openModal("pr")} disabled={!canPr} title={canPr ? "" : "No patched version published yet"}>
            <GitPullRequestArrow size={13} /> {compact ? "PR" : "Open PR"}
          </button>
        )}
      </div>

      {mode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/20 p-6 backdrop-blur-[2px]" onClick={() => !submitting && setMode(null)}>
          <div className="card flex max-h-[88vh] w-full max-w-[760px] flex-col overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
              {mode === "issue" ? <CircleDot size={16} /> : <GitPullRequestArrow size={16} />}
              <span className="text-[14px] font-normal">{mode === "issue" ? "Open issue" : "Open pull request"}</span>
              <span className="text-[12px] text-muted">in {repo}</span>
              <button className="ml-auto text-muted hover:text-ink" onClick={() => setMode(null)} disabled={submitting} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <div className="scroll-thin flex-1 overflow-y-auto px-5 py-4">
              {loading && (
                <div className="flex items-center gap-2 py-10 text-[13px] text-muted">
                  <Loader2 size={15} className="animate-spin" />
                  <Sparkles size={14} className="text-accent" /> Claude is drafting the {mode === "issue" ? "issue" : "pull request"}…
                </div>
              )}
              {error && <div className="mb-3 rounded-lg border border-[#f6caca] bg-[#fdecec] px-3 py-2 text-[12.5px] text-[#b42324]">{error}</div>}
              {done && (
                <div className="rounded-lg border border-[#bfe5c5] bg-[#effaf1] px-4 py-3 text-[13px] text-[#006c10]">
                  {mode === "issue" ? "Issue" : "Pull request"} created:{" "}
                  <a href={done} target="_blank" rel="noreferrer" className="underline">
                    {done}
                  </a>
                  {doneWo?.key && (
                    <div className="mt-1">
                      Tracked as Jira work order <span className="font-mono font-medium">{doneWo.key}</span>, now on the Work Orders board.
                    </div>
                  )}
                  {doneWo?.error && <div className="mt-1 text-[#b54708]">Jira work order not created: {doneWo.error}</div>}
                </div>
              )}
              {preview?.kind === "unsupported" && <div className="rounded-lg border border-line bg-zinc-50 px-4 py-3 text-[13px] text-zinc-600">{preview.reason}</div>}
              {preview && preview.kind !== "unsupported" && !done && (
                <div className="space-y-4">
                  <div>
                    <div className="label-xs mb-1.5">Title</div>
                    <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
                  </div>
                  {preview.kind === "pr" && (
                    <div>
                      <div className="label-xs mb-1.5 flex items-center gap-2">
                        Change · <span className="font-mono normal-case tracking-normal text-zinc-600">{preview.path}</span> → branch{" "}
                        <span className="font-mono normal-case tracking-normal text-zinc-600">{preview.branch}</span>
                      </div>
                      <pre className="overflow-x-auto rounded-lg border border-line bg-zinc-50 p-3 font-mono text-[11.5px] leading-relaxed">
                        {preview.diff.split("\n").map((l, i) => (
                          <div key={i} className={l.startsWith("+") ? "bg-[#effaf1] text-[#006c10]" : l.startsWith("-") ? "bg-[#fdecec] text-[#b42324]" : "text-zinc-500"}>
                            {l}
                          </div>
                        ))}
                      </pre>
                      {preview.lockfileHint && (
                        <div className="mt-1.5 text-[11.5px] text-muted">
                          Lockfile isn&apos;t regenerated by Chiron. The PR asks reviewers to run <code className="font-mono">{preview.lockfileHint}</code>.
                        </div>
                      )}
                      <div className="mt-3 rounded-lg border border-[#bfe5c5] bg-[#effaf1] px-3 py-2 text-[12px] text-[#006c10]">
                        Upgrading to <span className="font-mono">{preview.version}</span> resolves{" "}
                        <strong className="font-medium">
                          {preview.resolves.length} advisor{preview.resolves.length === 1 ? "y" : "ies"}
                        </strong>
                        :{" "}
                        <span className="font-mono text-[11px]">{preview.resolves.map((r) => r.cve ?? r.vuln_id).join(", ")}</span>
                      </div>
                      {preview.remaining.length > 0 && (
                        <div className="mt-1.5 text-[11.5px] text-muted">
                          {preview.remaining.length} more need a newer major version:{" "}
                          <span className="font-mono">{preview.remaining.map((r) => `${r.cve ?? r.vuln_id} (${r.fixed_version ?? "no fix"})`).join(", ")}</span>
                        </div>
                      )}
                    </div>
                  )}
                  <div>
                    <div className="label-xs mb-1.5 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5">
                        Body <Sparkles size={11} className="text-accent" /> <span className="normal-case tracking-normal text-faint">drafted by Claude, review before posting</span>
                      </span>
                      <button className="inline-flex items-center gap-1 normal-case tracking-normal text-accent" onClick={() => setEdit(!edit)}>
                        {edit ? <Eye size={12} /> : <Pencil size={12} />} {edit ? "Preview" : "Edit"}
                      </button>
                    </div>
                    {edit ? (
                      <textarea className="input min-h-[260px] font-mono text-[12px]" value={body} onChange={(e) => setBody(e.target.value)} />
                    ) : (
                      <div className="prose-chiron rounded-lg border border-line px-4 py-3 text-[13px] leading-relaxed">
                        <Markdown text={body} />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
              <span className="mr-auto flex flex-col gap-1 text-[11.5px] text-muted">
                <span>{mode === "pr" ? "Creates a branch, commits the manifest change and opens a draft PR on GitHub." : "Posts a public issue on GitHub."}</span>
                {!done && woInfo?.project && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink">
                    <input type="checkbox" checked={workOrder} onChange={(e) => setWorkOrder(e.target.checked)} className="accent-[#6d5ce8]" />
                    {woInfo.existing ? (
                      <>
                        Link to Jira work order <span className="font-mono">{woInfo.existing}</span> and move it to {mode === "pr" ? "In Progress" : "To Do"}
                      </>
                    ) : (
                      <>
                        Create a Jira work order in <span className="font-mono">{woInfo.project}</span> (key added to the title)
                      </>
                    )}
                  </label>
                )}
              </span>
              <button className="btn-ghost" onClick={() => setMode(null)} disabled={submitting}>
                {done ? "Close" : "Cancel"}
              </button>
              {!done && preview && preview.kind !== "unsupported" && (
                <button className="btn-primary" onClick={submit} disabled={submitting || !title.trim()}>
                  {submitting && <Loader2 size={13} className="animate-spin" />}
                  {mode === "issue" ? "Create issue" : "Create pull request"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
