/**
 * Verify Chiron's Work Orders columns match the Jira boards ticket by ticket: npm run jira:verify
 * Jira side: the board column whose mapped statuses include the ticket's status; tickets outside an open sprint on
 * a Scrum board are "Backlog" (Jira's backlog list).
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const BASE = (process.env.JIRA_BASE_URL ?? "").replace(/\/+$/, "");
const AUTH = "Basic " + Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
const get = async (p: string) => {
  const r = await fetch(BASE + p, { headers: { authorization: AUTH, accept: "application/json" } });
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
};

const normalize = (col: string) => {
  const c = col.toLowerCase();
  if (/review|revisi/.test(c)) return "In Review";
  if (/progress|curso/.test(c)) return "In Progress";
  if (/done|listo|finaliz/.test(c)) return "Done";
  return "To Do";
};

async function main() {
  const { db } = await import("../lib/db/client");
  const projects = (await get("/rest/api/3/project/search?maxResults=100")).values as any[];
  let ok = 0;
  const mismatches: string[] = [];
  for (const p of projects) {
    const board = (await get(`/rest/agile/1.0/board?projectKeyOrId=${p.key}`)).values?.[0];
    if (!board) continue;
    const cfg = await get(`/rest/agile/1.0/board/${board.id}/configuration`);
    const colByStatus = new Map<string, string>();
    for (const c of cfg.columnConfig.columns) for (const s of c.statuses) colByStatus.set(s.id, normalize(c.name));
    // team-managed Scrum boards report type "simple"; detect sprints from the board's features instead
    const features = await get(`/rest/agile/1.0/board/${board.id}/features`).catch(() => ({ features: [] }));
    const hasSprints =
      board.type === "scrum" || (features.features ?? []).some((f: any) => /sprint/i.test(f.feature ?? f.featureId ?? "") && f.state === "ENABLED");
    const issues = (await get(`/rest/api/3/search/jql?jql=${encodeURIComponent(`project = ${p.key}`)}&maxResults=200&fields=status,customfield_10020`)).issues as any[];
    for (const i of issues) {
      const sprints: any[] = i.fields.customfield_10020 ?? [];
      const inSprint = sprints.some((s) => s.state === "active" || s.state === "future");
      let jiraCol = colByStatus.get(i.fields.status.id) ?? "?";
      if (hasSprints && !inSprint && jiraCol === "To Do") jiraCol = "Backlog";
      const row = db.prepare("SELECT column_name FROM jira_issues WHERE key = ?").get(i.key) as { column_name: string } | undefined;
      const chiron = row?.column_name ?? "(missing)";
      if (chiron === jiraCol) ok++;
      else mismatches.push(`${i.key}: Jira "${jiraCol}" (${i.fields.status.name}) vs Chiron "${chiron}"`);
    }
    console.log(`${p.key} (board #${board.id}): ${cfg.columnConfig.columns.map((c: any) => c.name).join(" | ")}`);
  }
  console.log(`\n${ok} tickets match${mismatches.length ? `, ${mismatches.length} mismatch:\n  ${mismatches.join("\n  ")}` : " · 0 mismatches"}`);
  if (mismatches.length) process.exit(1);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
