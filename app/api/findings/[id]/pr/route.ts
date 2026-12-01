import { NextResponse } from "next/server";
import { findingWorkOrder, jiraEnabled, jiraProjectForRepo } from "@/lib/agent/workorders";
import { getFinding, openPr, previewPr } from "@/lib/actions/remediate";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const f = getFinding(Number((await params).id));
  if (!f) return NextResponse.json({ error: "Finding not found" }, { status: 404 });
  try {
    return NextResponse.json({ ...(await previewPr(f)), workOrder: workOrderInfo(f) });
  } catch (e: any) {
    return NextResponse.json({ error: `GitHub: ${e.message}` }, { status: 502 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const f = getFinding(Number((await params).id));
  if (!f) return NextResponse.json({ error: "Finding not found" }, { status: 404 });
  const { title, body, workOrder } = (await req.json()) as { title: string; body: string; workOrder?: boolean };
  if (!title?.trim()) return NextResponse.json({ error: "Title is required" }, { status: 400 });
  try {
    return NextResponse.json(await openPr(f, title.trim(), body ?? "", { workOrder }));
  } catch (e: any) {
    return NextResponse.json({ error: `GitHub: ${e.message}` }, { status: 502 });
  }
}

function workOrderInfo(f: { repo_id: number; dependency_id: number }) {
  if (!jiraEnabled()) return null;
  return { project: jiraProjectForRepo(f.repo_id), existing: findingWorkOrder(f.dependency_id) };
}
