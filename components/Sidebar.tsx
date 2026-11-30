"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { LayoutGrid, GitBranch, ShieldAlert, Bot, Workflow, Plus, ChevronDown, Sparkles } from "lucide-react";
import { ProjectAvatar } from "./ui";

interface Props {
  org: string | null;
  projects: { slug: string; name: string; color: string; critical: number }[];
  running: boolean;
}

export function Sidebar({ org, projects, running }: Props) {
  const path = usePathname();
  const activeSlug = path.startsWith("/projects/") ? path.split("/")[2] : null;

  const top = [
    { href: "/", label: "Overview", Icon: LayoutGrid },
    { href: "/work-orders", label: "Work Orders", Icon: Workflow },
    { href: "/vulnerabilities", label: "Vulnerabilities", Icon: ShieldAlert },
    { href: "/agent", label: "Agent", Icon: Bot },
  ];

  return (
    <aside className="sticky top-0 flex h-screen w-[240px] shrink-0 flex-col px-3 pb-3 pt-5">
      <Link href="/" className="mb-5 flex items-center gap-2 px-2">
        <ChironMark />
        <span className="text-[21px] font-light tracking-tight text-ink">
          chiron<span className="text-accent">.</span>
        </span>
        <span className="ml-auto rounded border border-line bg-white px-1.5 py-0.5 text-[10px] text-muted">code</span>
      </Link>

      <div className="mb-4 flex items-center gap-2 px-2">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#f97316] text-[10px] font-medium text-white">
          {(org ?? "?")[0]?.toUpperCase()}
        </span>
        <span className="truncate text-[13.5px] font-normal text-ink">{org ?? "No org connected"}</span>
        <ChevronDown size={14} className="ml-auto text-muted" />
      </div>

      <nav className="mb-4 space-y-0.5">
        {top.map(({ href, label, Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              className={clsx(
                "flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors",
                active ? "bg-[#ececef] text-ink" : "text-zinc-600 hover:bg-[#efeff1]",
              )}
            >
              <Icon size={15} strokeWidth={1.6} />
              {label}
              {href === "/agent" && running && <span className="ml-auto h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}
            </Link>
          );
        })}
      </nav>

      <div className="label-xs mb-1.5 px-2">Projects</div>
      <div className="scroll-thin -mx-1 flex-1 overflow-y-auto px-1">
        {projects.length === 0 && <div className="px-2 py-1 text-[12px] text-faint">Run the agent to discover projects</div>}
        {projects.map((p) => {
          const open = p.slug === activeSlug;
          return (
            <div key={p.slug}>
              <Link
                href={`/projects/${p.slug}`}
                className={clsx("flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors hover:bg-[#efeff1]", open ? "text-ink" : "text-zinc-700")}
              >
                <ProjectAvatar name={p.name} color={p.color} />
                <span className="truncate">{p.name}</span>
                {p.critical > 0 && (
                  <span className="ml-auto rounded bg-[#fdecec] px-1 text-[10px] text-[#b42324]" title={`${p.critical} critical findings`}>
                    {p.critical}
                  </span>
                )}
              </Link>
              {open && <ProjectSubnav slug={p.slug} path={path} />}
            </div>
          );
        })}
        <Link href="/agent" className="mt-1 flex items-center gap-2.5 px-2 py-1.5 text-[13px] text-muted hover:text-ink">
          <Plus size={14} /> Connect source
        </Link>
      </div>

      <Link href="/agent" className="card mt-3 flex items-center justify-center gap-2 py-2 text-[13px] text-zinc-700 hover:border-zinc-300">
        <Sparkles size={14} className="text-accent" />
        <span className="font-light">
          chiron <span className="font-normal">agents</span>
        </span>
      </Link>
    </aside>
  );
}

function ProjectSubnav({ slug, path }: { slug: string; path: string }) {
  const items = [
    { href: `/projects/${slug}`, label: "Overview", Icon: LayoutGrid, exact: true },
    { href: `/projects/${slug}/cvs`, label: "Repositories", Icon: GitBranch },
    { href: `/projects/${slug}/work-orders`, label: "Work Orders", Icon: Workflow },
    { href: `/projects/${slug}/vulnerabilities`, label: "Vulnerabilities", Icon: ShieldAlert },
  ];
  return (
    <div className="mb-1 ml-3 space-y-0.5 py-0.5">
      {items.map(({ href, label, Icon, exact }) => {
        const active = exact ? path === href : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            className={clsx(
              "flex items-center gap-2.5 rounded-lg px-2 py-1 text-[12.5px] transition-colors",
              active ? "bg-[#ececef] font-normal text-ink" : "text-zinc-500 hover:bg-[#efeff1]",
            )}
          >
            <Icon size={13} strokeWidth={1.6} />
            {label}
          </Link>
        );
      })}
    </div>
  );
}

function ChironMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" className="text-zinc-700" aria-hidden>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 2.5c3 3 3 16 0 19M12 2.5c-3 3-3 16 0 19M2.5 12h19M4.5 7h15M4.5 17h15" />
    </svg>
  );
}
