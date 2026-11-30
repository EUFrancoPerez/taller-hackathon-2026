import { NextResponse } from "next/server";
import { COLUMNS, moveJiraIssue, type Column } from "@/lib/agent/jira";

export const runtime = "nodejs";

/** Drag-and-drop on a Work Orders board: drive the Jira workflow so the ticket lands in the target column. */
export async function POST(req: Request) {
  const { key, column } = (await req.json()) as { key?: string; column?: string };
  if (!key || !/^[A-Z][A-Z0-9]+-\d+$/.test(key)) return NextResponse.json({ error: "Invalid Jira key" }, { status: 400 });
  if (!column || !COLUMNS.includes(column as Column)) return NextResponse.json({ error: "Invalid column" }, { status: 400 });
  try {
    return NextResponse.json(await moveJiraIssue(key, column as Column));
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 409 });
  }
}
