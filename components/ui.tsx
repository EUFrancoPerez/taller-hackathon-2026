import Link from "next/link";
import clsx from "clsx";
import { AlertOctagon, AlertTriangle, CircleAlert, Info, GitPullRequest, GitPullRequestDraft, GitMerge, CircleCheck, CircleX, CircleDot } from "lucide-react";
import type { ReactNode } from "react";

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "—";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  if (s < 86400 * 365) return `${Math.floor(s / (86400 * 30))}mo ago`;
  return `${Math.floor(s / (86400 * 365))}y ago`;
}

export function initials(name: string): string {
  const parts = name.replace(/[^a-zA-Z0-9 \-_]/g, " ").split(/[\s\-_]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function ProjectAvatar({ name, color, size = 20 }: { name: string; color: string; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-medium text-white"
      style={{ background: color, width: size, height: size, fontSize: size * 0.42 }}
    >
      {initials(name)}
    </span>
  );
}

export function PersonPill({ name }: { name: string | null }) {
  if (!name)
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2 py-0.5 text-[12px] text-ink">
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-zinc-100 text-[9px] text-muted">?</span>
        Assign
      </span>
    );
  return (
    <span className="inline-flex max-w-[150px] items-center gap-1.5 rounded-full border border-line bg-white px-2 py-0.5 text-[12px] text-ink">
      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[8px] text-white">{initials(name)}</span>
      <span className="truncate">{name}</span>
    </span>
  );
}

export function PageHeader({ title, subtitle, right, badge }: { title: string; subtitle?: ReactNode; right?: ReactNode; badge?: string }) {
  return (
    <div className="mb-8 flex items-start justify-between gap-6">
      <div className="min-w-0">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] font-normal tracking-tight text-ink">{title}</h1>
          {badge && <span className="text-[11px] text-faint">{badge}</span>}
        </div>
        {subtitle && <div className="mt-2 max-w-3xl text-[13.5px] leading-relaxed text-muted">{subtitle}</div>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}

export function Section({ title, hint, right, children, className }: { title: string; hint?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={clsx("mb-10", className)}>
      <div className="mb-3 flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h2 className="text-[14px] font-normal text-ink">{title}</h2>
          {hint && <span className="text-[11px] text-faint">{hint}</span>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Kpi({ label, value, hint, tone, href }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "critical" | "serious" | "good"; href?: string }) {
  const body = (
    <div className="card h-full px-4 py-3.5 transition-colors hover:border-zinc-300">
      <div className="label-xs">{label}</div>
      <div
        className={clsx(
          "mt-1.5 text-[26px] font-light tabular-nums tracking-tight",
          tone === "critical" ? "text-critical" : tone === "serious" ? "text-[#c2410c]" : tone === "good" ? "text-[#006c10]" : "text-ink",
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-0.5 text-[11.5px] text-muted">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const SEV: Record<string, { label: string; cls: string; Icon: typeof AlertOctagon }> = {
  CRITICAL: { label: "Critical", cls: "bg-[#fdecec] text-[#b42324] border-[#f6caca]", Icon: AlertOctagon },
  HIGH: { label: "High", cls: "bg-[#fef1ea] text-[#b54708] border-[#fbd5c0]", Icon: AlertTriangle },
  MODERATE: { label: "Moderate", cls: "bg-[#fef8e6] text-[#8a6100] border-[#f8e3a8]", Icon: CircleAlert },
  LOW: { label: "Low", cls: "bg-zinc-50 text-zinc-600 border-zinc-200", Icon: Info },
  UNKNOWN: { label: "Unrated", cls: "bg-zinc-50 text-zinc-500 border-zinc-200", Icon: Info },
};

export function SeverityBadge({ severity }: { severity: string }) {
  const s = SEV[severity] ?? SEV.UNKNOWN;
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-normal", s.cls)}>
      <s.Icon size={11} strokeWidth={2} />
      {s.label}
    </span>
  );
}

export function FindingStatus({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    open: ["Open", "text-muted border-line"],
    issue_opened: ["Issue opened", "text-[#5b4bd6] border-[#dcd7fb] bg-[#f5f3ff]"],
    pr_opened: ["PR opened", "text-[#006c10] border-[#bfe5c5] bg-[#effaf1]"],
    dismissed: ["Dismissed", "text-faint border-line"],
  };
  const [label, cls] = map[status] ?? map.open;
  return <span className={clsx("inline-flex rounded-md border px-1.5 py-0.5 text-[11px]", cls)}>{label}</span>;
}

export function PrStateChip({ state, draft, review, checks }: { state: string; draft: number; review: string | null; checks: string | null }) {
  let icon = <GitPullRequest size={12} />;
  let label = "Open";
  let cls = "text-[#006c10] bg-[#effaf1] border-[#bfe5c5]";
  if (state === "MERGED") {
    icon = <GitMerge size={12} />;
    label = "Merged";
    cls = "text-[#5b4bd6] bg-[#f5f3ff] border-[#dcd7fb]";
  } else if (state === "CLOSED") {
    label = "Closed";
    cls = "text-zinc-500 bg-zinc-50 border-zinc-200";
  } else if (draft) {
    icon = <GitPullRequestDraft size={12} />;
    label = "Draft";
    cls = "text-zinc-600 bg-zinc-50 border-zinc-200";
  } else if (review === "APPROVED") label = "Approved";
  else if (review === "CHANGES_REQUESTED") {
    label = "Changes requested";
    cls = "text-[#b54708] bg-[#fef1ea] border-[#fbd5c0]";
  } else label = "Review requested";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={clsx("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px]", cls)}>
        {icon}
        {label}
      </span>
      {state === "OPEN" && checks && <ChecksIcon state={checks} />}
    </span>
  );
}

export function ChecksIcon({ state }: { state: string }) {
  if (state === "SUCCESS") return <CircleCheck size={14} className="text-good" aria-label="Checks passing" />;
  if (state === "FAILURE" || state === "ERROR") return <CircleX size={14} className="text-critical" aria-label="Checks failing" />;
  return <CircleDot size={14} className="text-warning" aria-label="Checks pending" />;
}

export function LanguageBar({ languages }: { languages: { name: string; color: string | null; pct: number }[] }) {
  if (!languages.length) return null;
  return (
    <div>
      <div className="flex h-1.5 gap-[2px] overflow-hidden rounded-full">
        {languages.map((l) => (
          <span key={l.name} style={{ width: `${l.pct}%`, background: l.color ?? "#d4d4d8" }} title={`${l.name} ${l.pct}%`} />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
        {languages.slice(0, 4).map((l) => (
          <span key={l.name} className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: l.color ?? "#d4d4d8" }} />
            {l.name} <span className="text-faint">{l.pct}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="card flex flex-col items-start gap-1 px-5 py-6">
      <div className="text-[13.5px] text-ink">{title}</div>
      {children && <div className="text-[12.5px] text-muted">{children}</div>}
    </div>
  );
}

export function Tabs({ tabs, active, base }: { tabs: { key: string; label: string; count?: number }[]; active: string; base: string }) {
  return (
    <div className="mb-6 flex gap-1 border-b border-line">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={`${base}?tab=${t.key}`}
          className={clsx(
            "-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors",
            active === t.key ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1.5 text-[11px] text-faint">{t.count}</span>}
        </Link>
      ))}
    </div>
  );
}

export const ECOSYSTEM_LABEL: Record<string, string> = {
  npm: "Node / JS",
  Packagist: "PHP",
  Go: "Go",
  Maven: "Java",
  PyPI: "Python",
  RubyGems: "Ruby",
  "crates.io": "Rust",
};

export function GithubIcon({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 .5C5.65.5.5 5.65.5 12.02c0 5.09 3.29 9.4 7.86 10.93.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.53 11.53 0 0 0 23.5 12.02C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}
