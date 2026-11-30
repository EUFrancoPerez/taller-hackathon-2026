/** Prints every Jira project with its board URL(s): npm run jira:boards */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const base = (process.env.JIRA_BASE_URL ?? "").replace(/\/+$/, "");
  const auth = "Basic " + Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
  const get = async (p: string) => {
    const r = await fetch(base + p, { headers: { authorization: auth, accept: "application/json" } });
    if (!r.ok) throw new Error(`${p} → ${r.status}`);
    return r.json();
  };
  const projects = (await get("/rest/api/3/project/search?maxResults=100")).values as any[];
  const out = [];
  for (const p of projects) {
    const boards = (await get(`/rest/agile/1.0/board?projectKeyOrId=${p.key}`)).values as any[];
    const companyManaged = p.style === "classic";
    out.push({
      key: p.key,
      name: p.name,
      style: p.style,
      project: `${base}/browse/${p.key}`,
      boards: boards.map((b) => ({
        id: b.id,
        name: b.name,
        type: b.type,
        url: `${base}/jira/software/${companyManaged ? "c/" : ""}projects/${p.key}/boards/${b.id}`,
      })),
    });
  }
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
