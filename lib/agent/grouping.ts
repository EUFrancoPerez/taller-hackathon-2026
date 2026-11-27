import { db } from "../db/client";
import { generateJson } from "../llm/claude";

const COLORS = ["#7c6cf2", "#22c3d6", "#f59e0b", "#ef4466", "#10b981", "#3b82f6", "#ec4899", "#eab308", "#14b8a6", "#8b5cf6"];

interface RepoRow {
  id: number;
  name: string;
  description: string | null;
  primary_language: string | null;
  topics: string | null;
}

interface Group {
  name: string;
  tech: string;
  description: string;
  repos: string[];
  jira_keys: string[];
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Deterministic grouping: repos sharing a name prefix go together; Jira projects attach by name hints. */
function heuristicGroups(repos: RepoRow[], jira: { key: string; name: string }[]): Group[] {
  const byPrefix = new Map<string, RepoRow[]>();
  for (const r of repos) {
    const prefix = (r.name.replace(/^[._-]+/, "").split(/[-_.]/)[0] || r.name).toLowerCase();
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), r]);
  }
  return [...byPrefix.entries()].map(([prefix, rs]) => {
    const langs = [...new Set(rs.map((r) => r.primary_language).filter(Boolean))];
    const keys = jira
      .filter((j) => j.name.toLowerCase().includes(prefix) || prefix.startsWith(j.key.toLowerCase()) || rs.some((r) => r.name.toLowerCase().includes(j.name.toLowerCase().split(" ")[0])))
      .map((j) => j.key);
    return {
      name: prefix.charAt(0).toUpperCase() + prefix.slice(1),
      tech: langs.join(", ") || "Mixed",
      description: rs.map((r) => r.description).filter(Boolean)[0] ?? `${rs.length} repositories`,
      repos: rs.map((r) => r.name),
      jira_keys: keys,
    };
  });
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["projects"],
  properties: {
    projects: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "tech", "description", "repos", "jira_keys"],
        properties: {
          name: { type: "string" },
          tech: { type: "string" },
          description: { type: "string" },
          repos: { type: "array", items: { type: "string" } },
          jira_keys: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};

/** Organise repos + Jira projects into Chiron "Project & Tech" groups. Manual projects are never overwritten. */
export async function groupProjects(log: (m: string) => void): Promise<number> {
  const repos = db.prepare("SELECT id, name, description, primary_language, topics FROM repos WHERE archived = 0").all() as RepoRow[];
  const jira = db.prepare("SELECT key, name FROM jira_projects").all() as { key: string; name: string }[];
  if (!repos.length) return 0;

  let groups: Group[] | null = null;
  const ai = await generateJson<{ projects: Group[] }>(
    "grouping",
    "You organise an engineering organisation's code repositories and Jira projects into product-level groups called 'Project & Tech', so AI engineers can see where to help. Use concise product names (2-3 words), a short tech stack summary (e.g. 'Node.js, TypeScript'), and a one-sentence description. Every repository must appear in exactly one project. Attach Jira project keys to the project they most likely belong to (a key may be left out if nothing fits).",
    `Repositories:\n${repos
      .map((r) => `- ${r.name} | lang: ${r.primary_language ?? "?"} | topics: ${r.topics ?? "[]"} | ${r.description ?? ""}`)
      .join("\n")}\n\nJira projects:\n${jira.map((j) => `- ${j.key}: ${j.name}`).join("\n") || "(none)"}`,
    SCHEMA,
  );
  if (ai?.projects?.length) {
    groups = ai.projects;
    log(`Claude grouped ${repos.length} repos into ${groups.length} projects`);
  } else {
    groups = heuristicGroups(repos, jira);
    log(`Grouped ${repos.length} repos into ${groups.length} projects (heuristic)`);
  }

  const repoByName = new Map(repos.map((r) => [r.name, r.id]));
  const tx = db.transaction(() => {
    const autoIds = (db.prepare("SELECT id FROM projects WHERE source = 'auto'").all() as { id: number }[]).map((r) => r.id);
    // clear auto assignments; manual projects keep their repos
    for (const id of autoIds) {
      db.prepare("UPDATE repos SET project_id = NULL WHERE project_id = ?").run(id);
      db.prepare("UPDATE jira_projects SET project_id = NULL WHERE project_id = ?").run(id);
    }
    db.prepare("DELETE FROM projects WHERE source = 'auto'").run();
    const existing = db.prepare("SELECT COUNT(*) AS c FROM projects").get() as { c: number };
    groups!.forEach((g, i) => {
      let slug = slugify(g.name) || `project-${i}`;
      if (db.prepare("SELECT 1 FROM projects WHERE slug = ?").get(slug)) slug = `${slug}-${i}`;
      const info = db
        .prepare("INSERT INTO projects (slug, name, tech, description, color, source) VALUES (?, ?, ?, ?, ?, 'auto')")
        .run(slug, g.name, g.tech, g.description, COLORS[(existing.c + i) % COLORS.length]);
      const pid = Number(info.lastInsertRowid);
      for (const rn of g.repos) {
        const rid = repoByName.get(rn);
        if (rid) db.prepare("UPDATE repos SET project_id = ? WHERE id = ? AND project_id IS NULL").run(pid, rid);
      }
      for (const k of g.jira_keys) db.prepare("UPDATE jira_projects SET project_id = ? WHERE key = ? AND project_id IS NULL").run(pid, k);
    });
    // anything Claude forgot lands in "Other"
    const orphans = db.prepare("SELECT COUNT(*) AS c FROM repos WHERE project_id IS NULL AND archived = 0").get() as { c: number };
    if (orphans.c > 0) {
      const info = db
        .prepare("INSERT INTO projects (slug, name, tech, description, color, source) VALUES ('other', 'Other', 'Mixed', 'Repositories not yet assigned to a project', '#9ca3af', 'auto') ON CONFLICT(slug) DO UPDATE SET name = name RETURNING id")
        .get() as { id: number };
      db.prepare("UPDATE repos SET project_id = ? WHERE project_id IS NULL").run(info.id);
    }
  });
  tx();
  return groups.length;
}
