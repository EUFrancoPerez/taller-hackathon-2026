import { NextResponse } from "next/server";
import { createWorkOrderForIssue, createWorkOrderForPr } from "@/lib/agent/workorders";

export const runtime = "nodejs";

/** "Create work order": turn an untracked GitHub PR or issue into a linked Jira ticket in the right column. */
export async function POST(req: Request) {
  const { kind, id } = (await req.json()) as { kind?: "pr" | "issue"; id?: number };
  if ((kind !== "pr" && kind !== "issue") || !Number.isInteger(id)) return NextResponse.json({ error: "kind (pr|issue) and id are required" }, { status: 400 });
  try {
    const result = kind === "pr" ? await createWorkOrderForPr(id!) : await createWorkOrderForIssue(id!);
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 409 });
  }
}
