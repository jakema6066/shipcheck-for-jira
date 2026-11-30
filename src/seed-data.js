// Demo release definition — pure data, no Forge imports, so the test
// harness can score exactly what the seeder creates.
//
// DESIGN NOTE (deviation from plan §5.7, recorded in build-notes.md):
// the plan's literal seeder counts (2 open blockers, 3 unassigned, 2 stale,
// 2 late-added, 1 overdue) cannot coexist with the §5.5 weights and the
// plan's own 55-65 target: stacked literally they cost ~66+ points before
// test-evidence and checklist, landing the score near 30, not 55-65.
// The seeder below keeps every problem KIND from §5.7 and ~14 issues, but
// concentrates the problems on one flagship blocker issue plus unowned
// additions, so the penalties total exactly 42 and the score lands
// at 58 (No-go). Fixing the flagship blocker live then moves the score
// 58 -> 87 (Ship) — the red-to-green arc the demo needs.
//
// LIVE-TRUTH NOTE (2026-11-30, Spike 0): Jira REST cannot backdate
// created/updated, so every seeded issue is created "now". That makes R3
// (stale) and R4 (late scope) unusable for the demo: with the version
// starting 14 days back, all 14 issues would count as late (R4 capped at
// 20) and none as stale, landing the live score at 43, not 55 — the
// test-harness numbers assumed backdatable dates. So the demo version
// starts the day AFTER seeding (all seeded issues predate the start,
// R4 = 0 by construction, R3 = 0), and the 42 penalty points come from
// R1/R2/R5/R6/R7 only. The daysAgo* fields are all 0 for the same reason:
// they describe what the seeder can actually create.

export const DEMO_VERSION_NAME = '2.4';

// All dates are relative to the seed moment, so the demo works whenever
// a judge runs it. startDate is the day AFTER seeding (see LIVE-TRUTH
// NOTE above — the seeded issues must predate the version start so R4
// stays 0); the release date is 7 days out.
export function demoVersion(nowMs) {
  const day = 24 * 60 * 60 * 1000;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  return {
    name: DEMO_VERSION_NAME,
    startDate: iso(nowMs + day),
    releaseDate: iso(nowMs + 7 * day),
  };
}

// One entry per issue the seeder creates. `assignee` is 'me' (the seeding
// user), null (unassigned), or absent (assigned to the seeding user).
// `daysAgoUpdated` / `daysAgoCreated` are all 0: Jira REST cannot backdate
// created/updated, so every seeded issue is created "now" (see LIVE-TRUTH
// NOTE above). `dueInDays` is relative to seed time.
export const DEMO_ISSUES = [
  {
    key: 'DEMO-1',
    type: 'Bug',
    summary: 'Checkout fails when the cart has 3 or more items',
    assignee: null, // R2 unassigned
    daysAgoUpdated: 0,
    daysAgoCreated: 0,
    dueInDays: -2, // R5 overdue
    labels: [], // R6 no test evidence
    blocks: 'DEMO-2', // R1 unresolved blocker
  },
  {
    key: 'DEMO-2',
    type: 'Story',
    summary: 'Guest checkout returns 500 on retry',
    assignee: 'me',
    daysAgoUpdated: 0,
    daysAgoCreated: 0,
    dueInDays: 5,
    labels: ['qa-passed'],
  },
  {
    key: 'DEMO-3',
    type: 'Story',
    summary: 'Add Apple Pay button to checkout',
    assignee: null, // R2 unassigned as well: dumped in with no owner
    daysAgoUpdated: 0,
    daysAgoCreated: 0,
    dueInDays: 6,
    labels: ['qa-passed'],
  },
  { key: 'DEMO-4', type: 'Story', summary: 'Order confirmation email shows wrong currency', assignee: null, daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 4, labels: ['qa-passed'] },
  { key: 'DEMO-5', type: 'Task', summary: 'Migrate checkout session store to Redis', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 3, labels: ['qa-passed'] },
  { key: 'DEMO-6', type: 'Story', summary: 'Show estimated delivery date on the cart page', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 5, labels: ['qa-passed'] },
  { key: 'DEMO-7', type: 'Bug', summary: 'Promo code field accepts expired codes', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 4, labels: ['qa-passed'] },
  { key: 'DEMO-8', type: 'Task', summary: 'Add rate limiting to the payment webhook', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 6, labels: ['qa-passed'] },
  { key: 'DEMO-9', type: 'Story', summary: 'Let shoppers save an address for next time', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 7, labels: ['qa-passed'] },
  { key: 'DEMO-10', type: 'Bug', summary: 'Tax total rounds down by a cent on split carts', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 5, labels: ['qa-passed'] },
  { key: 'DEMO-11', type: 'Task', summary: 'Rotate the payment provider API keys', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 2, labels: ['qa-passed'] },
  { key: 'DEMO-12', type: 'Story', summary: 'Show a low-stock warning before checkout', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 6, labels: ['qa-passed'] },
  { key: 'DEMO-13', type: 'Task', summary: 'Document the checkout rollback runbook', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 5, labels: ['qa-passed'] },
  { key: 'DEMO-14', type: 'Story', summary: 'Localise checkout error messages (EN/DE/FR)', assignee: 'me', daysAgoUpdated: 0, daysAgoCreated: 0, dueInDays: 5, labels: ['qa-passed'] },
];

// The checklist the seeder leaves behind: 3 of 4 done, so R7 costs 3 points.
export const DEMO_CHECKLIST_DONE = [true, true, true, false];

// Expected score for the seeded release (asserted by test/scoring.test.js):
// R1 15 + R2 15 + R3 0 + R4 0 + R5 5 + R6 4 + R7 3 = 42 penalty -> score 58 (No-go).
// Resolving the flagship blocker removes its R1 15 + R2 5 + R5 5 + R6 4 = 29,
// leaving 13 -> score 87 (Ship). 58 is inside the plan §5.7 55-65 No-go band.
// Note the plan's own band table (§5.5) puts 60-84 in Caution, so the demo
// must land below 60 to be genuinely No-go.
export const DEMO_EXPECTED_SCORE = 58;
export const DEMO_EXPECTED_PENALTY = 42;
