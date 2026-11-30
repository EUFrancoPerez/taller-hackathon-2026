import { AgentConsole } from "@/components/AgentConsole";
import { PageHeader } from "@/components/ui";
import { getJiraUrl, getOrg, latestRun } from "@/lib/queries";
import { jiraConfigFromEnv } from "@/lib/agent/jira";
import { claudeEnabled } from "@/lib/llm/claude";

export default function AgentPage() {
  const run = latestRun() ?? null;
  return (
    <>
      <PageHeader
        title="Chiron Code Agent"
        badge="crawler + Claude"
        subtitle="Give the agent a GitHub organization and a Jira URL. It crawls every repository, pull request, issue and dependency manifest, plus every Jira project and ticket. Then it links work orders to PRs, matches dependencies against OSV.dev and groups everything into Project & Tech."
      />
      <AgentConsole
        defaultOrg={getOrg() ?? process.env.GITHUB_ORG ?? ""}
        defaultJira={getJiraUrl() ?? ""}
        jiraConfigured={Boolean(jiraConfigFromEnv(getJiraUrl()))}
        claudeConfigured={claudeEnabled()}
        lastRun={run}
      />
    </>
  );
}
