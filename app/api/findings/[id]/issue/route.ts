import { NextResponse } from "next/server";
import { getFinding, openIssue, previewIssue } from "@/lib/actions/remediate";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const f = getFinding(Number((await params).id));
  if (!f) return NextResponse.json({ error: "Finding not found" }, { status: 404 });
  return NextResponse.json(await previewIssue(f));
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const f = getFinding(Number((await params).id));
  if (!f) return NextResponse.json({ error: "Finding not found" }, { status: 404 });
  const { title, body } = (await req.json()) as { title: string; body: string };
  if (!title?.trim()) return NextResponse.json({ error: "Title is required" }, { status: 400 });
  try {
    return NextResponse.json({ url: await openIssue(f, title.trim(), body ?? "") });
  } catch (e: any) {
    return NextResponse.json({ error: `GitHub: ${e.message}` }, { status: 502 });
  }
}
