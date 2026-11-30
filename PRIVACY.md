# Privacy Policy — ShipCheck for Jira

Last updated: 2026-11-30. This policy covers the ShipCheck for Jira Forge app
(Codegeist 2026 entry, developer Jake Ma — jakema606@gmail.com).

## What the app does

ShipCheck computes a deterministic release-readiness score (0–100) for a Jira
version from live Jira data: the version's issues (summary, status, assignee,
dates, labels, links, subtasks), a short release checklist, and the
go/no-go decisions your team records. It also offers one-click demo data
(14 sample issues in a version 2.4) and an optional Rovo agent that answers
readiness questions from the same data.

## What data the app accesses

The app reads the project's Jira data — projects, versions, issues, and
the account IDs of assignees and people who sign decisions — with the
permissions granted when the app was installed. It sees the project's
shared scope, not each viewer's personal permissions: an issue a viewer
could not personally see may still be counted if it is in the project's
scope. The app reads this through Atlassian's Forge APIs, only when you
open it or invoke one of its actions. Teamwork Graph enrichment (owning
teams, goal links) is different: it is read as the viewing user (the
graph API only supports per-user access), so it is permission-filtered
to what that user can see — strictly narrower than the shared-scope Jira
reads above — and only if your site provides it.
Signer names shown in the decision history are resolved from account IDs
through the Jira user API.

## What data the app stores

Scores, snapshots, decisions, checklist state, configuration, and the demo
seed record are stored in Atlassian Forge Storage, which is hosted by
Atlassian inside your Atlassian cloud site. Nothing is sent to any server
outside Atlassian: the app makes no external network calls, runs no
analytics or tracking, shows no ads, and does not sell or share your data
with anyone.

## What data leaves Atlassian

Only what you choose to share yourself — for example, if you copy a score
into a Devpost submission, a screenshot, or a message. The app itself
exports nothing.

## Deleting your data

Use "Remove demo data" in the app to delete the seeded demo release
(version, issues, checklist, decisions and snapshots stored for it) —
only the user who loaded the demo can remove it. Uninstalling the app
removes its Forge Storage data. For anything else, contact the developer
below.

## Contact

Jake Ma — jakema606@gmail.com
