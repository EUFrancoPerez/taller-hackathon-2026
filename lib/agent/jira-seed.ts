import { db } from "../db/client";
import { toColumn, upsertJiraIssue } from "./jira";

/** Deterministic PRNG so the seeded board is stable between crawls. */
function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
}

export const PEOPLE = ["Franco Ezequiel Perez", "Bautista Garaventa", "Jan Rosen", "Ingmar Aguiar", "Lucía Fernández", "Mateo Silva", null];
const STATUSES: [string, string][] = [
  ["Backlog", "new"],
  ["To Do", "new"],
  ["In Progress", "indeterminate"],
  ["In Review", "indeterminate"],
  ["Done", "done"],
];
const TYPES = ["Story", "Task", "Bug", "Task", "Story"];
const PRIORITIES = ["Highest", "High", "Medium", "Medium", "Low"];
export const TEMPLATES = [
  "Add pagination to {area} endpoint",
  "Fix flaky integration test in {area}",
  "Upgrade {area} dependencies to latest minor",
  "Instrument {area} with OpenTelemetry traces",
  "Write runbook for {area} on-call",
  "Reduce p95 latency of {area}",
  "Add audit log for {area} changes",
  "Migrate {area} config to env vars",
  "Improve error messages in {area}",
  "Add feature flag for new {area} flow",
  "Cache {area} lookups in Redis",
  "Remove dead code from {area}",
];

/** Demo org → known Jira keys that the seeded demo PRs reference in their titles. */
export const DEMO_PROJECTS: { key: string; name: string; repoHints: string[]; areas: string[]; pinned: [number, string, string][] }[] = [
  {
    key: "SHOP",
    name: "Shop Platform",
    repoHints: ["shop"],
    areas: ["cart", "checkout", "catalog", "orders"],
    pinned: [
      [12, "Add cart endpoint to shop-api", "In Review"],
      [15, "Product listing page with filters", "In Progress"],
      [18, "Rotate JWT signing keys", "To Do"],
    ],
  },
  {
    key: "BILL",
    name: "Billing",
    repoHints: ["billing", "invoice", "payment"],
    areas: ["invoices", "payments", "tax rules"],
    pinned: [
      [7, "Generate monthly invoice PDFs", "In Progress"],
      [9, "Upgrade logging stack (log4j)", "To Do"],
    ],
  },
  {
    key: "GW",
    name: "API Gateway",
    repoHints: ["gateway", "gw", "proxy"],
    areas: ["rate limiter", "routing", "auth middleware"],
    pinned: [[3, "Per-tenant rate limiting", "In Review"]],
  },
  {
    key: "PORT",
    name: "Legacy Portal",
    repoHints: ["portal", "legacy"],
    areas: ["login", "admin panel", "reports"],
    pinned: [[9, "Harden login against brute force", "In Progress"]],
  },
  {
    key: "DATA",
    name: "Data & ML",
    repoHints: ["ml", "data", "scoring", "analytics"],
    areas: ["scoring model", "feature store", "ETL"],
    pinned: [[4, "Retrain risk scoring model", "In Progress"]],
  },
];

function deriveProjects(repoNames: string[]) {
  const matched = DEMO_PROJECTS.filter((p) => repoNames.some((r) => p.repoHints.some((h) => r.toLowerCase().includes(h))));
  if (matched.length >= 2) return matched;
  // generic org: one Jira project per repo-name prefix (max 6)
  const prefixes = [...new Set(repoNames.map((r) => r.replace(/^[._-]+/, "").split(/[-_.]/)[0]).filter(Boolean))].slice(0, 6);
  return prefixes.map((p) => ({
    key: p.replace(/[^a-zA-Z]/g, "").slice(0, 4).toUpperCase() || "PRJ",
    name: p.charAt(0).toUpperCase() + p.slice(1),
    repoHints: [p],
    areas: [p, `${p} API`, `${p} UI`],
    pinned: [] as [number, string, string][],
  }));
}

export function seedJira(repoNames: string[]): { projects: number; issues: number } {
  const projects = deriveProjects(repoNames.length ? repoNames : ["shop-api", "billing-service"]);
  const upP = db.prepare(`INSERT INTO jira_projects (key, name, url, lead, source) VALUES (?, ?, ?, ?, 'seed')
    ON CONFLICT(key) DO UPDATE SET name = excluded.name, source = 'seed'`);
  const upI = upsertJiraIssue();
  let issues = 0;
  const now = Date.now();
  const tx = db.transaction(() => {
    for (const p of projects) {
      const r = rng(p.key);
      upP.run(p.key, p.name, `https://demo.atlassian.net/browse/${p.key}`, PEOPLE[Math.floor(r() * 4)]);
      const pinned = new Map(p.pinned.map(([n, s, st]) => [n, { s, st }]));
      const count = 14 + Math.floor(r() * 8);
      for (let n = 1; n <= count; n++) {
        const pin = pinned.get(n);
        const [status, cat] = pin ? STATUSES.find(([s]) => s === pin.st)! : STATUSES[Math.floor(r() * STATUSES.length)];
        const area = p.areas[Math.floor(r() * p.areas.length)];
        const summary = pin?.s ?? TEMPLATES[Math.floor(r() * TEMPLATES.length)].replace("{area}", area);
        const created = new Date(now - (5 + r() * 60) * 86400000);
        const updated = new Date(Math.min(now, created.getTime() + r() * 20 * 86400000));
        upI.run({
          key: `${p.key}-${n}`,
          project_key: p.key,
          summary,
          status,
          status_category: cat,
          column_name: toColumn(status, cat),
          type: TYPES[Math.floor(r() * TYPES.length)],
          priority: PRIORITIES[Math.floor(r() * PRIORITIES.length)],
          assignee: PEOPLE[Math.floor(r() * PEOPLE.length)],
          reporter: PEOPLE[Math.floor(r() * 4)],
          sprint: status === "Backlog" ? null : `${p.key} Sprint ${12 + Math.floor(r() * 3)}`,
          epic: `${p.name}: ${area}`,
          labels: JSON.stringify([]),
          url: `https://demo.atlassian.net/browse/${p.key}-${n}`,
          created_at: created.toISOString(),
          updated_at: updated.toISOString(),
          source: "seed",
        });
        issues++;
      }
    }
  });
  tx();
  return { projects: projects.length, issues };
}
