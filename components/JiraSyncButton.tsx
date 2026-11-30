"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** Pulls Jira changes on demand (move a card in Jira → click → the board updates). */
export function JiraSyncButton({ lastSynced, configured }: { lastSynced: string | null; configured: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (!configured) return <span className="text-[11.5px] text-faint">Demo Jira data (no Jira credentials)</span>;

  async function sync() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/jira/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setMsg(data.synced ? `${data.synced} ticket${data.synced === 1 ? "" : "s"} updated` : "Up to date · Jira can take ~15s to index a change");
      router.refresh();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2 text-[11.5px] text-muted">
      {/* suppressHydrationWarning: relative time differs between server render and hydration by a few seconds */}
      <span suppressHydrationWarning>{msg ?? `Jira synced ${ago(lastSynced)}`}</span>
      <button className="btn-ghost py-1" onClick={sync} disabled={busy} title="Pull ticket changes from Jira">
        <RefreshCw size={12} className={busy ? "animate-spin" : ""} /> {busy ? "Syncing…" : "Sync now"}
      </button>
    </span>
  );
}
