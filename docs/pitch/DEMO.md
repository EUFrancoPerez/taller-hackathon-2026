# Chiron demo run sheet (7 minutes)

Pairs with the 6-slide deck `Chiron-Pitch-Summary.pdf`. Present slides 1–3, run the demo on slide 4, close with slides 5–6.

## Before the meeting (15 min)

1. **Start the app in production mode** (faster than dev mode):
   ```bash
   npm run build && npm run start      # http://localhost:3000
   ```
2. **Refresh the data:** Agent page → *Run agent* (about 1 min). Threat intel and Jira also refresh on page load.
3. **Open these tabs, in this order:**
   1. Chiron → Overview `http://localhost:3000/`
   2. Chiron → Vulnerabilities `/vulnerabilities`
   3. Chiron → gateway repo, Vulnerabilities tab `/repos/throwaway-hackathon-2026/gateway?tab=vulnerabilities`
   4. Chiron → Billing Service → Work Orders `/projects/billing-service/work-orders`
   5. Jira BILL board (logged in): https://perezfrancoezequiel94.atlassian.net/jira/software/c/projects/BILL/boards/8
   6. GitHub, the Log4j fix PR: https://github.com/throwaway-hackathon-2026/billing-service/pull/4
4. Click through each Chiron tab once so the pages are already loaded.
5. **Check the demo cards:** BILL-9 is in **To Do** on both boards, and the gateway `golang.org/x/net` finding shows an **Open PR** button (not "PR ↗").

## The demo

| Time | Show | Click | Say |
|---|---|---|---|
| 0:00 | **Overview** | Nothing | "This is a real GitHub org and a real Jira. The top row is what attackers are exploiting this week that **hits our code**: Log4Shell, linked to ransomware. Below, Claude has grouped the repos into products." |
| 0:45 | **Vulnerabilities → Breaking companies now** | Scroll the first 3 cards | "Everything here comes from **CISA's Known Exploited list** plus exploit-probability scores. 187 findings, but only **3** are actually exploited. That's where engineers should spend this week. Everything else says *not affected*, and that's evidence too." |
| 1:45 | **gateway → Vulnerabilities** | **Open PR** on `golang.org/x/net` | "Instead of a ticket saying *upgrade x/net*, Chiron writes the fix. **One change clears 30 advisories**, including HTTP/2 Rapid Reset. Here's the diff, and Claude drafted the description." |
| 2:30 | The confirm window | Point at the checkbox, click **Create pull request** | "Nothing is posted until a human approves. The checkbox creates the **Jira work order** too, with its key in the PR title." |
| 3:00 | The success message | Open the PR link | "Real PR on GitHub, and a real Jira ticket linked to it." |
| 3:30 | **Billing Service → Work Orders** | Point at **BILL-14** (PR + issue chips) | "Every PR and issue is a work order. Same columns as Jira. The Log4Shell issue and its fix PR share one ticket, so the audit trail is complete." |
| 4:15 | Same board | **Drag BILL-9 To Do → In Progress**, then switch to the **Jira tab** and refresh | "It's two-way. I moved it in Chiron, and Jira moved too: status *and* sprint. It works in any workflow language, even this Spanish site." |
| 5:15 | **Chiron chat** (bottom right) | Ask: *"What is being exploited in the wild that affects us, and what should we fix first?"* | (It takes about 10s, so keep talking.) "Leaders can ask in plain language. It only reads our data, so it cites repos, CVEs and deadlines instead of guessing." |
| 6:15 | The answer | Nothing | "Log4j first because of ransomware, then Rapid Reset, then check the PHP runtime before CISA's deadline. That's the plan for the week, in one answer." |
| 6:45 | Back to **slide 5** | | "Here's what we measured…" |

## If something fails

- **App slow or down:** stay on slide 4. Its screenshots cover every step; talk over them.
- **"Open PR" already used on gateway** (it was posted in a rehearsal): use a different finding with an *Open PR* button, e.g. `shop-api` → `axios` or `jsonwebtoken`, or `legacy-portal` → `guzzlehttp/guzzle`.
- **Jira doesn't show the move yet:** refresh once more. Board views can take a few seconds. Moves made from Chiron are instant in Jira's API.
- **Chat is slow (>20s):** keep talking about slide 5 and come back to it.

## After rehearsals (reset)

- Drag **BILL-9** back to **To Do**.
- PRs and issues posted during rehearsal stay on GitHub, and their tickets stay in Jira. That's fine; it shows activity. To remove them, close the PR/issue on GitHub and move the ticket to Done.

## Likely questions

- **"We already have Snyk / GitHub Advanced Security."** Good. Chiron sits on top: it prioritizes by real exploitation, writes one fix per package, tracks it in Jira, and produces the audit trail. The pilot imports your existing findings.
- **"Does our code go to the AI?"** No. Only dependency manifests and metadata. No source code, no patient data. It runs in your cloud, and the AI can be your approved provider or turned off.
- **"How long to roll out?"** A 6-week pilot on one business unit: two weeks to deploy, then operate and measure.
