import { gh } from "../github";
import { db } from "../db/client";

/** GitHub advisory ecosystem → OSV ecosystem name used everywhere else in Chiron. */
export const GH_ECOSYSTEMS: Record<string, { osv: string; label: string }> = {
  npm: { osv: "npm", label: "Node / JavaScript" },
  composer: { osv: "Packagist", label: "PHP" },
  go: { osv: "Go", label: "Go" },
  maven: { osv: "Maven", label: "Java" },
  pip: { osv: "PyPI", label: "Python" },
  rubygems: { osv: "RubyGems", label: "Ruby" },
  rust: { osv: "crates.io", label: "Rust" },
};

/** Pulls the most recent critical + high advisories for each ecosystem into the global feed. */
export async function syncAdvisoryFeed(log: (m: string) => void, perEcosystem = 20): Promise<number> {
  const upsert = db.prepare(`
    INSERT INTO advisories (ghsa, cve, summary, severity, ecosystem, package, vulnerable_range, fixed_version, published, url)
    VALUES (@ghsa, @cve, @summary, @severity, @ecosystem, @package, @vulnerable_range, @fixed_version, @published, @url)
    ON CONFLICT(ghsa, ecosystem, package) DO UPDATE SET
      summary = excluded.summary, severity = excluded.severity, vulnerable_range = excluded.vulnerable_range,
      fixed_version = excluded.fixed_version, published = excluded.published`);
  let count = 0;
  for (const [ghEco, meta] of Object.entries(GH_ECOSYSTEMS)) {
    for (const severity of ["critical", "high"] as const) {
      try {
        const { data } = await gh().request("GET /advisories", {
          ecosystem: ghEco as any,
          severity,
          type: "reviewed",
          sort: "published",
          direction: "desc",
          per_page: perEcosystem,
        });
        for (const a of data as any[]) {
          for (const v of a.vulnerabilities ?? []) {
            if (v.package?.ecosystem !== ghEco || !v.package?.name) continue;
            upsert.run({
              ghsa: a.ghsa_id,
              cve: a.cve_id ?? null,
              summary: a.summary,
              severity: severity === "critical" ? "CRITICAL" : "HIGH",
              ecosystem: meta.osv,
              package: v.package.name,
              vulnerable_range: v.vulnerable_version_range ?? null,
              fixed_version: v.first_patched_version ?? null,
              published: a.published_at,
              url: a.html_url,
            });
            count++;
          }
        }
      } catch (e: any) {
        log(`advisories ${ghEco}/${severity} failed: ${e.message}`);
      }
    }
    log(`advisory feed: ${meta.label} synced`);
  }
  return count;
}
