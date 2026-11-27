import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const after = Number(new URL(req.url).searchParams.get("after") ?? 0);
  const run = db.prepare("SELECT * FROM crawl_runs WHERE id = ?").get(Number(id));
  if (!run) return NextResponse.json({ error: "not found" }, { status: 404 });
  const logs = db.prepare("SELECT id, ts, level, phase, message FROM crawl_logs WHERE run_id = ? AND id > ? ORDER BY id LIMIT 500").all(Number(id), after);
  return NextResponse.json({ run, logs });
}
