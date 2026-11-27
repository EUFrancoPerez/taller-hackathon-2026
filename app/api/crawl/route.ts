import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { runCrawl, startRun } from "@/lib/agent/crawler";

export const runtime = "nodejs";

declare global {
  var __chironActiveRun: number | null | undefined;
}

export async function POST(req: Request) {
  const { org, jiraUrl } = (await req.json()) as { org?: string; jiraUrl?: string };
  if (!org?.trim()) return NextResponse.json({ error: "GitHub organization is required" }, { status: 400 });
  const running = db.prepare("SELECT id FROM crawl_runs WHERE status = 'running' ORDER BY id DESC LIMIT 1").get() as { id: number } | undefined;
  if (running && globalThis.__chironActiveRun === running.id) return NextResponse.json({ runId: running.id, alreadyRunning: true });
  // a "running" row with no live worker is left over from a dev-server restart
  db.prepare("UPDATE crawl_runs SET status = 'failed', error = 'interrupted' WHERE status = 'running'").run();
  const runId = startRun(org.trim(), jiraUrl?.trim() || null);
  globalThis.__chironActiveRun = runId;
  // fire and forget; progress is persisted to crawl_logs and polled by the UI
  void runCrawl(runId, { org: org.trim(), jiraUrl: jiraUrl?.trim() || null }).finally(() => {
    if (globalThis.__chironActiveRun === runId) globalThis.__chironActiveRun = null;
  });
  return NextResponse.json({ runId });
}

export async function GET() {
  const runs = db.prepare("SELECT * FROM crawl_runs ORDER BY id DESC LIMIT 10").all();
  return NextResponse.json({ runs });
}
