/**
 * Seeds a throwaway GitHub org with repos pinned to known-vulnerable dependencies,
 * plus PRs/issues that reference Jira keys, so the Chiron demo always has hits.
 *
 *   npm run seed:demo -- --org <throwaway-org>
 *
 * Creates PUBLIC repos (draft PRs need public repos on free orgs). Safe to re-run: existing repos are skipped.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

interface DemoRepo {
  name: string;
  description: string;
  topics: string[];
  files: Record<string, string>;
  prs: { title: string; branch: string; body: string; draft?: boolean }[];
  issues: { title: string; body: string; labels?: string[] }[];
}

const pkg = (name: string, deps: Record<string, string>) =>
  JSON.stringify({ name, version: "1.0.0", private: true, main: "index.js", scripts: { start: "node index.js" }, dependencies: deps }, null, 2) + "\n";

const REPOS: DemoRepo[] = [
  {
    name: "shop-api",
    description: "Shop Platform REST API (Node.js / Express)",
    topics: ["shop", "nodejs", "api"],
    files: {
      "package.json": pkg("shop-api", { express: "4.17.1", lodash: "4.17.15", axios: "0.21.0", jsonwebtoken: "8.5.1" }),
      "index.js": `const express = require("express");\nconst _ = require("lodash");\nconst app = express();\napp.get("/health", (_req, res) => res.json({ ok: true }));\napp.listen(3000);\n`,
    },
    prs: [
      { title: "SHOP-12: add cart endpoint", branch: "feature/SHOP-12-cart-endpoint", body: "Implements `POST /cart` and `GET /cart/:id`.\n\nJira: SHOP-12" },
      { title: "Refactor error middleware", branch: "chore/error-middleware", body: "Centralises error handling." },
    ],
    issues: [
      { title: "Cart totals rounding error for 3-decimal currencies", body: "KWD prices are rounded to 2 decimals.", labels: ["bug"] },
      { title: "Add OpenAPI spec", body: "Generate an OpenAPI 3 document for the public endpoints.", labels: ["enhancement"] },
    ],
  },
  {
    name: "shop-web",
    description: "Shop storefront (JavaScript)",
    topics: ["shop", "frontend", "javascript"],
    files: {
      "package.json": pkg("shop-web", { minimist: "1.2.0", "node-fetch": "2.6.0", "decode-uri-component": "0.2.0" }),
      "index.js": `const fetch = require("node-fetch");\nconsole.log("storefront");\n`,
    },
    prs: [{ title: "SHOP-15 product listing page with filters", branch: "SHOP-15-product-filters", body: "Adds price + category filters to the listing page.", draft: true }],
    issues: [{ title: "Images not lazy-loaded on listing page", body: "LCP is 4.1s on 3G.", labels: ["performance"] }],
  },
  {
    name: "billing-service",
    description: "Billing & invoicing service (Java / Spring)",
    topics: ["billing", "java", "spring"],
    files: {
      "pom.xml": `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.demo</groupId>
  <artifactId>billing-service</artifactId>
  <version>1.0.0</version>
  <properties>
    <java.version>17</java.version>
    <log4j.version>2.14.1</log4j.version>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.apache.logging.log4j</groupId>
      <artifactId>log4j-core</artifactId>
      <version>\${log4j.version}</version>
    </dependency>
    <dependency>
      <groupId>com.fasterxml.jackson.core</groupId>
      <artifactId>jackson-databind</artifactId>
      <version>2.9.8</version>
    </dependency>
    <dependency>
      <groupId>org.springframework</groupId>
      <artifactId>spring-core</artifactId>
      <version>5.3.17</version>
    </dependency>
  </dependencies>
</project>
`,
      "src/main/java/com/demo/App.java": `package com.demo;\n\npublic class App {\n  public static void main(String[] args) {\n    System.out.println("billing");\n  }\n}\n`,
    },
    prs: [{ title: "BILL-7: generate monthly invoice PDFs", branch: "feature/BILL-7-invoice-pdf", body: "Adds a nightly job that renders invoices to PDF." }],
    issues: [{ title: "Tax rounding differs from finance report", body: "Off by 0.01 on ~2% of invoices.", labels: ["bug"] }],
  },
  {
    name: "legacy-portal",
    description: "Legacy customer portal (PHP / Laravel)",
    topics: ["portal", "php", "laravel"],
    files: {
      "composer.json": JSON.stringify({ name: "demo/legacy-portal", require: { php: "^8.0", "guzzlehttp/guzzle": "7.4.0", "laravel/framework": "8.0.0" } }, null, 4) + "\n",
      "public/index.php": `<?php\necho "legacy portal";\n`,
    },
    prs: [{ title: "PORT-9: harden login against brute force", branch: "PORT-9-login-throttle", body: "Adds rate limiting + lockout on /login." }],
    issues: [{ title: "Session cookie missing SameSite", body: "Set SameSite=Lax on the session cookie.", labels: ["security"] }],
  },
  {
    name: "gateway",
    description: "API gateway (Go / gin)",
    topics: ["gateway", "go"],
    files: {
      "go.mod": `module github.com/demo/gateway\n\ngo 1.20\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.6.0\n\tgithub.com/dgrijalva/jwt-go v3.2.0+incompatible\n\tgolang.org/x/net v0.0.0-20210226172049-e18ecbb05110\n)\n`,
      "main.go": `package main\n\nimport "github.com/gin-gonic/gin"\n\nfunc main() {\n\tr := gin.Default()\n\tr.GET("/health", func(c *gin.Context) { c.JSON(200, gin.H{"ok": true}) })\n\tr.Run()\n}\n`,
    },
    prs: [{ title: "GW-3 per-tenant rate limiting", branch: "feature/GW-3-rate-limit", body: "Token bucket per tenant id." }],
    issues: [{ title: "Upstream timeouts not propagated", body: "Gateway returns 502 instead of 504.", labels: ["bug"] }],
  },
  {
    name: "ml-scoring",
    description: "Risk scoring model service (Python)",
    topics: ["ml", "python", "data"],
    files: {
      "requirements.txt": "requests==2.19.0\nPyYAML==5.3\nJinja2==2.10\nflask==1.0\n",
      "app.py": `from flask import Flask\napp = Flask(__name__)\n\n@app.get("/health")\ndef health():\n    return {"ok": True}\n`,
    },
    prs: [{ title: "DATA-4: retrain risk scoring model", branch: "DATA-4-retrain", body: "New features + retrain on Q3 data." }],
    issues: [{ title: "Model drift alert threshold too sensitive", body: "Alerts fire daily.", labels: ["ml"] }],
  },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const i = process.argv.indexOf("--org");
  const org = i >= 0 ? process.argv[i + 1] : undefined;
  if (!org) {
    console.error("usage: npm run seed:demo -- --org <throwaway-org>");
    process.exit(1);
  }
  const { gh } = await import("../lib/github");
  const api = gh();
  const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

  for (const r of REPOS) {
    const exists = await api.repos.get({ owner: org, repo: r.name }).then(
      () => true,
      () => false,
    );
    if (exists) {
      console.log(`• ${r.name} exists, skipping`);
      continue;
    }
    console.log(`+ creating ${org}/${r.name}`);
    await api.repos.createInOrg({ org, name: r.name, description: r.description, private: false, auto_init: true });
    await sleep(1500);
    await api.repos.replaceAllTopics({ owner: org, repo: r.name, names: r.topics });
    const { data: repo } = await api.repos.get({ owner: org, repo: r.name });
    const base = repo.default_branch;
    for (const [path, content] of Object.entries(r.files)) {
      await api.repos.createOrUpdateFileContents({ owner: org, repo: r.name, path, message: `add ${path}`, content: b64(content), branch: base });
    }
    for (const pr of r.prs) {
      const { data: ref } = await api.git.getRef({ owner: org, repo: r.name, ref: `heads/${base}` });
      await api.git.createRef({ owner: org, repo: r.name, ref: `refs/heads/${pr.branch}`, sha: ref.object.sha });
      await api.repos.createOrUpdateFileContents({
        owner: org,
        repo: r.name,
        path: `docs/${pr.branch.replace(/[^\w-]/g, "-")}.md`,
        message: pr.title,
        content: b64(`# ${pr.title}\n\n${pr.body}\n`),
        branch: pr.branch,
      });
      const { data } = await api.pulls.create({ owner: org, repo: r.name, title: pr.title, body: pr.body, head: pr.branch, base, draft: pr.draft ?? false });
      console.log(`  PR #${data.number} ${pr.title}`);
    }
    for (const is of r.issues) {
      const { data } = await api.issues.create({ owner: org, repo: r.name, title: is.title, body: is.body, labels: is.labels });
      console.log(`  issue #${data.number} ${is.title}`);
    }
  }
  console.log(`\nDone. Now run: npm run agent -- --org ${org}`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
