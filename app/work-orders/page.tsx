import { WorkOrdersView } from "@/components/WorkOrdersView";
import { PageHeader } from "@/components/ui";
import { listJira, listPrs } from "@/lib/queries";
import { ensureFreshJira } from "@/lib/agent/jira";
import { untrackedIssues } from "@/lib/agent/workorders";

export default async function WorkOrders({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab = "board" } = await searchParams;
  await ensureFreshJira();
  return (
    <>
      <PageHeader
        title="Work Orders"
        badge="Jira ⇄ code · all projects"
        subtitle="Every Jira ticket next to the pull requests that implement it. Keys are found in PR titles, branches and descriptions. Gaps on either side are flagged so AI engineers know where to help."
      />
      <WorkOrdersView tickets={listJira()} openPrs={listPrs({ state: "OPEN" })} base="/work-orders" tab={tab} untrackedIssues={untrackedIssues()} />
    </>
  );
}
