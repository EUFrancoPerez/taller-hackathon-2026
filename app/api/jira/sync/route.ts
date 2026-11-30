import { NextResponse } from "next/server";
import { syncJiraIncremental } from "@/lib/agent/jira";

export const runtime = "nodejs";

/** "Sync now": pull Jira tickets changed since the last sync and re-derive board columns + PR links. */
export async function POST() {
  try {
    const result = await syncJiraIncremental((m) => console.log(`[jira] ${m}`));
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: `Jira: ${e.message}` }, { status: 502 });
  }
}
