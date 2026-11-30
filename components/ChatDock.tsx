"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles, X, Send, Loader2, History } from "lucide-react";
import { Markdown } from "./Markdown";

interface Msg {
  role: "user" | "assistant";
  content: string;
}

const SUGGESTIONS = [
  "Which repos have critical vulnerabilities?",
  "Which Jira tickets are in progress without a PR?",
  "Summarize open PRs waiting for review",
  "What Java advisories affect us?",
];

export function ChatDock() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  // block body: scrollIntoView returns a Promise in current Chrome, which React would treat as a cleanup function
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    const next = [...messages, { role: "user" as const, content: text.trim() }];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: next }) });
      const data = await res.json();
      setMessages([...next, { role: "assistant", content: data.reply ?? data.error ?? "Something went wrong." }]);
    } catch (e: any) {
      setMessages([...next, { role: "assistant", content: `Error: ${e.message}` }]);
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="fixed bottom-4 right-5 z-40 flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] text-accent hover:bg-white/80">
        <Sparkles size={14} /> Chiron chat <History size={13} className="text-faint" />
      </button>
    );

  return (
    <div className="card fixed bottom-4 right-5 z-40 flex h-[560px] w-[420px] flex-col overflow-hidden shadow-xl shadow-zinc-200/60">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Sparkles size={15} className="text-accent" />
        <span className="text-[13.5px] font-normal">Chiron chat</span>
        <span className="text-[11px] text-faint">answers from crawled code, Jira & vuln data</span>
        <button onClick={() => setOpen(false)} className="ml-auto text-muted hover:text-ink" aria-label="Close chat">
          <X size={16} />
        </button>
      </div>
      <div className="scroll-thin flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <div className="space-y-2">
            <div className="text-[12.5px] text-muted">Ask about repositories, PRs, Jira work orders or vulnerabilities.</div>
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => send(s)} className="block w-full rounded-lg border border-line px-3 py-2 text-left text-[12.5px] hover:bg-zinc-50">
                {s}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-auto max-w-[85%] rounded-xl bg-zinc-900 px-3 py-2 text-[13px] text-white">
              {m.content}
            </div>
          ) : (
            <div key={i} className="prose-chiron max-w-full text-[13px] leading-relaxed text-ink">
              <Markdown text={m.content} />
            </div>
          ),
        )}
        {busy && (
          <div className="flex items-center gap-2 text-[12px] text-muted">
            <Loader2 size={13} className="animate-spin" /> Chiron is looking through your org…
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex items-center gap-2 border-t border-line px-3 py-2.5"
      >
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask Chiron…" className="input border-0 shadow-none focus:shadow-none" />
        <button type="submit" disabled={busy || !input.trim()} className="btn-primary px-2.5" aria-label="Send">
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
