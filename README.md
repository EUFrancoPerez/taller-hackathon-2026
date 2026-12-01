# Chiron · CVS & Vulnerabilities

Taller Hackathon 2026. This entry merges two Chiron projects:

- **CHIRON: Connect Work Orders With all CVS Repos and Jira Dashboard**
- **Stop Vulnerabilities**

It is an **agent** that takes a GitHub organization and a Jira URL. It crawls every repository (PRs, issues, languages, dependency manifests and lockfiles) and every Jira project and ticket, and stores the results in a **local Chiron-style web platform**:

- **Project & Tech**: Claude groups repos and Jira projects into product-level projects.
- **CVS**: per project, every repo with a visual dashboard covering PR review/CI status, throughput, issues, Jira board and vulnerabilities.
- **Work Orders** (per project and org-wide): a board by default (Backlog / To Do / In Progress / In Review / Done) of Jira tickets linked to the PRs that implement them, with each PR's review/CI state. Keys are found in PR titles, branches and bodies. An in-progress ticket with an open, ready PR shows as *In Review*. The Tracking, Linked and Gaps tabs flag "open PRs without ticket" and "in progress with no PR".
- **Vulnerabilities**: current critical/high advisories for PHP, Node/JS, Go, Java, Python, Ruby and Rust. Every dependency is matched against [OSV.dev](https://osv.dev) and the GitHub Advisory Database, and each finding has **Open issue** / **Open PR** buttons. Claude drafts the text, and you review it in a modal before anything is posted. PRs are opened as drafts. They bump the manifest to the highest fixed version within the installed major, so one PR clears every advisory on that package.
- **Breaking companies now (threat radar)**: [CISA Known Exploited Vulnerabilities](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) (CVEs confirmed as exploited in real attacks, ransomware use, CISA fix deadline) plus [EPSS](https://www.first.org/epss/) (probability of exploitation in the next 30 days). Each exploited CVE is mapped to packages through the GitHub Advisory Database and matched against every repo: "N repos affected" with fix buttons, "check PHP/Java/… runtime" for language-runtime CVEs, or "not affected". Findings everywhere are prioritised in this order: exploited, then ransomware, then severity, then EPSS.
- **Chiron chat**: Claude answers questions over the crawled data using local tools (including "what's being exploited that hits us?").

## Run it

Requires Node 22. GitHub auth is taken from `gh auth token`, or set `GITHUB_TOKEN`.

> Pinned for Node 22.9: `better-sqlite3@11`, `tailwindcss@4.1` and `vitest@3`. Newer majors need Node ≥ 22.12.

```bash
npm install
cp .env.local.example .env.local   # add ANTHROPIC_API_KEY (+ optional Jira creds)
npm run dev                        # http://localhost:3000 → Agent → Run agent
```

Headless crawl:

```bash
npm run agent -- --org <github-org> [--jira https://acme.atlassian.net]
```

**Two-way Jira:** drag a card on any Work Orders board and Chiron drives the real Jira workflow (`POST /api/jira/move`). Status transitions are chosen by status category, so it works with any Jira language. Moving to Backlog takes the ticket out of the sprint, and moving out of Backlog puts it into the active sprint. If Jira rejects a move, the card snaps back and shows the reason. **Everything is a work order:** Open issue / Open PR on a finding creates a Jira work order by default (or reuses the one for that dependency). The ticket key goes into the GitHub title, so a finding's issue and its fix PR share one ticket. In the Work Orders → Gaps tab, *Work order* / *Track all* turn untracked PRs and issues into linked Jira tickets in the right column. Creation is safe to retry: an idempotency label on each ticket plus upserted remote links. **Matching columns:** `npm run jira:align` adds an *In Review* status, workflow transition and board column to company-managed Jira boards, so Jira shows the same columns as Chiron (Backlog is Jira's backlog list on Scrum boards). `npm run jira:verify` compares every ticket's column in Jira and Chiron. Projects whose workflow has a review status follow Jira exactly. For workflows without one, Chiron shows a ticket as In Review when it's in progress and its PR is open. Jira stays fresh without a full crawl. Work Orders, project and repo pages sync tickets changed since the last sync whenever that sync is over 60s old, and the board has a **Sync now** button (`POST /api/jira/sync`). Jira Cloud's search index can take about 15s to reflect a ticket move.

Threat intel (CISA KEV, EPSS, KEV → package mapping) refreshes as an agent phase, and on page load whenever it's older than 1 hour. The refresh runs in the background, so pages never wait on it once cached. Run it manually with `npm run intel`.

Without `JIRA_EMAIL` / `JIRA_API_TOKEN`, the agent seeds realistic demo Jira data. Without `ANTHROPIC_API_KEY`, it falls back to heuristic grouping and templated issue/PR text.

## Demo org

1. Create a throwaway org in the GitHub UI (the API can't create orgs).
2. `npm run seed:demo -- --org <org>` creates 6 **public** repos pinned to known-vulnerable deps (lodash 4.17.15, axios 0.21.0, log4j 2.14.1, jackson-databind 2.9.8, guzzle 7.4.0, gin 1.6.0, requests 2.19.0, …). It also opens PRs whose titles carry Jira keys (`SHOP-12`, `BILL-7`, `GW-3`, …) that match the seeded Jira board.
3. Optional real Jira: set `JIRA_BASE_URL` / `JIRA_EMAIL` / `JIRA_API_TOKEN` in `.env.local`, then run `npm run seed:jira` (add `--reset` to recreate). It creates the `SHOP`, `BILL`, `GW`, `PORT` and `DATA` projects, tickets whose keys match the demo PRs, an active sprint per project, and remote links to the PRs. It works with any Jira UI language.
4. `npm run agent -- --org <org>`, or use the Agent page.

### Demo script
1. **Agent**: enter the org and hit *Run agent*. Watch the pipeline and live log.
2. **Overview**: KPIs, Project & Tech cards, findings by ecosystem, PR throughput.
3. **Project → CVS → repo**: PR states (draft / review requested / changes requested / approved, CI ✓✗), Jira tab, vulnerabilities tab.
4. **Project → Work Orders**: the board in Chiron's execution layout, with linked PR chips (review/CI state), then the Tracking / Gaps tabs.
5. **Vulnerabilities → Breaking companies now**: Log4Shell (ransomware, EPSS 99.99%) and HTTP/2 Rapid Reset hit the demo repos, and a PHP runtime CVE flags `legacy-portal`. Then filter by ecosystem/severity, or switch to *Latest advisories*. Pick log4j on `billing-service` → **Open PR** → review the Claude draft + diff → *Create pull request*.
6. **Chiron chat**: "Which repos have critical vulnerabilities and is there a fix?"

## Architecture

```
app/                    Next.js 15 App Router (UI + API routes)
  api/crawl             start a run (fire-and-forget) + poll logs
  api/findings/[id]     GET = Claude-drafted preview, POST = create issue / draft PR
  api/chat              Claude tool runner over the local DB
lib/agent/              the crawler
  github.ts             GraphQL repo list + per-repo PRs/issues, git tree manifest scan
  manifests/            package(-lock).json, composer.(json|lock), go.mod, pom.xml,
                        requirements*.txt, uv.lock, poetry.lock, Gemfile.lock, Cargo.lock
  osv.ts                OSV querybatch + vuln details, severity + fixed-version resolution
  advisories.ts         GitHub global advisories feed (critical/high per ecosystem)
  jira.ts / jira-seed   Jira Cloud REST (search/jql) or deterministic demo seed
  linker.ts             Jira key ⇄ PR linking
  grouping.ts           Project & Tech grouping (Claude structured output, heuristic fallback)
lib/actions/            manifest bumpers (npm incl. overrides, composer, go.mod, maven props, pip) + GitHub writes
lib/llm/claude.ts       claude-opus-5-5, adaptive thinking, server-side refusal fallback, cost tracking
data/chiron.db          SQLite (better-sqlite3)
```

Tests: `npm test` (parsers, range matching, linker, bumpers). `npm run typecheck`, `npm run lint`.
