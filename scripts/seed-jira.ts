/**
 * Seeds a real Jira Cloud site with the demo projects whose ticket keys match the demo org's PRs
 * (SHOP-12, SHOP-15, BILL-7, GW-3, PORT-9, DATA-4), starts a sprint per project, spreads tickets
 * across statuses and attaches GitHub PR links.
 *
 *   npm run seed:jira -- [--org throwaway-hackathon-2026]
 *
 * Needs JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN in .env.local and Jira admin rights. Idempotent:
 * projects that already exist are skipped. `--reset` permanently deletes the demo projects first.
 * Works with any Jira UI language: issue types are picked by hierarchy and statuses by category.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const BASE = (process.env.JIRA_BASE_URL ?? "").replace(/\/+$/, "");
const AUTH = "Basic " + Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");

async function jira<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: { authorization: AUTH, accept: "application/json", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

const adf = (text: string) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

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

/** Which demo repo + PR implements each pinned ticket. */
const PR_LINKS: Record<string, { repo: string; number: number }> = {
  "SHOP-12": { repo: "shop-api", number: 1 },
  "SHOP-15": { repo: "shop-web", number: 1 },
  "BILL-7": { repo: "billing-service", number: 1 },
  "GW-3": { repo: "gateway", number: 1 },
  "PORT-9": { repo: "legacy-portal", number: 1 },
  "DATA-4": { repo: "ml-scoring", number: 1 },
};

async function main() {
  if (!BASE || !process.env.JIRA_API_TOKEN) throw new Error("Set JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN in .env.local");
  const i = process.argv.indexOf("--org");
  const org = i >= 0 ? process.argv[i + 1] : process.env.GITHUB_ORG ?? "throwaway-hackathon-2026";
  const { DEMO_PROJECTS, TEMPLATES } = await import("../lib/agent/jira-seed");

  const me = await jira("GET", "/rest/api/3/myself");
  const existing = new Set((await jira("GET", "/rest/api/3/project/search?maxResults=100")).values.map((p: any) => p.key));
  if (process.argv.includes("--reset")) {
    for (const p of DEMO_PROJECTS) {
      if (!existing.has(p.key)) continue;
      await jira("DELETE", `/rest/api/3/project/${p.key}?enableUndo=false`);
      existing.delete(p.key);
      console.log(`- deleted ${p.key}`);
    }
  }
  console.log(`Jira: ${BASE} as ${me.displayName}`);

  for (const p of DEMO_PROJECTS) {
    if (existing.has(p.key)) {
      console.log(`• ${p.key} exists, skipping`);
      continue;
    }
    console.log(`+ project ${p.key} (${p.name})`);
    await jira("POST", "/rest/api/3/project", {
      key: p.key,
      name: p.name,
      projectTypeKey: "software",
      projectTemplateKey: "com.pyxis.greenhopper.jira:gh-simplified-scrum-classic",
      leadAccountId: me.accountId,
      assigneeType: "UNASSIGNED",
      description: `Demo project for Chiron CVS (repos: ${p.repoHints.join(", ")})`,
    });

    // issue types: standard level (not epics / sub-tasks), matched in English or Spanish, else first standard type
    const meta = await jira("GET", `/rest/api/3/issue/createmeta/${p.key}/issuetypes`);
    const std: { id: string; name: string }[] = (meta.issueTypes ?? meta.values ?? []).filter(
      (t: any) => !t.subtask && (t.hierarchyLevel ?? 0) === 0,
    );
    const ALIASES: Record<string, RegExp> = { Story: /^(story|historia)$/i, Task: /^(task|tarea)$/i, Bug: /^(bug|error)$/i };
    const pickType = (want: string) => (std.find((t) => ALIASES[want]?.test(t.name)) ?? std.find((t) => ALIASES.Task.test(t.name)) ?? std[0]).id;

    // tickets: numbered in creation order, so fill 1..max(pinned)+4
    const r = rng(p.key);
    const pinned = new Map(p.pinned.map(([n, s, st]) => [n, { s, st }]));
    const count = Math.max(...p.pinned.map(([n]) => n)) + 4;
    const plan = Array.from({ length: count }, (_, idx) => {
      const n = idx + 1;
      const pin = pinned.get(n);
      const area = p.areas[Math.floor(r() * p.areas.length)];
      const target = pin?.st ?? ["Backlog", "To Do", "In Progress", "Done", "Done", "Backlog"][Math.floor(r() * 6)];
      return {
        n,
        summary: pin?.s ?? TEMPLATES[Math.floor(r() * TEMPLATES.length)].replace("{area}", area),
        type: pickType(pin ? "Story" : ["Story", "Task", "Bug", "Task"][Math.floor(r() * 4)]),
        priority: pin ? "High" : ["Highest", "High", "Medium", "Medium", "Low"][Math.floor(r() * 5)],
        target,
        assign: pin ? true : r() > 0.5,
      };
    });
    const created = await jira("POST", "/rest/api/3/issue/bulk", {
      issueUpdates: plan.map((t) => ({
        fields: {
          project: { key: p.key },
          summary: t.summary,
          issuetype: { id: t.type },
          priority: { name: t.priority },
          description: adf(`${t.summary}. Seeded by Chiron CVS for the hackathon demo.`),
          ...(t.assign ? { assignee: { accountId: me.accountId } } : {}),
        },
      })),
    });
    if (created.errors?.length) console.warn("  bulk errors:", JSON.stringify(created.errors).slice(0, 300));
    const keys: string[] = created.issues.map((x: any) => x.key);
    console.log(`  ${keys.length} issues: ${keys[0]}…${keys[keys.length - 1]}`);

    // sprint with everything that isn't backlog
    const boards = await jira("GET", `/rest/agile/1.0/board?projectKeyOrId=${p.key}`);
    const boardId = boards.values?.[0]?.id;
    if (boardId) {
      const start = new Date(Date.now() - 4 * 86400000);
      const end = new Date(Date.now() + 10 * 86400000);
      const sprint = await jira("POST", "/rest/agile/1.0/sprint", {
        name: `${p.key} Sprint 14`,
        originBoardId: boardId,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        goal: `Ship ${p.areas[0]} improvements`,
      });
      const inSprint = keys.filter((_, idx) => plan[idx].target !== "Backlog");
      for (let c = 0; c < inSprint.length; c += 50) await jira("POST", `/rest/agile/1.0/sprint/${sprint.id}/issue`, { issues: inSprint.slice(c, c + 50) });
      await jira("POST", `/rest/agile/1.0/sprint/${sprint.id}`, { state: "active" });
      console.log(`  sprint "${p.key} Sprint 14" active with ${inSprint.length} issues`);
    }

    // move statuses by status category (locale-independent): In Progress/In Review → indeterminate, Done → done
    let moved = 0;
    for (let idx = 0; idx < keys.length; idx++) {
      const want = { "In Progress": "indeterminate", "In Review": "indeterminate", Done: "done" }[plan[idx].target as string];
      if (!want) continue;
      const { transitions } = await jira("GET", `/rest/api/3/issue/${keys[idx]}/transitions`);
      const t = transitions.find((x: any) => x.to?.statusCategory?.key === want);
      if (t) {
        await jira("POST", `/rest/api/3/issue/${keys[idx]}/transitions`, { transition: { id: t.id } });
        moved++;
      } else console.warn(`  ${keys[idx]}: no transition to a "${want}" status`);
    }
    console.log(`  moved ${moved} issues out of To Do`);

    // link implementing PRs
    for (const key of keys) {
      const link = PR_LINKS[key];
      if (!link) continue;
      await jira("POST", `/rest/api/3/issue/${key}/remotelink`, {
        object: { url: `https://github.com/${org}/${link.repo}/pull/${link.number}`, title: `${link.repo}#${link.number} (GitHub PR)` },
      });
      console.log(`  ${key} ⇄ ${org}/${link.repo}#${link.number}`);
    }
  }
  console.log(`\nDone. Re-run the agent with Jira: npm run agent -- --org ${org}`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
