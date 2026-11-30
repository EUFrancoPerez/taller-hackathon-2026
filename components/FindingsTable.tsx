import Link from "next/link";
import type { FindingRow } from "@/lib/queries";
import { FindingActions } from "./FindingActions";
import { FindingStatus, SeverityBadge, ECOSYSTEM_LABEL, Empty } from "./ui";
import { EpssBadge } from "./ThreatRadar";
import { Flame, Skull } from "lucide-react";

interface Props {
  findings: FindingRow[];
  showRepo?: boolean;
  /** rows per page; pagination links use `?page=` on `pageHref` */
  pageSize?: number;
  page?: number;
  pageHref?: (page: number) => string;
}

export function FindingsTable({ findings, showRepo = true, pageSize = 100, page = 1, pageHref }: Props) {
  if (!findings.length) return <Empty title="No vulnerable dependencies found">Every indexed dependency is clear of known advisories, or the agent hasn&apos;t scanned yet.</Empty>;
  const pages = Math.max(1, Math.ceil(findings.length / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const rows = findings.slice((current - 1) * pageSize, current * pageSize);
  return (
    <>
      <div className="card overflow-x-auto">
        <table className="w-full table-fixed text-[12.5px]">
          <colgroup>
            <col className="w-[118px]" />
            <col />
            <col className="w-[200px]" />
            {showRepo && <col className="w-[170px]" />}
            <col className="w-[118px]" />
            <col className="w-[150px]" />
          </colgroup>
          <thead>
            <tr className="border-b border-line text-left">
              <th className="label-xs px-4 py-2.5 font-normal">Severity</th>
              <th className="label-xs px-3 py-2.5 font-normal">Advisory</th>
              <th className="label-xs px-3 py-2.5 font-normal">Package → fix</th>
              {showRepo && <th className="label-xs px-3 py-2.5 font-normal">Repository</th>}
              <th className="label-xs px-3 py-2.5 font-normal">Status</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id} className="border-b border-line align-top last:border-0 hover:bg-[#fcfcfd]">
                <td className="px-4 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <SeverityBadge severity={f.severity} />
                    {f.kev_added && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#f6caca] bg-[#fdecec] px-1.5 py-0.5 text-[10.5px] text-[#b42324]" title={`CISA KEV since ${f.kev_added}, fix due ${f.kev_due}`}>
                        <Flame size={10} /> Exploited
                      </span>
                    )}
                    {f.ransomware ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-1.5 py-0.5 text-[10.5px] text-white">
                        <Skull size={10} /> Ransomware
                      </span>
                    ) : null}
                    <EpssBadge score={f.epss} pct={f.epss_pct} />
                  </div>
                </td>
                <td className="px-3 py-3">
                  <a href={f.url} target="_blank" rel="noreferrer" className="font-mono text-[11.5px] text-accent hover:underline">
                    {f.vuln_id}
                  </a>
                  {f.cve && <span className="ml-1.5 font-mono text-[11px] text-muted">{f.cve}</span>}
                  <div className="mt-0.5 line-clamp-2 text-ink" title={f.summary}>
                    {f.summary}
                  </div>
                </td>
                <td className="px-3 py-3">
                  <div className="truncate font-mono text-[12px] text-ink" title={f.package}>
                    {f.package}
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted">
                    {f.version} → {f.fixed_version ? <span className="text-[#006c10]">{f.fixed_version}</span> : <span className="text-faint">no fix</span>}
                  </div>
                  <div className="text-[10.5px] text-faint">
                    {ECOSYSTEM_LABEL[f.ecosystem] ?? f.ecosystem} · {f.direct ? "direct" : "transitive"}
                  </div>
                </td>
                {showRepo && (
                  <td className="px-3 py-3">
                    <Link href={`/repos/${f.full_name}?tab=vulnerabilities`} className="block truncate text-ink hover:text-accent">
                      {f.repo_name}
                    </Link>
                    <div className="truncate font-mono text-[10.5px] text-faint" title={f.manifest_path}>
                      {f.manifest_path}
                    </div>
                  </td>
                )}
                <td className="px-3 py-3">
                  <FindingStatus status={f.status} />
                </td>
                <td className="px-4 py-3">
                  <FindingActions findingId={f.id} repo={f.full_name} issueUrl={f.issue_url} prUrl={f.pr_url} canPr={Boolean(f.fixed_version)} compact />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-3 flex items-center gap-2 text-[12px] text-muted">
          <span>
            {(current - 1) * pageSize + 1}–{Math.min(current * pageSize, findings.length)} of {findings.length}
          </span>
          {pageHref ? (
            <span className="ml-auto flex gap-1">
              {current > 1 && (
                <Link href={pageHref(current - 1)} className="btn-ghost">
                  Previous
                </Link>
              )}
              {current < pages && (
                <Link href={pageHref(current + 1)} className="btn-ghost">
                  Next
                </Link>
              )}
            </span>
          ) : (
            <span className="ml-auto">Use the filters to narrow the list.</span>
          )}
        </div>
      )}
    </>
  );
}
