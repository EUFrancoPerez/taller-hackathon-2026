import { compareVersions, coerce } from "./version";

const OSV = "https://api.osv.dev/v1";

export interface OsvQuery {
  ecosystem: string;
  name: string;
  version: string;
}

/** Returns, per query (same order), the list of OSV vuln ids affecting that exact version. */
export async function osvQueryBatch(queries: OsvQuery[]): Promise<string[][]> {
  const results: string[][] = [];
  for (let i = 0; i < queries.length; i += 500) {
    const chunk = queries.slice(i, i + 500);
    const res = await fetch(`${OSV}/querybatch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        queries: chunk.map((q) => ({ package: { ecosystem: q.ecosystem, name: q.name }, version: q.version })),
      }),
    });
    if (!res.ok) throw new Error(`OSV querybatch failed: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { results: { vulns?: { id: string }[] }[] };
    for (const r of data.results) results.push((r.vulns ?? []).map((v) => v.id));
  }
  return results;
}

export interface OsvVuln {
  id: string;
  aliases?: string[];
  summary?: string;
  details?: string;
  published?: string;
  modified?: string;
  severity?: { type: string; score: string }[];
  database_specific?: { severity?: string };
  affected?: {
    package?: { ecosystem: string; name: string };
    ranges?: { type: string; events: Record<string, string>[] }[];
    versions?: string[];
    ecosystem_specific?: { severity?: string };
    database_specific?: { severity?: string };
  }[];
  references?: { type: string; url: string }[];
}

const cache = new Map<string, OsvVuln>();

export async function osvGetVuln(id: string): Promise<OsvVuln> {
  const hit = cache.get(id);
  if (hit) return hit;
  const res = await fetch(`${OSV}/vulns/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`OSV vuln ${id} failed: ${res.status}`);
  const v = (await res.json()) as OsvVuln;
  cache.set(id, v);
  return v;
}

export type Severity = "CRITICAL" | "HIGH" | "MODERATE" | "LOW" | "UNKNOWN";

export function normalizeSeverity(s: string | undefined | null): Severity {
  const u = (s ?? "").toUpperCase();
  if (u === "CRITICAL") return "CRITICAL";
  if (u === "HIGH") return "HIGH";
  if (u === "MODERATE" || u === "MEDIUM") return "MODERATE";
  if (u === "LOW") return "LOW";
  return "UNKNOWN";
}

/** Rough CVSS v3 base score from a vector string, used only when no textual severity is published. */
export function severityFromCvss(vector: string): Severity {
  if (!vector.startsWith("CVSS:3")) return "UNKNOWN";
  const m = Object.fromEntries(vector.split("/").slice(1).map((p) => p.split(":")));
  const impact = ["C", "I", "A"].filter((k) => m[k] === "H").length;
  const network = m.AV === "N";
  const noPriv = m.PR === "N";
  if (impact >= 2 && network && noPriv) return "CRITICAL";
  if (impact >= 1 && network) return "HIGH";
  if (impact >= 1 || ["C", "I", "A"].some((k) => m[k] === "L")) return "MODERATE";
  return "LOW";
}

export interface VulnSummary {
  id: string;
  canonical: string;
  ghsa: string | null;
  cve: string | null;
  summary: string;
  details: string;
  severity: Severity;
  published: string | null;
  url: string;
  vulnerableRange: string;
  fixedVersion: string | null;
}

/** Collapse an OSV record into what Chiron stores, scoped to one package + version. */
export function summarizeVuln(v: OsvVuln, ecosystem: string, pkg: string, version: string): VulnSummary {
  const ids = [v.id, ...(v.aliases ?? [])];
  const ghsa = ids.find((i) => i.startsWith("GHSA-")) ?? null;
  const cve = ids.find((i) => i.startsWith("CVE-")) ?? null;
  const affected = (v.affected ?? []).filter(
    (a) => a.package && a.package.ecosystem === ecosystem && a.package.name.toLowerCase() === pkg.toLowerCase(),
  );
  let severity = normalizeSeverity(
    v.database_specific?.severity ?? affected.find((a) => a.ecosystem_specific?.severity || a.database_specific?.severity)?.ecosystem_specific?.severity,
  );
  if (severity === "UNKNOWN") {
    const vec = v.severity?.find((s) => s.type === "CVSS_V3" || s.type === "CVSS_V4");
    if (vec) severity = severityFromCvss(vec.score);
  }

  // pick the range containing our version and its nearest "fixed" event
  const fixes: string[] = [];
  const rangeTexts: string[] = [];
  for (const a of affected) {
    for (const r of a.ranges ?? []) {
      if (r.type === "GIT") continue;
      let introduced: string | null = null;
      for (const ev of r.events) {
        if (ev.introduced !== undefined) introduced = ev.introduced;
        if (ev.fixed !== undefined || ev.last_affected !== undefined) {
          const end = ev.fixed ?? ev.last_affected;
          const containsUs =
            (!introduced || introduced === "0" || compareVersions(version, introduced) >= 0) &&
            (ev.fixed ? compareVersions(version, ev.fixed) < 0 : compareVersions(version, end) <= 0);
          if (containsUs) {
            if (ev.fixed) fixes.push(ev.fixed);
            rangeTexts.push(`${introduced && introduced !== "0" ? `>= ${introduced}, ` : ""}${ev.fixed ? `< ${ev.fixed}` : `<= ${end}`}`);
          }
          introduced = null;
        }
      }
      if (introduced !== null && (introduced === "0" || compareVersions(version, introduced) >= 0)) {
        rangeTexts.push(introduced === "0" ? "all versions" : `>= ${introduced}`);
      }
    }
  }
  fixes.sort(compareVersions);
  const fixedVersion = fixes.find((f) => coerce(f) && compareVersions(f, version) > 0) ?? fixes[0] ?? null;
  const advisoryUrl = ghsa
    ? `https://github.com/advisories/${ghsa}`
    : v.references?.find((r) => r.type === "ADVISORY")?.url ?? `https://osv.dev/vulnerability/${v.id}`;

  return {
    id: v.id,
    canonical: ghsa ?? v.id,
    ghsa,
    cve,
    summary: v.summary ?? (v.details ?? "").split("\n")[0].slice(0, 200) ?? v.id,
    details: (v.details ?? "").slice(0, 4000),
    severity,
    published: v.published ?? null,
    url: advisoryUrl,
    vulnerableRange: [...new Set(rangeTexts)].join(" | ") || "see advisory",
    fixedVersion,
  };
}
