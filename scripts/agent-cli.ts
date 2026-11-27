/**
 * Headless Chiron CVS agent.
 *   npm run agent -- --org <github-org> [--jira https://acme.atlassian.net]
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const args = process.argv.slice(2);
  const get = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const org = get("--org") ?? process.env.GITHUB_ORG;
  const jira = get("--jira") ?? process.env.JIRA_BASE_URL ?? null;
  if (!org) {
    console.error("usage: npm run agent -- --org <github-org> [--jira <url>]");
    process.exit(1);
  }
  const { startRun, runCrawl } = await import("../lib/agent/crawler");
  const runId = startRun(org, jira);
  const t0 = Date.now();
  await runCrawl(runId, {
    org,
    jiraUrl: jira,
    onLog: (level, phase, msg) => {
      const color = level === "error" ? "\x1b[31m" : level === "warn" ? "\x1b[33m" : "\x1b[90m";
      console.log(`${color}[${phase}]\x1b[0m ${msg}`);
    },
  });
  const { db } = await import("../lib/db/client");
  const run = db.prepare("SELECT status, stats, error FROM crawl_runs WHERE id = ?").get(runId) as any;
  console.log(`\nRun #${runId} ${run.status} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.table(JSON.parse(run.stats ?? "{}"));
  if (run.status !== "done") process.exit(1);
}

main();
