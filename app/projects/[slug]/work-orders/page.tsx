import { notFound } from "next/navigation";
import { WorkOrdersView } from "@/components/WorkOrdersView";
import { PageHeader } from "@/components/ui";
import { getProject, jiraProjects, listJira, listPrs } from "@/lib/queries";
import { ensureFreshJira } from "@/lib/agent/jira";
import { untrackedIssues } from "@/lib/agent/workorders";

export default async function ProjectWorkOrders({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { slug } = await params;
  const { tab = "board" } = await searchParams;
  await ensureFreshJira();
  const project = getProject(slug);
  if (!project) notFound();
  const jp = jiraProjects(project.id);
  return (
    <>
      <PageHeader
        title="Work Orders"
        badge={project.name}
        subtitle={`Tickets from ${jp.map((j) => j.key).join(", ") || "linked PRs"} tracked against this project's pull requests: who owns each one, which PR implements it, its review and CI state, and what's missing.${jp.some((j) => j.source === "seed") ? " (demo Jira data)" : ""}`}
      />
      <WorkOrdersView tickets={listJira({ projectId: project.id })} openPrs={listPrs({ projectId: project.id, state: "OPEN" })} base={`/projects/${slug}/work-orders`} tab={tab} untrackedIssues={untrackedIssues(project.id)} />
    </>
  );
}
