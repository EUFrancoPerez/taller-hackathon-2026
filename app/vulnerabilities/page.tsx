import Link from "next/link";
import clsx from "clsx";
import { FindingsTable } from "@/components/FindingsTable";
import { FindingActions } from "@/components/FindingActions";
import { Kpi, PageHeader, Section, SeverityBadge, timeAgo, ECOSYSTEM_LABEL, Empty } from "@/components/ui";
import { advisoryFeed, listFindings, orgStats } from "@/lib/queries";

const ECOSYSTEMS = ["npm", "Packagist", "Go", "Maven", "PyPI", "RubyGems", "crates.io"];
const SEVERITIES = ["CRITICAL", "HIGH", "MODERATE", "LOW"];

export default async function Vulnerabilities({ searchParams }: { searchParams: Promise<{ eco?: string; severity?: string; view?: string; page?: string }> }) {
  const sp = await searchParams;
  const view = sp.view ?? "findings";
  const eco = sp.eco && ECOSYSTEMS.includes(sp.eco) ? sp.eco : undefined;
  const severity = sp.severity && SEVERITIES.includes(sp.severity) ? sp.severity : undefined;
  const stats = orgStats();
  const all = listFindings();
  const findings = listFindings({ ecosystem: eco, severity });
  const feed = view === "feed" ? advisoryFeed(eco, 80) : [];
  const q = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged: Record<string, string | undefined> = { view, eco, severity, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/vulnerabilities?${p.toString()}`;
  };
  const ecoCount = (e: string) => all.filter((f) => f.ecosystem === e).length;

  return (
    <>
      <PageHeader
        title="Vulnerabilities"
        badge="Stop Vulnerabilities"
        subtitle="Current advisories for the libraries your org depends on (PHP, Node/JS, Go, Java, Python, Ruby, Rust), matched against every repository's manifests and lockfiles via OSV.dev and the GitHub Advisory Database."
      />
      <div className="mb-8 grid grid-cols-4 gap-3">
        <Kpi label="Critical" value={stats.critical} tone={stats.critical ? "critical" : "good"} href={q({ severity: "CRITICAL", view: "findings" })} />
        <Kpi label="High" value={stats.high} tone={stats.high ? "serious" : "good"} href={q({ severity: "HIGH", view: "findings" })} />
        <Kpi label="All findings" value={stats.findings} hint={`${new Set(all.map((f) => f.repo_id)).size} repos affected`} />
        <Kpi label="Remediating" value={stats.remediating} hint="issue or PR opened" tone="good" />
      </div>

      {/* filters: one row above the content */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="mr-2 flex rounded-lg border border-line p-0.5 text-[12.5px]">
          {[
            ["findings", "Affecting your repos"],
            ["feed", "Latest advisories"],
          ].map(([k, label]) => (
            <Link key={k} href={q({ view: k })} className={clsx("rounded-md px-3 py-1", view === k ? "bg-zinc-900 text-white" : "text-muted hover:text-ink")}>
              {label}
            </Link>
          ))}
        </div>
        <Link href={q({ eco: undefined })} className={clsx("rounded-full border px-2.5 py-1 text-[12px]", !eco ? "border-ink text-ink" : "border-line text-muted hover:text-ink")}>
          All ecosystems
        </Link>
        {ECOSYSTEMS.map((e) => (
          <Link key={e} href={q({ eco: e })} className={clsx("rounded-full border px-2.5 py-1 text-[12px]", eco === e ? "border-ink text-ink" : "border-line text-muted hover:text-ink")}>
            {ECOSYSTEM_LABEL[e]}
            {view === "findings" && <span className="ml-1 text-faint">{ecoCount(e)}</span>}
          </Link>
        ))}
        {view === "findings" && (
          <div className="ml-auto flex gap-1">
            {SEVERITIES.map((s) => (
              <Link key={s} href={q({ severity: severity === s ? undefined : s })} className={clsx("rounded-md", severity === s ? "ring-2 ring-zinc-900/70" : "opacity-80 hover:opacity-100")}>
                <SeverityBadge severity={s} />
              </Link>
            ))}
          </div>
        )}
      </div>

      {view === "findings" && (
        <Section title="Vulnerable dependencies" hint={`${findings.length} findings`}>
          <FindingsTable findings={findings} page={Number(sp.page ?? 1)} pageHref={(n) => q({ page: String(n) })} />
        </Section>
      )}

      {view === "feed" && (
        <Section title="Latest critical & high advisories" hint="GitHub Advisory Database · affected first · refreshed on every agent run">
          {feed.length === 0 && <Empty title="No advisories synced yet">Run the agent to pull the advisory feed.</Empty>}
          <div className="space-y-2.5">
            {feed.map((a) => (
              <div key={`${a.ghsa}-${a.package}`} className="card p-4">
                <div className="flex items-start gap-3">
                  <SeverityBadge severity={a.severity} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] text-ink">{a.summary}</div>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-[11.5px] text-muted">
                      <a href={a.url} target="_blank" rel="noreferrer" className="font-mono text-accent hover:underline">
                        {a.ghsa}
                      </a>
                      {a.cve && <span className="font-mono">{a.cve}</span>}
                      <span>
                        {ECOSYSTEM_LABEL[a.ecosystem]} · <span className="font-mono text-ink">{a.package}</span>
                      </span>
                      <span>
                        vulnerable <span className="font-mono">{a.vulnerable_range ?? "?"}</span>
                      </span>
                      <span>
                        fixed in <span className="font-mono text-[#006c10]">{a.fixed_version ?? "—"}</span>
                      </span>
                      <span>{timeAgo(a.published)}</span>
                    </div>
                  </div>
                  <span className={clsx("shrink-0 rounded-md px-2 py-0.5 text-[11.5px]", a.affected.length ? "bg-[#fdecec] text-[#b42324]" : "bg-zinc-50 text-faint")}>
                    {a.affected.length ? `${a.affected.length} repo${a.affected.length > 1 ? "s" : ""} affected` : "not affected"}
                  </span>
                </div>
                {a.affected.length > 0 && (
                  <div className="mt-3 divide-y divide-line rounded-lg border border-line">
                    {a.affected.map((r) => (
                      <div key={r.depId} className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
                        <Link href={`/repos/${r.full_name}?tab=vulnerabilities`} className="text-ink hover:text-accent">
                          {r.repo}
                        </Link>
                        <span className="font-mono text-[11px] text-muted">
                          {a.package}@{r.version}
                        </span>
                        <span className="truncate font-mono text-[10.5px] text-faint">{r.manifest}</span>
                        <div className="ml-auto">
                          {r.findingId ? (
                            <FindingActions findingId={r.findingId} repo={r.full_name} issueUrl={r.issueUrl} prUrl={r.prUrl} canPr={Boolean(a.fixed_version)} compact />
                          ) : (
                            <span className="text-[11px] text-faint">re-run agent to create finding</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
