import Link from "next/link";
import { notFound } from "next/navigation";
import { GitPullRequest, CircleDot, Eye, CircleX, Lock } from "lucide-react";
import { LanguageBar, PageHeader, timeAgo, Empty } from "@/components/ui";
import { getProject, listRepos } from "@/lib/queries";

export default async function ProjectCvs({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = getProject(slug);
  if (!project) notFound();
  const repos = listRepos(project.id);
  return (
    <>
      <PageHeader title="Repositories" badge={project.name} subtitle="Every repository in this project with live PR, issue, CI and vulnerability status. Open one for its full dashboard." />
      {repos.length === 0 && <Empty title="No repositories in this project" />}
      <div className="grid grid-cols-2 gap-3">
        {repos.map((r) => (
          <Link key={r.id} href={`/repos/${r.full_name}`} className="card group p-5 transition-colors hover:border-zinc-300">
            <div className="flex items-start gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[15px] text-ink group-hover:text-accent">
                  {r.name} {r.is_private ? <Lock size={12} className="text-faint" /> : null}
                </div>
                <div className="mt-0.5 line-clamp-1 text-[12px] text-muted">{r.description ?? "No description"}</div>
              </div>
              <div className="ml-auto flex shrink-0 gap-1">
                {r.critical > 0 && <span className="rounded-md border border-[#f6caca] bg-[#fdecec] px-1.5 py-0.5 text-[11px] text-[#b42324]">{r.critical} critical</span>}
                {r.high > 0 && <span className="rounded-md border border-[#fbd5c0] bg-[#fef1ea] px-1.5 py-0.5 text-[11px] text-[#b54708]">{r.high} high</span>}
              </div>
            </div>
            <div className="mt-4">
              <LanguageBar languages={JSON.parse(r.languages ?? "[]")} />
            </div>
            <div className="mt-4 grid grid-cols-4 gap-2 border-t border-line pt-3 text-[11.5px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <GitPullRequest size={12} /> <span className="text-ink">{r.open_prs}</span> open
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Eye size={12} /> <span className="text-ink">{r.awaiting_review}</span> to review
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CircleX size={12} /> <span className={r.failing_ci ? "text-critical" : "text-ink"}>{r.failing_ci}</span> failing CI
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CircleDot size={12} /> <span className="text-ink">{r.open_issues}</span> issues
              </span>
            </div>
            <div className="mt-2 text-[11px] text-faint">
              {r.deps} dependencies · pushed {timeAgo(r.pushed_at)}
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
