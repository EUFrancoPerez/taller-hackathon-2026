import Link from "next/link";
import clsx from "clsx";
import { Flame, Skull, ShieldCheck, CalendarClock, Server, TrendingUp } from "lucide-react";
import type { RadarItem } from "@/lib/queries";
import { FindingActions } from "./FindingActions";
import { Empty, timeAgo } from "./ui";

export function ExploitedBadge({ ransomware }: { ransomware?: number | null }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-flex items-center gap-1 rounded-md border border-[#f6caca] bg-[#fdecec] px-1.5 py-0.5 text-[11px] text-[#b42324]" title="Listed in CISA Known Exploited Vulnerabilities">
        <Flame size={11} /> Exploited in the wild
      </span>
      {ransomware ? (
        <span className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-1.5 py-0.5 text-[11px] text-white" title="Known use in ransomware campaigns (CISA)">
          <Skull size={11} /> Ransomware
        </span>
      ) : null}
    </span>
  );
}

export function EpssBadge({ score, pct }: { score: number | null; pct?: number | null }) {
  if (score === null || score === undefined) return null;
  const hot = score >= 0.1;
  return (
    <span
      className={clsx("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] tabular-nums", hot ? "border-[#fbd5c0] bg-[#fef1ea] text-[#b54708]" : "border-line text-muted")}
      title={`EPSS: ${(score * 100).toFixed(1)}% probability of exploitation in the next 30 days${pct ? ` (higher than ${(pct * 100).toFixed(1)}% of all CVEs)` : ""}`}
    >
      <TrendingUp size={11} /> EPSS {(score * 100).toFixed(score < 0.1 ? 1 : 0)}%
    </span>
  );
}

export function ThreatRadar({ items }: { items: RadarItem[] }) {
  if (!items.length) return <Empty title="No exploited vulnerabilities for these stacks yet">Threat intel syncs from CISA KEV and EPSS on every agent run and page load.</Empty>;
  return (
    <div className="space-y-2.5">
      {items.map((i) => {
        const hit = i.affected.length > 0;
        const runtime = !hit && i.platformRepos.length > 0;
        const overdue = i.due_date && i.due_date < new Date().toISOString().slice(0, 10);
        return (
          <div key={i.cve} className={clsx("card p-4", hit && "border-[#f6caca]")}>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <ExploitedBadge ransomware={i.ransomware} />
                  <EpssBadge score={i.epss} pct={i.epss_pct} />
                  {i.stack && <span className="rounded-md border border-line px-1.5 py-0.5 text-[11px] text-zinc-600">{i.stack}</span>}
                </div>
                <div className="mt-2 text-[14px] text-ink">{i.name}</div>
                <div className="mt-0.5 line-clamp-2 text-[12.5px] text-muted" title={i.description}>
                  {i.description}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted">
                  <a href={`https://nvd.nist.gov/vuln/detail/${i.cve}`} target="_blank" rel="noreferrer" className="font-mono text-accent hover:underline">
                    {i.cve}
                  </a>
                  <span>
                    {i.vendor} · {i.product}
                  </span>
                  <span>added to KEV {timeAgo(i.date_added + "T12:00:00Z")}</span>
                  <span className={clsx("inline-flex items-center gap-1", overdue && hit && "text-[#b42324]")}>
                    <CalendarClock size={11} /> CISA fix deadline {i.due_date}
                  </span>
                  {i.packages.length > 0 && (
                    <span className="font-mono">
                      {[...new Set(i.packages.map((p) => p.package))].slice(0, 3).join(", ")}
                      {new Set(i.packages.map((p) => p.package)).size > 3 ? " …" : ""}
                    </span>
                  )}
                </div>
              </div>
              <span
                className={clsx(
                  "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11.5px]",
                  hit ? "bg-[#fdecec] text-[#b42324]" : runtime ? "bg-[#fef1ea] text-[#b54708]" : "bg-[#effaf1] text-[#006c10]",
                )}
              >
                {hit ? (
                  `${new Set(i.affected.map((a) => a.repo)).size} repo${new Set(i.affected.map((a) => a.repo)).size > 1 ? "s" : ""} affected`
                ) : runtime ? (
                  <>
                    <Server size={12} /> Check {i.stack} runtime
                  </>
                ) : (
                  <>
                    <ShieldCheck size={12} /> {i.kind === "package" ? "Not affected" : "Not detected in your repos"}
                  </>
                )}
              </span>
            </div>

            {hit && (
              <div className="mt-3 divide-y divide-line rounded-lg border border-line">
                {i.affected.map((a) => (
                  <div key={a.depId} className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
                    <Link href={`/repos/${a.full_name}?tab=vulnerabilities`} className="text-ink hover:text-accent">
                      {a.repo}
                    </Link>
                    <span className="font-mono text-[11px] text-muted">
                      {a.package}@{a.version}
                    </span>
                    {a.fixed && (
                      <span className="font-mono text-[11px] text-[#006c10]">
                        fixed in {a.fixed}
                      </span>
                    )}
                    <span className="truncate font-mono text-[10.5px] text-faint">{a.manifest}</span>
                    <div className="ml-auto">
                      {a.findingId ? (
                        <FindingActions findingId={a.findingId} repo={a.full_name} issueUrl={a.issueUrl} prUrl={a.prUrl} canPr={Boolean(a.fixed)} compact />
                      ) : (
                        <span className="text-[11px] text-faint">re-run agent to create finding</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {runtime && (
              <div className="mt-3 rounded-lg border border-line px-3 py-2 text-[12px] text-zinc-600">
                This is a vulnerability in the {i.stack} runtime itself, so no package manifest lists it. Verify the runtime version of:{" "}
                {i.platformRepos.map((r, idx) => (
                  <span key={r.full_name}>
                    {idx > 0 && ", "}
                    <Link href={`/repos/${r.full_name}`} className="link">
                      {r.repo}
                    </Link>
                  </span>
                ))}
                . CISA: <span className="text-muted">{i.required_action}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
