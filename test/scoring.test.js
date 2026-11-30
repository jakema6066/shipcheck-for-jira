// Unit tests for the ShipCheck scoring engine (src/scoring.js) and the
// demo-data definition (src/seed-data.js). Pure Node, no Forge runtime:
//   node --test test/
// The scorer must be deterministic and pure — same inputs, same output.

import test from 'node:test';
import assert from 'node:assert/strict';
import { bandFor, issueRisk, scoreReadiness, DEFAULT_CONFIG } from '../src/scoring.js';
import { DEMO_CHECKLIST_DONE, DEMO_EXPECTED_PENALTY, DEMO_EXPECTED_SCORE, DEMO_ISSUES, demoVersion } from '../src/seed-data.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-12-01T12:00:00.000Z').getTime();
const iso = (ms) => new Date(ms).toISOString();

function issue(overrides) {
  return {
    key: 'X-1', summary: 'Test issue', status: 'To Do', statusCategory: 'new',
    assignee: 'user-1', updated: iso(T0 - DAY), created: iso(T0 - 20 * DAY),
    dueDate: iso(T0 + 5 * DAY), labels: ['qa-passed'], subtasks: [], issueLinks: [],
    ...overrides,
  };
}

function version(overrides) {
  return { id: '10001', name: '2.4', startDate: iso(T0 - 14 * DAY), releaseDate: iso(T0 + 7 * DAY), ...overrides };
}

function checklist(doneFlags = [true, true, true, true]) {
  return doneFlags.map((done, i) => ({ id: `item-${i + 1}`, label: `Step ${i + 1}`, done }));
}

// Build the exact issue set the seeder creates, as the scorer sees it.
function seededIssues() {
  return DEMO_ISSUES.map((def) => {
    const links = def.blocks
      ? [{ type: 'Blocks', direction: 'outward', otherKey: def.blocks }]
      : [];
    if (def.key === 'DEMO-2') links.push({ type: 'Blocks', direction: 'inward', otherKey: 'DEMO-1' });
    return issue({
      key: def.key,
      summary: def.summary,
      assignee: def.assignee === null ? null : 'user-1',
      updated: iso(T0 - def.daysAgoUpdated * DAY),
      created: iso(T0 - def.daysAgoCreated * DAY),
      dueDate: iso(T0 + def.dueInDays * DAY),
      labels: def.labels,
      issueLinks: links,
    });
  });
}

test('bands: 85 Ship, 84 Caution, 60 Caution, 59 No-go', () => {
  assert.equal(bandFor(100), 'Ship');
  assert.equal(bandFor(85), 'Ship');
  assert.equal(bandFor(84), 'Caution');
  assert.equal(bandFor(60), 'Caution');
  assert.equal(bandFor(59), 'No-go');
  assert.equal(bandFor(0), 'No-go');
});

test('empty version with a start date scores 100 Ship with no unknowns', () => {
  const r = scoreReadiness({ issues: [], config: {}, checklist: checklist(), version: version(), now: T0 });
  assert.equal(r.score, 100);
  assert.equal(r.band, 'Ship');
  assert.equal(r.unknowns.length, 0);
  assert.ok(r.checks.every((c) => c.penalty === 0));
});

test('version without a start date reports R4 as unknown, never silent green', () => {
  const r = scoreReadiness({ issues: [issue()], config: {}, checklist: checklist(), version: { id: '1', name: 'x' }, now: T0 });
  assert.equal(r.score, 100);
  assert.equal(r.unknowns.length, 1);
  assert.equal(r.unknowns[0].check, 'R4');
});

test('seeded demo release scores exactly 58 (No-go), penalty 42', () => {
  const r = scoreReadiness({
    issues: seededIssues(), config: {}, checklist: checklist(DEMO_CHECKLIST_DONE),
    version: { ...version(), startDate: demoVersion(T0).startDate }, now: T0,
  });
  assert.equal(r.score, DEMO_EXPECTED_SCORE);
  assert.equal(r.totalPenalty, DEMO_EXPECTED_PENALTY);
  assert.equal(r.band, 'No-go');
  const byId = Object.fromEntries(r.checks.map((c) => [c.id, c]));
  assert.deepEqual([byId.R1.count, byId.R1.penalty], [1, 15]);
  assert.deepEqual([byId.R2.count, byId.R2.penalty], [3, 15]);
  assert.deepEqual([byId.R3.count, byId.R3.penalty], [0, 0]);
  assert.deepEqual([byId.R4.count, byId.R4.penalty], [0, 0]);
  assert.deepEqual([byId.R5.count, byId.R5.penalty], [1, 5]);
  assert.deepEqual([byId.R6.count, byId.R6.penalty], [1, 4]);
  assert.deepEqual([byId.R7.count, byId.R7.penalty], [1, 3]);
  assert.deepEqual([byId.R8.count, byId.R8.penalty], [0, 0]);
  // Every penalty names the issue that caused it.
  assert.deepEqual(byId.R1.issues, ['DEMO-1']);
});

test('fixing the flagship blocker live moves the demo 58 -> 87 (Ship)', () => {
  const base = { issues: seededIssues(), config: {}, checklist: checklist(DEMO_CHECKLIST_DONE), version: { ...version(), startDate: demoVersion(T0).startDate }, now: T0 };
  const before = scoreReadiness(base);
  assert.equal(before.score, 58);
  const fixed = seededIssues().map((i) => (i.key === 'DEMO-1'
    ? { ...i, status: 'Done', statusCategory: 'done' } : i));
  const after = scoreReadiness({ ...base, issues: fixed });
  assert.equal(after.score, 87);
  assert.equal(after.band, 'Ship');
});

test('blocker penalty caps at 45 (R1)', () => {
  const blockers = Array.from({ length: 10 }, (_, i) => issue({
    key: `B-${i}`, issueLinks: [{ type: 'Blocks', direction: 'outward', otherKey: 'T-1' }],
  }));
  const target = issue({ key: 'T-1' });
  const r = scoreReadiness({ issues: [...blockers, target], config: {}, checklist: checklist(), version: version(), now: T0 });
  const r1 = r.checks.find((c) => c.id === 'R1');
  assert.equal(r1.count, 10);
  assert.equal(r1.penalty, 45);
});

test('done issues are exempt from R2/R3/R5/R6 (accepted work is not release risk)', () => {
  const done = issue({
    key: 'D-1', status: 'Done', statusCategory: 'done', assignee: null,
    updated: iso(T0 - 30 * DAY), dueDate: iso(T0 - DAY), labels: [],
  });
  const r = scoreReadiness({ issues: [done], config: {}, checklist: checklist(), version: version(), now: T0 });
  const byId = Object.fromEntries(r.checks.map((c) => [c.id, c]));
  assert.equal(byId.R2.count, 0);
  assert.equal(byId.R3.count, 0);
  assert.equal(byId.R5.count, 0);
  assert.equal(byId.R6.count, 0);
  assert.equal(r.score, 100);
});

test('issueRisk: the flagship blocker costs 29 points and carries 4 flags', () => {
  const issues = seededIssues();
  const input = { issues, config: {}, checklist: checklist(DEMO_CHECKLIST_DONE), version: { ...version(), startDate: demoVersion(T0).startDate }, now: T0 };
  const risk = issueRisk(issues[0], issues, input);
  assert.equal(risk.key, 'DEMO-1');
  assert.equal(risk.contribution, 29);
  assert.equal(risk.versionScore, 58);
  assert.deepEqual(risk.flags.map((f) => f.id), ['R1', 'R2', 'R5', 'R6']);
});

test('scorer is deterministic: same input, byte-identical output', () => {
  const input = { issues: seededIssues(), config: {}, checklist: checklist(DEMO_CHECKLIST_DONE), version: { ...version(), startDate: demoVersion(T0).startDate }, now: T0 };
  assert.equal(JSON.stringify(scoreReadiness(input)), JSON.stringify(scoreReadiness(input)));
});

test('custom weights and thresholds are honoured', () => {
  const config = { ...DEFAULT_CONFIG, weights: { ...DEFAULT_CONFIG.weights, blockers: 5 }, thresholds: { ship: 95, caution: 80 } };
  const r = scoreReadiness({ issues: seededIssues(), config, checklist: checklist(DEMO_CHECKLIST_DONE), version: { ...version(), startDate: demoVersion(T0).startDate }, now: T0 });
  assert.equal(r.score, 68); // 100 - (5+15+0+0+5+4+3)
  assert.equal(r.band, 'No-go');
});
