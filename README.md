# ShipCheck for Jira

**Are we ready to ship this release? Prove it.**

ShipCheck turns a Jira version into a go/no-go decision with evidence: a
deterministic readiness score (0–100) computed from live Jira data,
enriched with Teamwork Graph context (owning team, goal alignment), recorded
as a signed decision with an audit trail, and tracked over time with daily
snapshots. A Rovo agent answers readiness questions using the same checks,
and the same checks are exposed as MCP tools.

Built on Atlassian Forge for **Codegeist 2026** (category: Apps for Software
Teams; bonus prizes targeted: Teamwork Graph, Rovo Agents, MCP). No LLM,
no external service, $0 budget — every number comes from live Jira data,
Forge Storage, or the Teamwork Graph API.

## How the score works

Score starts at 100; each failed check subtracts a weighted penalty. Every
penalty links to the issues that caused it.

| Check | Signal (Jira-native) | Weight |
|---|---|---|
| R1 Unresolved blockers | Unresolved issue blocking another in-scope issue | 15 each, cap 45 |
| R2 Unassigned scope | Unresolved in-scope issue with no assignee | 5 each, cap 20 |
| R3 Stale issues | Unresolved, no update in > 14 days | 3 each, cap 15 |
| R4 Late scope | Added to the version after its start date | 5 each, cap 20 |
| R5 Overdue | Unresolved, past due date | 5 each, cap 15 |
| R6 Missing test evidence | Unresolved, no `qa-passed`/`tested` label and no test subtask | 4 each, cap 20 |
| R7 Checklist incomplete | Manual deployment checklist items unchecked | 3 each, cap 15 |
| R8 Goal context (Teamwork Graph) | Team/goal cannot be resolved from the graph | 0 — reported as "unknown", never silently green |

Bands: **85–100 Ship · 60–84 Caution · 0–59 No-go**. Weights, thresholds
and the stale window are per-project settings.

Where evidence is missing or permission hides data, ShipCheck says
"cannot assess" and names what is missing, instead of showing a
reassuring green. Teamwork Graph is an enrichment layer, never
load-bearing: if the graph is unreachable or a scope is missing, the app
falls back to Jira data and says so honestly.

## What is in the app

- `jira:projectPage` — the dashboard: version picker, score + band, risk
  table, team/goal context, trend (daily snapshots), deployment checklist,
  go/no-go decision record with sign-offs, settings, demo-data seeder.
- `jira:issuePanel` — per-issue risk flags and the issue's cost to its
  version's score.
- `rovo:agent` — "ShipCheck Agent" with conversation starters ("Are we
  ready to ship 2.4?", "Who owns the blockers?", "What changed since
  yesterday?").
- 4 GET-only `action` modules (`get-readiness`, `list-blockers`,
  `list-unowned`, `get-issue-risk`) shared by the agent and the MCP server.
- `rovo:mcp` — the same 4 actions as MCP tools, with `app.rovo` metadata.
- `scheduledTrigger` (daily) — writes a readiness snapshot per configured
  project + version into Forge Storage.

## Try it in 60 seconds (judges / testers)

1. Install the app from the installation link (see the Devpost submission
   for the link) onto a Jira site where you are an admin. Approve the
   scopes — the Teamwork Graph scopes need an organization admin.
2. Open any Jira project → the **ShipCheck** tab.
3. Click **Load demo release (version 2.4)**. It creates version 2.4 and
   14 issues in mixed states. The dashboard scores **55 (No-go)**.
4. In Jira, resolve the `DEMO-1` blocker (move it to Done), reopen
   ShipCheck, and watch the score move to **87 (Ship)**.
5. Sign a GO decision, check the decision history, and click
   **Remove demo data** to delete exactly what was seeded.

If the demo project has no versions yet, the dashboard shows an empty
state with the same instructions. Rovo is paid-only: on a site without
Rovo the agent is simply absent and the core app is unaffected.

## Install from source (developers)

Prerequisites: Node.js 22.x (22.23.4+) or 24.x (24.22.1+), and an
Atlassian API token with the Forge scope (never commit a token).

```bash
npm install -g @forge/cli        # never with sudo
forge login                      # or set FORGE_EMAIL / FORGE_API_TOKEN
cd shipcheck-for-jira
npm install
forge deploy                     # add -e production for the install link
forge install                    # pick your dev site
```

Then enable Sharing in the developer console (Distribution → Sharing)
to get the installation link. See `build-notes.md` for the exact
environment versions, test results, and what is still blocked.

## Tests

```bash
npm test   # node --test: 10 unit tests for the scoring engine + seeder
```

The scorer is pure and deterministic (same inputs → byte-identical
output), and the tests assert the seeded demo release scores exactly 55
and that fixing the flagship blocker moves it to 87.

## Project layout

```
manifest.yml            Forge modules, scopes, app.rovo metadata
src/
  scoring.js            Pure deterministic scoring engine (R1–R8)
  jira.js               Jira REST client (asUser reads; seeder writes)
  twg.js                Teamwork Graph client (curated queries, paging,
                        retries; never throws; honest unavailable states)
  storage.js            Forge Storage: config, checklist, decisions,
                        snapshots, seed records
  seeder.js             Demo-data seeder (create / remove exactly)
  seed-data.js          Demo release definition (pure data)
  index.js              Resolver + Rovo/MCP action handlers + daily trigger
  frontend/
    index.jsx           Project-page dashboard (UI Kit)
    issue-panel.jsx     Per-issue risk panel (UI Kit)
prompts/prompt.md       Rovo agent prompt
test/scoring.test.js    Scoring engine + seeder tests
```

## License

MIT. ShipCheck is an original entry for Codegeist 2026, built solely by
the entrant on Forge. No third-party trademarks or copyrighted material.
