"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { GithubIcon } from "./ui";
import { Play, Loader2, CheckCircle2, Circle, XCircle, Bot } from "lucide-react";

const PHASES = [
  { key: "repos", label: "Repositories, PRs & issues" },
  { key: "manifests", label: "Dependency manifests" },
  { key: "jira", label: "Jira projects & tickets" },
  { key: "work-orders", label: "Link work orders" },
  { key: "vulnerabilities", label: "Match vulnerabilities (OSV)" },
  { key: "advisories", label: "Advisory feed" },
  { key: "threat-intel", label: "Threat intel (CISA KEV + EPSS)" },
  { key: "grouping", label: "Project & Tech grouping" },
];

interface Run {
  id: number;
  org: string;
  status: string;
  phase: string;
  started_at: string;
  finished_at: string | null;
  stats: string | null;
  error: string | null;
}
interface Log {
  id: number;
  ts: string;
  level: string;
  phase: string;
  message: string;
}

export function AgentConsole({ defaultOrg, defaultJira, jiraConfigured, claudeConfigured, lastRun }: { defaultOrg: string; defaultJira: string; jiraConfigured: boolean; claudeConfigured: boolean; lastRun: Run | null }) {
  const router = useRouter();
  const [org, setOrg] = useState(defaultOrg);
  const [jira, setJira] = useState(defaultJira);
  const [run, setRun] = useState<Run | null>(lastRun);
  const [logs, setLogs] = useState<Log[]>([]);
  const [error, setError] = useState<string | null>(null);
  const lastLog = useRef(0);
  const logBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!run) return;
    let stop = false;
    lastLog.current = 0;
    setLogs([]);
    const tick = async () => {
      const res = await fetch(`/api/crawl/${run.id}?after=${lastLog.current}`);
      if (!res.ok || stop) return;
      const data = (await res.json()) as { run: Run; logs: Log[] };
      if (data.logs.length) {
        lastLog.current = data.logs[data.logs.length - 1].id;
        setLogs((l) => [...l, ...data.logs]);
      }
      setRun(data.run);
      if (data.run.status === "running") setTimeout(tick, 900);
      else router.refresh();
    };
    tick();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.id]);

  useEffect(() => {
    logBox.current?.scrollTo({ top: logBox.current.scrollHeight });
  }, [logs]);

  async function start() {
    setError(null);
    const res = await fetch("/api/crawl", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ org, jiraUrl: jira }) });
    const data = await res.json();
    if (!res.ok) return setError(data.error);
    setRun({ id: data.runId, org, status: "running", phase: "repos", started_at: new Date().toISOString(), finished_at: null, stats: null, error: null });
  }

  const running = run?.status === "running";
  const phaseIdx = run ? PHASES.findIndex((p) => p.key === run.phase) : -1;
  const stats = run?.stats ? (JSON.parse(run.stats) as Record<string, number | string>) : null;

  return (
    <div className="grid grid-cols-[360px_1fr] gap-6">
      <div className="space-y-4">
        <div className="card p-5">
          <div className="mb-4 flex items-center gap-2 text-[14px] font-normal">
            <Bot size={16} className="text-accent" /> Connect sources
          </div>
          <label className="label-xs mb-1.5 block">GitHub organization</label>
          <div className="relative mb-4">
            <GithubIcon size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input pl-8" value={org} onChange={(e) => setOrg(e.target.value)} placeholder="acme-inc" />
          </div>
          <label className="label-xs mb-1.5 block">Jira URL</label>
          <input className="input mb-1.5" value={jira} onChange={(e) => setJira(e.target.value)} placeholder="https://acme.atlassian.net" />
          <div className="mb-5 text-[11.5px] text-muted">
            {jiraConfigured ? "Jira credentials found in .env.local." : "No JIRA_EMAIL / JIRA_API_TOKEN set, so the agent seeds realistic demo tickets."}
          </div>
          <button className="btn-primary w-full justify-center" onClick={start} disabled={running || !org.trim()}>
            {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            {running ? "Agent running…" : "Run agent"}
          </button>
          {error && <div className="mt-3 text-[12px] text-critical">{error}</div>}
        </div>

        <div className="card p-5">
          <div className="label-xs mb-3">Pipeline</div>
          <ol className="space-y-2.5">
            {PHASES.map((p, i) => {
              const state = !run ? "idle" : run.status === "done" || i < phaseIdx ? "done" : i === phaseIdx ? (run.status === "failed" ? "failed" : "active") : "idle";
              return (
                <li key={p.key} className="flex items-center gap-2.5 text-[13px]">
                  {state === "done" ? (
                    <CheckCircle2 size={15} className="text-good" />
                  ) : state === "active" ? (
                    <Loader2 size={15} className="animate-spin text-accent" />
                  ) : state === "failed" ? (
                    <XCircle size={15} className="text-critical" />
                  ) : (
                    <Circle size={15} className="text-zinc-300" />
                  )}
                  <span className={clsx(state === "idle" ? "text-muted" : "text-ink")}>{p.label}</span>
                </li>
              );
            })}
          </ol>
          <div className="mt-4 border-t border-line pt-3 text-[11.5px] text-muted">
            Claude: {claudeConfigured ? "connected (grouping, PR/issue drafts, chat)" : "not configured, so heuristics and templates are used"}
          </div>
        </div>
      </div>

      <div className="space-y-4">
        {stats && (
          <div className="grid grid-cols-4 gap-3">
            {[
              ["Repos", stats.repos],
              ["Pull requests", stats.pullRequests],
              ["Dependencies", stats.dependencies],
              ["Exploited in the wild", stats.exploited],
              ["Issues", stats.issues],
              ["Jira tickets", stats.jiraIssues],
              ["Work-order links", stats.workOrderLinks],
              ["Projects", stats.projects],
            ].map(([k, v]) => (
              <div key={k} className="card px-4 py-3">
                <div className="label-xs">{k}</div>
                <div className="mt-1 text-[22px] font-light tabular-nums">{v ?? "—"}</div>
              </div>
            ))}
          </div>
        )}
        <div className="card overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-[12.5px]">
            <span className="font-normal">Agent log</span>
            {run && (
              <span className="text-muted">
                run #{run.id} · {run.org} · <span className={clsx(run.status === "failed" ? "text-critical" : run.status === "done" ? "text-[#006c10]" : "text-accent")}>{run.status}</span>
              </span>
            )}
          </div>
          <div ref={logBox} className="scroll-thin h-[460px] overflow-y-auto bg-[#fcfcfd] px-4 py-3 font-mono text-[11.5px] leading-relaxed">
            {!run && <div className="text-muted">Enter a GitHub organization and run the agent. It crawls every repository, its PRs, issues and dependency manifests, plus Jira, then matches dependencies against OSV.dev.</div>}
            {logs.map((l) => (
              <div key={l.id} className={clsx(l.level === "error" ? "text-critical" : l.level === "warn" ? "text-[#b54708]" : "text-zinc-600")}>
                <span className="text-faint">{new Date(l.ts).toLocaleTimeString()}</span> <span className="text-accent">[{l.phase}]</span> {l.message}
              </div>
            ))}
            {run?.error && <div className="text-critical">✗ {run.error}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
