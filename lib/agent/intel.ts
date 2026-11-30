/**
 * Threat intelligence: which vulnerabilities are actually breaking companies right now.
 *
 * - CISA KEV: CVEs with confirmed in-the-wild exploitation (plus ransomware use and remediation deadline)
 * - EPSS (FIRST.org): probability a CVE is exploited in the next 30 days
 * - GitHub Advisory Database by CVE: maps each KEV CVE to concrete packages/versions we can match against repos
 *
 * Everything is cached in SQLite. `ensureFreshIntel()` is called on page load: it never blocks once data exists,
 * and refreshes in the background when the cache is older than the TTL.
 */
import { db, now } from "../db/client";
import { gh } from "../github";
import { GH_ECOSYSTEMS } from "./advisories";

const KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const EPSS_URL = "https://api.first.org/data/v1/epss";
export const INTEL_TTL_MS = 60 * 60 * 1000;

/**
 * KEV vendors/products that belong to the language ecosystems Chiron tracks.
 * `re` decides whether a KEV entry is relevant to a stack at all; `runtime` marks CVEs in the language runtime itself
 * (PHP, Java SE, Node.js…), which affect every repo on that stack even though no package manifest lists them.
 */
export const PLATFORM_KEYWORDS: { label: string; osv: string[]; re: RegExp; runtime: RegExp }[] = [
  { label: "PHP", osv: ["Packagist"], re: /\b(php|laravel|symfony|drupal|wordpress|magento|joomla|craft ?cms)\b/i, runtime: /^php group php$|\bphp$/i },
  {
    label: "Java",
    osv: ["Maven"],
    re: /\b(java|log4j2?|struts2?|tomcat|activemq|spring|jackson|jenkins|ofbiz|solr|commons|weblogic|confluence|openfire)\b/i,
    runtime: /\bjava (se|runtime|development kit)\b|\bjdk\b|\bjre\b/i,
  },
  { label: "Node / JS", osv: ["npm"], re: /\b(node\.?js|next\.js|npm|jquery|angular|react|express|vite|webpack)\b/i, runtime: /\bnode\.?js\b/i },
  { label: "Go", osv: ["Go"], re: /\b(golang|go programming|http\/2)\b/i, runtime: /\bgolang\b|\bgo programming\b/i },
  { label: "Python", osv: ["PyPI"], re: /\b(python|django|flask|pip|jupyter|ray|langflow)\b/i, runtime: /\b(c?python)$/i },
  { label: "Ruby", osv: ["RubyGems"], re: /\b(ruby|rails|gitlab)\b/i, runtime: /\bruby$/i },
  { label: "Rust", osv: ["crates.io"], re: /\brust\b/i, runtime: /\brust$/i },
];

const GH_TO_OSV: Record<string, string> = Object.fromEntries(Object.entries(GH_ECOSYSTEMS).map(([k, v]) => [k, v.osv]));

function meta(source: string, detail: string) {
  db.prepare("INSERT INTO intel_meta (source, fetched_at, detail) VALUES (?, ?, ?) ON CONFLICT(source) DO UPDATE SET fetched_at = excluded.fetched_at, detail = excluded.detail").run(
    source,
    now(),
    detail,
  );
}

export function intelStatus() {
  const rows = db.prepare("SELECT source, fetched_at, detail FROM intel_meta").all() as { source: string; fetched_at: string; detail: string }[];
  return Object.fromEntries(rows.map((r) => [r.source, r])) as Record<string, { fetched_at: string; detail: string } | undefined>;
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift()!);
    }),
  );
}

export async function syncKev(log: (m: string) => void): Promise<number> {
  const res = await fetch(KEV_URL, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`CISA KEV → ${res.status}`);
  const data = (await res.json()) as { catalogVersion: string; dateReleased: string; vulnerabilities: any[] };
  const up = db.prepare(`
    INSERT INTO kev (cve, vendor, product, name, date_added, due_date, ransomware, description, required_action, notes)
    VALUES (@cve, @vendor, @product, @name, @date_added, @due_date, @ransomware, @description, @required_action, @notes)
    ON CONFLICT(cve) DO UPDATE SET vendor = excluded.vendor, product = excluded.product, name = excluded.name, due_date = excluded.due_date,
      ransomware = excluded.ransomware, description = excluded.description, required_action = excluded.required_action, notes = excluded.notes`);
  db.transaction(() => {
    for (const v of data.vulnerabilities) {
      up.run({
        cve: v.cveID,
        vendor: v.vendorProject,
        product: v.product,
        name: v.vulnerabilityName,
        date_added: v.dateAdded,
        due_date: v.dueDate,
        ransomware: v.knownRansomwareCampaignUse === "Known" ? 1 : 0,
        description: v.shortDescription,
        required_action: v.requiredAction,
        notes: v.notes ?? null,
      });
    }
  })();
  meta("kev", `CISA KEV v${data.catalogVersion} · ${data.vulnerabilities.length} exploited CVEs`);
  log(`CISA KEV v${data.catalogVersion}: ${data.vulnerabilities.length} known-exploited CVEs`);
  return data.vulnerabilities.length;
}

/** KEV CVEs worth mapping to packages: those already in our findings, ecosystem-relevant ones, and anything added in the last year. */
function kevCandidates(): string[] {
  const rows = db.prepare("SELECT cve, vendor, product, name, date_added FROM kev").all() as { cve: string; vendor: string; product: string; name: string; date_added: string }[];
  const inFindings = new Set((db.prepare("SELECT DISTINCT cve FROM vulnerabilities WHERE cve IS NOT NULL").all() as { cve: string }[]).map((r) => r.cve));
  const yearAgo = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  return rows
    .filter((r) => inFindings.has(r.cve) || r.date_added >= yearAgo || PLATFORM_KEYWORDS.some((k) => k.re.test(`${r.vendor} ${r.product} ${r.name}`)))
    .map((r) => r.cve);
}

/** Look up GitHub advisories for KEV CVEs not resolved yet (cached forever; advisories rarely change packages). */
export async function resolveKevPackages(log: (m: string) => void, max = 400): Promise<number> {
  const done = new Set((db.prepare("SELECT cve FROM kev_resolved").all() as { cve: string }[]).map((r) => r.cve));
  const todo = kevCandidates()
    .filter((c) => !done.has(c))
    .slice(0, max);
  if (!todo.length) return 0;
  log(`Mapping ${todo.length} exploited CVEs to packages via GitHub advisories`);
  const insPkg = db.prepare(
    "INSERT OR IGNORE INTO kev_packages (cve, ghsa, ecosystem, package, vulnerable_range, fixed_version) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const mark = db.prepare("INSERT OR REPLACE INTO kev_resolved (cve, resolved_at, packages) VALUES (?, ?, ?)");
  let mapped = 0;
  await pool(todo, 6, async (cve) => {
    try {
      const { data } = await gh().request("GET /advisories", { cve_id: cve, per_page: 10 });
      let n = 0;
      for (const a of data as any[]) {
        for (const v of a.vulnerabilities ?? []) {
          const eco = GH_TO_OSV[v.package?.ecosystem];
          if (!eco || !v.package?.name) continue;
          insPkg.run(cve, a.ghsa_id, eco, v.package.name, v.vulnerable_version_range ?? "", v.first_patched_version ?? null);
          n++;
        }
      }
      mark.run(cve, now(), n);
      if (n) mapped++;
    } catch (e: any) {
      log(`KEV ${cve}: advisory lookup failed (${e.message})`);
    }
  });
  log(`${mapped} exploited CVEs map to open-source packages`);
  return mapped;
}

/** EPSS for every CVE we show: our findings + KEV candidates. */
export async function syncEpss(log: (m: string) => void): Promise<number> {
  const cves = [
    ...new Set([
      ...(db.prepare("SELECT DISTINCT cve FROM vulnerabilities WHERE cve IS NOT NULL").all() as { cve: string }[]).map((r) => r.cve),
      ...kevCandidates(),
    ]),
  ];
  const up = db.prepare("INSERT INTO epss (cve, score, percentile, date) VALUES (?, ?, ?, ?) ON CONFLICT(cve) DO UPDATE SET score = excluded.score, percentile = excluded.percentile, date = excluded.date");
  let n = 0;
  let date = "";
  for (let i = 0; i < cves.length; i += 100) {
    const batch = cves.slice(i, i + 100);
    const res = await fetch(`${EPSS_URL}?cve=${batch.join(",")}`);
    if (!res.ok) {
      log(`EPSS batch failed: ${res.status}`);
      continue;
    }
    const data = (await res.json()) as { data: { cve: string; epss: string; percentile: string; date: string }[] };
    db.transaction(() => {
      for (const d of data.data) {
        up.run(d.cve, Number(d.epss), Number(d.percentile), d.date);
        date = d.date;
        n++;
      }
    })();
  }
  meta("epss", `EPSS ${date || "n/a"} · ${n} CVEs scored`);
  log(`EPSS scores for ${n} CVEs (${date})`);
  return n;
}

export async function refreshIntel(log: (m: string) => void = () => {}): Promise<void> {
  await syncKev(log);
  await resolveKevPackages(log);
  await syncEpss(log);
  meta("intel", "ok");
}

declare global {
  var __chironIntelRefresh: Promise<void> | null | undefined;
}

/**
 * Called on page loads. Returns immediately when cached data exists (kicking off a background refresh if stale);
 * on a cold cache it waits up to `coldWaitMs` so the first render already has data.
 */
export async function ensureFreshIntel(coldWaitMs = 20000): Promise<void> {
  const status = intelStatus();
  const last = status.intel?.fetched_at ? new Date(status.intel.fetched_at).getTime() : 0;
  if (Date.now() - last < INTEL_TTL_MS) return;
  if (!globalThis.__chironIntelRefresh) {
    globalThis.__chironIntelRefresh = refreshIntel((m) => console.log(`[intel] ${m}`))
      .catch((e) => console.error("[intel] refresh failed:", e.message))
      .finally(() => {
        globalThis.__chironIntelRefresh = null;
      });
  }
  if (!last) {
    await Promise.race([globalThis.__chironIntelRefresh, new Promise((r) => setTimeout(r, coldWaitMs))]);
  }
}
