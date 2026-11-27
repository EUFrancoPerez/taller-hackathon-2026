import { notFound } from "next/navigation";
import { FindingsTable } from "@/components/FindingsTable";
import { SeverityByEcosystemChart } from "@/components/charts";
import { PageHeader, Section, ECOSYSTEM_LABEL } from "@/components/ui";
import { getProject, listFindings, severityByEcosystem } from "@/lib/queries";

export default async function ProjectVulns({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ page?: string }> }) {
  const { slug } = await params;
  const { page } = await searchParams;
  const project = getProject(slug);
  if (!project) notFound();
  const findings = listFindings({ projectId: project.id });
  const sev = severityByEcosystem(project.id).map((r) => ({ ...r, ecosystem: ECOSYSTEM_LABEL[r.ecosystem] ?? r.ecosystem }));
  return (
    <>
      <PageHeader title="Vulnerabilities" badge={project.name} subtitle="Known advisories affecting this project's dependencies. Open an issue, or a draft PR that bumps to the fixed version." />
      {sev.length > 0 && (
        <Section title="By ecosystem">
          <div className="card max-w-[640px] p-4">
            <SeverityByEcosystemChart data={sev} />
          </div>
        </Section>
      )}
      <Section title="Findings" hint={`${findings.length}`}>
        <FindingsTable findings={findings} page={Number(page ?? 1)} pageHref={(n) => `/projects/${slug}/vulnerabilities?page=${n}`} />
      </Section>
    </>
  );
}
