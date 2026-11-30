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
| R4 Late scope | Added to the version after its start date (unresolved issues only — done work is accepted, not release risk) | 5 each, cap 20 |
| R5 Overdue | Unresolved, past due date | 5 each, cap 15 |
| R6 Missing test evidence | Unresolved, no `qa-passed`/`tested` label and no test subtask (a subtask counts when its summary contains the whole word "test") | 4 each, cap 20 |
| R7 Checklist incomplete | Manual deployment checklist items unchecked | 3 each, cap 15 |
| R8 Goal context (Teamwork Graph) | Team/goal cannot be resolved from the graph | 0 — reported as "unknown", never silently green |

Bands: **85–100 Ship · 60–84 Caution · 0–59 No-go**. The stale window is
a per-project setting in the dashboard; weights and thresholds are
tunable per project via the configuration API (the dashboard exposes
stale-days only).

Where evidence is missing, ShipCheck says "cannot assess" and names
what is missing, instead of showing a reassuring green. Teamwork Graph
is an enrichment layer, never load-bearing: if the graph is unreachable
or a scope is missing, the app falls back to Jira data and says so
honestly.

## Permissions & write actions (read this before judging)

ShipCheck reads live Jira data with the permissions granted when the app
was installed — the project's shared scope, not each viewer's personal
permissions. That is a deliberate trade-off: user impersonation (asUser)
deadlocked the demo behind a per-user OAuth consent loop during testing,
so the app runs as the app (asApp) and a judge can load the demo with
zero setup. The cost is that the app sees whatever its install scopes
allow, including issues a particular viewer could not personally see.

The same model applies to writes: the dashboard's write actions (load /
remove demo data, checklist toggles, settings, signing a decision) run
as the app on the install scopes and are available to any user who can
open the dashboard — there is no per-viewer permission check, because
one cannot be performed without the broken user-impersonation path.
What bounds the risk: demo data is sandboxed to the seed record (only
the seeded version and issues are ever deleted), removing demo data is
limited to the user who loaded it, and every decision is recorded with
the signer's name and the server-recomputed score — the score and band
are never taken from the client.

## What is in the app

- `jira:projectPage` — the dashboard: version picker, score + band, risk
  table, team/goal context, trend (daily snapshots), deployment checklist,
  go/no-go decision record with sign-offs, settings, demo-data seeder.
- `jira:issuePanel` — per-issue risk flags and the issue's cost to its
  version's score.
- `rovo:agent` — "ShipCheck Agent" with conversation starters ("Are we
  ready to ship 2.4?", "Who owns the blockers?", "What changed since
  yesterday?").
- 5 GET-only `action` modules (`get-readiness`, `list-blockers`,
  `list-unowned`, `get-issue-risk`, `get-trend`) shared by the agent and
  the MCP server. Action payloads cite issues by key with summary, owner
  and browse link — never a synthetic id.
- `rovo:mcp` — the same 5 actions as MCP tools, with `app.rovo` metadata.
- `scheduledTrigger` (daily) — writes a readiness snapshot per version
  that has snapshots enabled. A version gets daily snapshots once
  someone takes one snapshot from the dashboard ("Snapshot now") or
  loads the demo release; merely viewing a version does not enable
  them, so a read never creates persistent state.

## Try it in a couple of minutes (judges / testers)

1. Install the app from the installation link (see the Devpost submission
   for the link) onto a Jira site where you are an admin. Approve the
   scopes on the install page — installing is the approval; no separate
   approval step appears.
2. Open any Jira project → the **ShipCheck** tab.
3. Click **Load demo release (version 2.4)** and confirm. It creates
   version 2.4 and 14 issues in mixed states. The dashboard scores
   **58 (No-go)**.
4. In Jira, resolve the blocker named in the R1 row of the risk table
   (on a fresh project this is the first issue, e.g. `DEMO-1`) — move it to Done — reopen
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
npm test   # node --test: 26 unit tests for the scoring engine + seeder
           # + storage/seeder/trigger behaviour (mocked Forge runtime)
           # + demo-section copy
```

The scorer is pure and deterministic (same inputs → byte-identical
output), and the tests assert the seeded demo release scores exactly 58
and that fixing the flagship blocker moves it to 87.

## Project layout

```
manifest.yml            Forge modules, scopes, app.rovo metadata
src/
  appInfo.js            GENERATED build/environment marker (version +
                        environment, written by scripts/write-app-info.mjs
                        before each deploy — never hand-edit)
  scoring.js            Pure deterministic scoring engine (R1–R8)
  jira.js               Jira REST client (asApp reads and writes on the
                        admin-granted install scopes; seeder writes)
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
scripts/write-app-info.mjs  Generates src/appInfo.js from package.json
test/scoring.test.js    Scoring engine + seeder tests
test/storage-seeder.test.js  Storage + seeder tests (mocked Forge runtime)
test/demoText.test.js    Demo-section copy tests (Gate 4 round 3, N-1)
```

## License

MIT. ShipCheck is an original entry for Codegeist 2026, built solely by
the entrant on Forge. No third-party trademarks or copyrighted material.
