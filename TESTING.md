# ShipCheck for Jira — Testing Instructions (for Codegeist judges)

ShipCheck turns a Jira version into a go/no-go decision with evidence: a
deterministic readiness score (0–100) from live Jira data, Teamwork Graph
context where present, a signed decision record, and daily snapshots. A
Rovo agent answers readiness questions using the same checks, and the same
checks are exposed as MCP tools. No LLM, no external service.

## 1. Install (about 2 minutes)

1. Open the installation link (production build v3.3.0):

   https://developer.atlassian.com/console/install/0ae69b94-83b2-4dae-9118-ab95620c47a3?signature=AYABeAEEAtKW8aGieSw1Dj2EAcsAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBs5Iihsn2fbFvmO6fVkxwewAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJR8QqJZbxJDxTX%2BNwIBEIA7zBuQXRKOgnfWig%2FcDocWvDExrf0ldjLRVjW1KwH%2F1qaKq6NbxxSyGO8aT7lWKy2gDmYqHwyhfpKniDEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHpNhmx2IFHNeqL1Wh5UINmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMzNTdl4%2BB%2BtW56Q9yAgEQgDvNldf9VpmiGl4pA3AbzvhemBnF5U%2FfsBkrN53NdJALj4HESQ3OR%2BTQfvqIyxXpRBzvLWd8KU6sa94MvgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAY6SKAH5D5MiLyHBjLiLe3kAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxFh9nWTDOd5mVfAQwCARCAOztHVH5mDW0cyX%2FI6ZijwZQRHl1tOdd40X6raVSD8gF3ylLPaZW7F9PVUYC6phJ%2F8Uoy6kkjoGoQrDaGAgAAAAAMAAAQAAAAAAAAAAAAAAAAAL%2Fybg6INO4IOJGcaUetz7D%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKdEW9l57%2F9JSx83ZsCCU3tNZptUna8Yg9tuXSBoJ6aagU56Js0asf4Aix0YmpOhbWGzc47rlu93TX3VMeyQTCX47w%3D&product=jira

2. Choose the site to install on and approve the scopes. The install
   page lists every scope the app requests, and installing is the
   approval — no separate permission or organization-admin approval page
   appears (verified on a cold install, 2026-11-30). If an organization
   admin later restricts the Teamwork Graph scopes in Atlassian
   Administration, the app still works — the team/goal section honestly
   says enrichment is unavailable and the score uses Jira data only.
3. Open any Jira project and click the **ShipCheck** tab.

## 2. The quick demo (the whole point)

1. Click **Load demo release (version 2.4)** and confirm. It creates
   version 2.4 and 14 issues in mixed states. The dashboard scores
   **58 (No-go)**, penalty 42: 1 unresolved blocker (15), 3 unassigned
   issues (15), 1 overdue (5), 1 missing test evidence (4), 1 unchecked
   checklist item (3).
2. In Jira, move the blocker named in the R1 row of the risk table (on
   a fresh project this is the first issue, e.g. `DEMO-1`) to Done, reopen ShipCheck, and
   watch the score move to **87 (Ship)** — 29 points recovered from that
   one issue (blocker 15 + unassigned 5 + overdue 5 + test evidence 4).
3. Open any demo issue and look at the **ShipCheck risk** panel: its
   flags, its point cost, and the version score. The panel's version
   score must match the dashboard's score — 58 before you resolve the
   blocker, 87 after. (This is the check that catches two installations
   reading different storage: if the numbers disagree, stop and report
   the footer marker shown at the bottom of the dashboard.) An issue in
   no version shows flags only, with no version score.
4. Sign a GO decision (add a note if you like) and check the decision
   history — the signer name, the server-recomputed score, and the time
   are recorded.
5. Click **Remove demo data** and confirm. It deletes exactly what was
   seeded (version, 14 issues, checklist, decisions, snapshots). Only
   the user who loaded the demo can remove it.

## 3. What the score means

Score starts at 100; each failed check subtracts a weighted penalty.
Bands: 85–100 Ship · 60–84 Caution · 0–59 No-go.

| Check | Signal | Weight |
|---|---|---|
| R1 Unresolved blockers | Unresolved issue blocking another in-scope issue | 15 each, cap 45 |
| R2 Unassigned scope | Unresolved in-scope issue with no assignee | 5 each, cap 20 |
| R3 Stale issues | Unresolved, no update in > 14 days | 3 each, cap 15 |
| R4 Late scope | Unresolved issue added after the version start date | 5 each, cap 20 |
| R5 Overdue | Unresolved, past due date | 5 each, cap 15 |
| R6 Missing test evidence | Unresolved, no `qa-passed`/`tested` label and no test subtask (a subtask counts when its summary contains the whole word "test") | 4 each, cap 20 |
| R7 Checklist incomplete | Manual deployment checklist items unchecked | 3 each, cap 15 |
| R8 Goal context (Teamwork Graph) | Team/goal cannot be resolved from the graph | 0 — reported as "unknown", never silently green |

Edge cases the app is built to handle honestly: a version with no issues
scores 100 but says so as an unknown ("no issues in scope — the score is
100 only because there is nothing to assess"); a version with no start
date reports R4 as "cannot assess" instead of silently scoring it 0.

## 4. Teamwork Graph enrichment (the bonus story — read this first)

The app reads owning teams and goal links from the Teamwork Graph, but
**only where they exist — and only where the graph answers for the
viewing user**. The graph API is read-only, so the app cannot seed teams
or goals.

What a fresh site shows depends on the site, and we have seen both
honest outcomes live (2026-11-30): on our developer site the goal
queries answer successfully with empty results, and the section says:
"Teamwork Graph answered: no teams or goals are linked to these issues
on this site." On a second fresh site used for a cold-install test, the
same queries were refused by the graph service with a user-permission
error ("User is not permitted to query this organization"), and the
dashboard instead shows a non-blocking "Cannot assess everything"
warning naming the failed read. Scores are unaffected in both cases.
On the same cold site later the same day, the same queries answered
OK with empty results (no warning), and the org's admin console showed
Goals provisioned as a Free product with 0 users granted access — the
likely cause of the earlier denial.
The difference is a property of the site/organization, not of the app:
the same code, scopes and user get different answers on different
sites — the same error is reported intermittently by other Forge apps
on some sites (Atlassian Developer Community, Nov 2026:
https://community.developer.atlassian.com/t/teamwork-graph-curated-fields-intermittently-return-user-is-not-permitted-to-query-this-organization/103690),
and the app degrades honestly either way. Do not treat the warning as
a broken install.

To see enrichment populated (untested live — the setup below has never
been run end to end, and on a site where the goal read is
permission-denied it may still show the warning instead of populated
teams/goals):

1. Create a team (Atlassian Administration → Teams) and add the people
   the demo issues are assigned to.
2. Link a goal to an issue (Jira goals: open an issue, use the Goals
   field to link an existing goal; goals themselves are created in
   Atlassian Home → Goals).
3. Reopen the ShipCheck tab — the team/goal section now names the team
   and goal for each flagged issue.

If the Teamwork Graph scopes were restricted after install, the
section says enrichment is unavailable and names the reason instead.

## 5. Rovo agent and MCP

Rovo is a paid feature: on a site without Rovo the agent is simply
absent and the core app is unaffected. Where Rovo is available, open the
ShipCheck Agent and try the starters: "Are we ready to ship 2.4?",
"Who owns the blockers?" (answers now carry owner names), "What changed
since yesterday?" (answered from daily snapshots; with no snapshots yet
it says so and points at "Snapshot now"). The same five checks are
exposed as MCP tools (`get-readiness`, `list-blockers`, `list-unowned`,
`get-issue-risk`, `get-trend`), all GET-only.

## 6. Permissions — what the app can and cannot do

ShipCheck reads live Jira data with the permissions granted when the app
was installed — the project's shared scope, not each viewer's personal
permissions. User impersonation is deliberately not used (it deadlocked
the demo behind a per-user OAuth consent loop during testing), so a judge
can load the demo with zero setup. The cost is that the app sees whatever
its install scopes allow, including issues a particular viewer could not
personally see. The same applies to writes: the dashboard's write actions
are available to any user who can open it. Demo data is sandboxed to the
seed record, and decisions are recorded with the signer's name and the
server-recomputed score.

## 7. Demo project requirements

The demo seeder creates issues of type Story, Bug and Task. Use a
project from a standard template (company-managed or team-managed with
those types); a heavily customized project without them fails issue
creation with a clear error, and partial progress can be cleaned up with
"Remove demo data".

## 8. Source and tests

Public repository: https://github.com/jakema6066/shipcheck-for-jira
(README, privacy policy, and the full source). Unit tests for the scoring
engine, storage, seeder and trigger: `npm test` in the repo — 26 tests,
including the seeded 58 → 87 arc. Support: jakema606@gmail.com.
