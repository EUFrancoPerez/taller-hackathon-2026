import { gh } from "../github";
import { MANIFEST_FILES, manifestKind } from "./manifests";

export interface GhPR {
  number: number;
  title: string;
  url: string;
  headRefName: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  author: { login: string; avatarUrl: string } | null;
  reviewDecision: string | null;
  additions: number;
  deletions: number;
  body: string;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  closedAt: string | null;
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] };
}

export interface GhIssue {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED";
  author: { login: string } | null;
  assignees: { nodes: { login: string }[] };
  labels: { nodes: { name: string }[] };
  comments: { totalCount: number };
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface GhRepo {
  name: string;
  nameWithOwner: string;
  description: string | null;
  url: string;
  isArchived: boolean;
  isPrivate: boolean;
  isFork: boolean;
  stargazerCount: number;
  pushedAt: string | null;
  primaryLanguage: { name: string } | null;
  languages: { edges: { size: number; node: { name: string; color: string | null } }[] };
  repositoryTopics: { nodes: { topic: { name: string } }[] };
  defaultBranchRef: { name: string } | null;
  pullRequests: { nodes: GhPR[] };
  issues: { nodes: GhIssue[] };
}

const REPO_FIELDS = /* GraphQL */ `
  name
  nameWithOwner
  description
  url
  isArchived
  isPrivate
  isFork
  stargazerCount
  pushedAt
  primaryLanguage { name }
  languages(first: 8, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
  repositoryTopics(first: 10) { nodes { topic { name } } }
  defaultBranchRef { name }
`;

const REPOS_QUERY = /* GraphQL */ `
  query ($org: String!, $cursor: String) {
    organization(login: $org) {
      repositories(first: 50, after: $cursor, orderBy: { field: PUSHED_AT, direction: DESC }) {
        pageInfo { hasNextPage endCursor }
        nodes { ${REPO_FIELDS} }
      }
    }
  }
`;

const REPO_DETAIL_QUERY = /* GraphQL */ `
  query ($owner: String!, $name: String!, $n: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequests(first: $n, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes {
          number title url headRefName state isDraft reviewDecision additions deletions body
          createdAt updatedAt mergedAt closedAt
          author { login avatarUrl }
          commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
        }
      }
      issues(first: $n, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes {
          number title url state createdAt updatedAt closedAt
          author { login }
          assignees(first: 3) { nodes { login } }
          labels(first: 6) { nodes { name } }
          comments { totalCount }
        }
      }
    }
  }
`;

/** Pages through every repo in the org (metadata only). Falls back to a user account if the login is not an org. */
export async function* fetchOrgRepos(org: string): AsyncGenerator<GhRepo[]> {
  let cursor: string | null = null;
  const owner = await ownerKind(org);
  const query = owner === "User" ? REPOS_QUERY.replace("organization(login: $org)", "user(login: $org)") : REPOS_QUERY;
  for (;;) {
    const res: any = await gh().graphql(query, { org, cursor });
    const conn = (res.organization ?? res.user).repositories;
    yield (conn.nodes as GhRepo[]).map((r) => ({ ...r, pullRequests: { nodes: [] }, issues: { nodes: [] } }));
    if (!conn.pageInfo.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
}

/** Recent PRs + issues for one repo; shrinks the page on GitHub 5xx (heavy PR bodies). */
export async function fetchRepoActivity(owner: string, name: string): Promise<Pick<GhRepo, "pullRequests" | "issues">> {
  for (const n of [40, 15, 5]) {
    try {
      const res: any = await gh().graphql(REPO_DETAIL_QUERY, { owner, name, n });
      return { pullRequests: res.repository.pullRequests, issues: res.repository.issues };
    } catch (e: any) {
      if (!(e.status >= 500) && !/timeout|502|504/i.test(String(e.message))) throw e;
    }
  }
  return { pullRequests: { nodes: [] }, issues: { nodes: [] } };
}

async function ownerKind(login: string): Promise<"Organization" | "User"> {
  const { data } = await gh().users.getByUsername({ username: login });
  return data.type === "Organization" ? "Organization" : "User";
}

export interface ManifestFile {
  path: string;
  fileName: string;
  content: string;
}

/** Finds supported manifests in the repo tree and downloads them. Lockfiles shadow their paired manifest in the same dir. */
export async function fetchManifests(owner: string, repo: string, branch: string): Promise<ManifestFile[]> {
  let tree: { path?: string; type?: string; size?: number; sha?: string }[] = [];
  try {
    const { data } = await gh().git.getTree({ owner, repo, tree_sha: branch, recursive: "true" });
    tree = data.tree;
  } catch (e: any) {
    if (e.status === 409 || e.status === 404) return []; // empty repo
    throw e;
  }
  const candidates = tree.filter((t) => {
    if (t.type !== "blob" || !t.path) return false;
    if (/(^|\/)(node_modules|vendor|\.git|dist|build|target|test|tests|fixtures|examples?)\//.test(t.path)) return false;
    if ((t.size ?? 0) > 5_000_000) return false;
    return manifestKind(t.path) !== null;
  });

  const paths = new Set(candidates.map((c) => c.path!));
  const selected = candidates
    .filter((c) => {
      const base = c.path!.split("/").pop()!;
      const dir = c.path!.slice(0, c.path!.length - base.length);
      // skip a manifest when its lockfile sits next to it
      const shadowedBy = Object.entries(MANIFEST_FILES).find(([, m]) => m.pairedManifest === base)?.[0];
      return !(shadowedBy && paths.has(dir + shadowedBy));
    })
    .slice(0, 40);

  const out: ManifestFile[] = [];
  for (const c of selected) {
    const { data } = await gh().git.getBlob({ owner, repo, file_sha: c.sha! });
    out.push({
      path: c.path!,
      fileName: manifestKind(c.path!)!,
      content: Buffer.from(data.content, data.encoding as BufferEncoding).toString("utf8"),
    });
  }
  return out;
}
