"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, ListPlus, Check } from "lucide-react";

type Item = { kind: "pr" | "issue"; id: number };

async function create(item: Item): Promise<string> {
  const res = await fetch("/api/work-orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(item) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data.key as string;
}

/** Turns one untracked PR/issue into a Jira work order. */
export function CreateWorkOrderButton({ kind, id, disabled }: Item & { disabled?: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  if (disabled) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-2">
      {msg && <span className={state === "error" ? "max-w-[220px] text-[11px] text-critical" : "font-mono text-[11px] text-[#0a7a1f]"}>{msg}</span>}
      {state !== "done" && (
        <button
          className="btn-ghost py-1 text-[12px]"
          disabled={state === "busy"}
          onClick={async () => {
            setState("busy");
            setMsg(null);
            try {
              const key = await create({ kind, id });
              setState("done");
              setMsg(key);
              router.refresh();
            } catch (e: any) {
              setState("error");
              setMsg(e.message);
            }
          }}
          title="Create a Jira ticket for this work and link it"
        >
          {state === "busy" ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} Work order
        </button>
      )}
      {state === "done" && <Check size={14} className="text-[#0a7a1f]" />}
    </span>
  );
}

/** Creates work orders for every untracked item, one at a time, showing progress. */
export function TrackAllButton({ items, disabled }: { items: Item[]; disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  if (disabled || items.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-2 text-[12px] text-muted">
      {progress && <span>{progress}</span>}
      <button
        className="btn-primary py-1.5 text-[12.5px]"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const created: string[] = [];
          const failed: string[] = [];
          for (let i = 0; i < items.length; i++) {
            setProgress(`Creating ${i + 1} / ${items.length}…`);
            try {
              created.push(await create(items[i]));
            } catch (e: any) {
              failed.push(e.message);
            }
          }
          setProgress(`${created.length} work order${created.length === 1 ? "" : "s"} created${failed.length ? ` · ${failed.length} failed: ${failed[0]}` : ""}`);
          setBusy(false);
          router.refresh();
        }}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <ListPlus size={13} />} Track all ({items.length}) in Jira
      </button>
    </span>
  );
}
