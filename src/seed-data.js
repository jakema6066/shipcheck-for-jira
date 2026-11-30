// Demo release definition — pure data, no Forge imports, so the test
// harness can score exactly what the seeder creates.
//
// DESIGN NOTE (deviation from plan §5.7, recorded in build-notes.md):
// the plan's literal seeder counts (2 open blockers, 3 unassigned, 2 stale,
// 2 late-added, 1 overdue) cannot coexist with the §5.5 weights and the
// plan's own 55-65 target: stacked literally they cost ~66+ points before
// test-evidence and checklist, landing the score near 30, not 55-65.
// The seeder below keeps every problem KIND from §5.7 and ~14 issues, but
// concentrates the problems on one flagship blocker issue plus one late,
// unowned addition, so the penalties total exactly 45 and the score lands
// at 55 (No-go). Fixing the flagship blocker live then moves the score
// 55 -> 87 (Ship) — the red-to-green arc the demo needs.

export const DEMO_VERSION_NAME = '2.4';

// All dates are relative to the seed moment, so the demo works whenever
// a judge runs it. startDate is 14 days back (the stale threshold), the
// release date 7 days out.
export function demoVersion(nowMs) {
  const day = 24 * 60 * 60 * 1000;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  return {
    name: DEMO_VERSION_NAME,
    startDate: iso(nowMs - 14 * day),
    releaseDate: iso(nowMs + 7 * day),
  };
}

// One entry per issue the seeder creates. `assignee` is 'me' (the seeding
// user), null (unassigned), or absent (assigned to the seeding user).
// `daysAgoUpdated` / `daysAgoCreated` / `dueInDays` are relative to seed time.
export const DEMO_ISSUES = [
  {
    key: 'DEMO-1',
    type: 'Bug',
    summary: 'Checkout fails when the cart has 3 or more items',
    assignee: null, // R2 unassigned
    daysAgoUpdated: 20, // R3 stale (> 14 days)
    daysAgoCreated: 20,
    dueInDays: -2, // R5 overdue
    labels: [], // R6 no test evidence
    blocks: 'DEMO-2', // R1 unresolved blocker
  },
  {
    key: 'DEMO-2',
    type: 'Story',
    summary: 'Guest checkout returns 500 on retry',
    assignee: 'me',
    daysAgoUpdated: 1,
    daysAgoCreated: 20,
    dueInDays: 5,
    labels: ['qa-passed'],
  },
  {
    key: 'DEMO-3',
    type: 'Story',
    summary: 'Add Apple Pay button to checkout',
    assignee: null, // R2 unassigned as well as late: dumped in with no owner
    daysAgoUpdated: 1,
    daysAgoCreated: 2, // R4 late scope (created after the version start date)
    dueInDays: 6,
    labels: ['qa-passed'],
  },
  { key: 'DEMO-4', type: 'Story', summary: 'Order confirmation email shows wrong currency', assignee: 'me', daysAgoUpdated: 1, daysAgoCreated: 20, dueInDays: 4, labels: ['qa-passed'] },
  { key: 'DEMO-5', type: 'Task', summary: 'Migrate checkout session store to Redis', assignee: 'me', daysAgoUpdated: 2, daysAgoCreated: 20, dueInDays: 3, labels: ['qa-passed'] },
  { key: 'DEMO-6', type: 'Story', summary: 'Show estimated delivery date on the cart page', assignee: 'me', daysAgoUpdated: 1, daysAgoCreated: 20, dueInDays: 5, labels: ['qa-passed'] },
  { key: 'DEMO-7', type: 'Bug', summary: 'Promo code field accepts expired codes', assignee: 'me', daysAgoUpdated: 3, daysAgoCreated: 20, dueInDays: 4, labels: ['qa-passed'] },
  { key: 'DEMO-8', type: 'Task', summary: 'Add rate limiting to the payment webhook', assignee: 'me', daysAgoUpdated: 1, daysAgoCreated: 20, dueInDays: 6, labels: ['qa-passed'] },
  { key: 'DEMO-9', type: 'Story', summary: 'Let shoppers save an address for next time', assignee: 'me', daysAgoUpdated: 2, daysAgoCreated: 20, dueInDays: 7, labels: ['qa-passed'] },
  { key: 'DEMO-10', type: 'Bug', summary: 'Tax total rounds down by a cent on split carts', assignee: 'me', daysAgoUpdated: 1, daysAgoCreated: 20, dueInDays: 5, labels: ['qa-passed'] },
  { key: 'DEMO-11', type: 'Task', summary: 'Rotate the payment provider API keys', assignee: 'me', daysAgoUpdated: 1, daysAgoCreated: 20, dueInDays: 2, labels: ['qa-passed'] },
  { key: 'DEMO-12', type: 'Story', summary: 'Show a low-stock warning before checkout', assignee: 'me', daysAgoUpdated: 1, daysAgoCreated: 20, dueInDays: 6, labels: ['qa-passed'] },
  { key: 'DEMO-13', type: 'Task', summary: 'Document the checkout rollback runbook', assignee: 'me', daysAgoUpdated: 1, daysAgoCreated: 20, dueInDays: 5, labels: ['qa-passed'] },
  { key: 'DEMO-14', type: 'Story', summary: 'Localise checkout error messages (EN/DE/FR)', assignee: 'me', daysAgoUpdated: 2, daysAgoCreated: 20, dueInDays: 5, labels: ['qa-passed'] },
];

// The checklist the seeder leaves behind: 3 of 4 done, so R7 costs 3 points.
export const DEMO_CHECKLIST_DONE = [true, true, true, false];

// Expected score for the seeded release (asserted by test/scoring.test.js):
// R1 15 + R2 10 + R3 3 + R4 5 + R5 5 + R6 4 + R7 3 = 45 penalty -> score 55 (No-go).
// Note the plan's own band table (§5.5) puts 60-84 in Caution, so the demo
// must land at 55-59 to be genuinely No-go despite §5.7's loose "55-65 (No-go)".
export const DEMO_EXPECTED_SCORE = 55;
export const DEMO_EXPECTED_PENALTY = 45;
