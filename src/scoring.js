// ShipCheck scoring engine — pure and deterministic.
//
// Input: a normalised snapshot of one Jira version's scope plus config.
// Output: a score (0-100), a band, one row per check (R1-R8) with the
// penalty and the exact issue keys that caused it, and a list of honest
// "unknowns" — things the engine could not assess, never silently green.
//
// No I/O, no dates taken from the environment: callers pass `now` in, so
// unit tests can freeze time. All weights/thresholds come from config so
// teams can tune them; defaults are the plan §5.5 values.

export const DEFAULT_CONFIG = {
  weights: {
    blockers: 15, // R1, per blocking issue, cap 45
    unassigned: 5, // R2, per issue, cap 20
    stale: 3, // R3, per issue, cap 15
    lateScope: 5, // R4, per issue, cap 20
    overdue: 5, // R5, per issue, cap 15
    missingTestEvidence: 4, // R6, per issue, cap 20
    checklist: 3, // R7, per unchecked item, cap 15
  },
  caps: {
    blockers: 45,
    unassigned: 20,
    stale: 15,
    lateScope: 20,
    overdue: 15,
    missingTestEvidence: 20,
    checklist: 15,
  },
  thresholds: { ship: 85, caution: 60 },
  staleDays: 14,
  // Labels that count as test evidence, plus subtask summaries matching
  // the whole word "test" (/test/i would also match "Latest" or "Protest").
  testEvidenceLabels: ['qa-passed', 'tested', 'test-evidence'],
};

export const CHECKS = [
  { id: 'R1', key: 'blockers', name: 'Unresolved blockers' },
  { id: 'R2', key: 'unassigned', name: 'Unassigned scope' },
  { id: 'R3', key: 'stale', name: 'Stale issues' },
  { id: 'R4', key: 'lateScope', name: 'Late scope additions' },
  { id: 'R5', key: 'overdue', name: 'Overdue items' },
  { id: 'R6', key: 'missingTestEvidence', name: 'Missing test evidence' },
  { id: 'R7', key: 'checklist', name: 'Checklist incomplete' },
  { id: 'R8', key: 'goalContext', name: 'Goal context (Teamwork Graph)' },
];

export function bandFor(score, thresholds = DEFAULT_CONFIG.thresholds) {
  if (score >= thresholds.ship) return 'Ship';
  if (score >= thresholds.caution) return 'Caution';
  return 'No-go';
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function isDone(issue) {
  const cat = String(issue.statusCategory || issue.status?.statusCategory?.key || '').toLowerCase();
  if (cat) return cat === 'done';
  return /^(done|closed|resolved)$/i.test(String(issue.status || issue.status?.name || ''));
}

// An issue is a blocker when it is unresolved and has an outward "Blocks"
// link to another in-scope issue. The blocked side is not itself a blocker:
// it is already counted through the issue that blocks it.
export function isBlocker(issue, inScopeKeys) {
  if (isDone(issue)) return false;
  return (issue.issueLinks || []).some((link) => {
    if (link.type !== 'Blocks' || link.direction !== 'outward') return false;
    return inScopeKeys.has(link.otherKey);
  });
}

export function hasTestEvidence(issue, evidenceLabels) {
  const labels = (issue.labels || []).map((l) => String(l).toLowerCase());
  if (labels.some((l) => evidenceLabels.includes(l))) return true;
  // Whole word "test" only: /test/i would also match "Latest" or "Protest"
  // and under-count risk (inflating the score).
  return (issue.subtasks || []).some((s) => /\btest\b/i.test(String(s.summary || '')));
}

// Normalised issue shape (see src/jira.js normalizeIssue):
// { key, summary, status, statusCategory, assignee, updated, created,
//   dueDate, labels, subtasks, issueLinks: [{type, direction, otherKey}] }
export function scoreReadiness(input) {
  const config = { ...DEFAULT_CONFIG, ...(input.config || {}) };
  config.weights = { ...DEFAULT_CONFIG.weights, ...((input.config || {}).weights || {}) };
  config.caps = { ...DEFAULT_CONFIG.caps, ...((input.config || {}).caps || {}) };
  config.thresholds = { ...DEFAULT_CONFIG.thresholds, ...((input.config || {}).thresholds || {}) };
  const staleDays = input.config?.staleDays ?? DEFAULT_CONFIG.staleDays;
  const evidenceLabels = (input.config?.testEvidenceLabels || DEFAULT_CONFIG.testEvidenceLabels)
    .map((l) => String(l).toLowerCase());

  const issues = input.issues || [];
  const now = new Date(input.now || Date.now()).getTime();
  const inScopeKeys = new Set(issues.map((i) => i.key));
  const unknowns = [];

  const byCheck = {};
  const add = (checkKey, issue) => {
    (byCheck[checkKey] = byCheck[checkKey] || []).push(issue.key);
  };

  // R1 — unresolved blockers.
  for (const issue of issues) if (isBlocker(issue, inScopeKeys)) add('blockers', issue);

  // R2 — unassigned scope (unresolved issues only: a done issue needs no owner).
  for (const issue of issues) {
    if (!isDone(issue) && !issue.assignee) add('unassigned', issue);
  }

  // R3 — stale: unresolved, no update in > staleDays.
  for (const issue of issues) {
    if (isDone(issue)) continue;
    const updated = new Date(issue.updated || 0).getTime();
    if (now - updated > staleDays * DAY_MS) add('stale', issue);
  }

  // R4 — late scope: added to the version after its start date.
  // Unresolved issues only, like R2/R3/R5/R6: done work has been accepted
  // by the team, so late-added DONE work is scope churn, not release risk.
  // (Deviation from plan §5.5, which does not exempt done issues here;
  // recorded in build-notes.md, Gate 4 round 1 fixes.)
  const version = input.version || {};
  if (version.startDate) {
    const start = new Date(version.startDate).getTime();
    for (const issue of issues) {
      if (isDone(issue)) continue;
      if (new Date(issue.created || 0).getTime() > start) add('lateScope', issue);
    }
  } else {
    unknowns.push({
      check: 'R4',
      message: 'Cannot assess late scope: this version has no start date set in Jira.',
    });
  }

  // R5 — overdue: unresolved and past due date.
  for (const issue of issues) {
    if (isDone(issue) || !issue.dueDate) continue;
    if (new Date(issue.dueDate).getTime() < now) add('overdue', issue);
  }

  // R6 — missing test evidence. Unresolved issues only: done work has been
  // accepted by the team, so the release risk is unfinished work that
  // nobody has verified.
  for (const issue of issues) {
    if (isDone(issue)) continue;
    if (!hasTestEvidence(issue, evidenceLabels)) add('missingTestEvidence', issue);
  }

  // R7 — checklist incomplete. The count/penalty are real, but the row
  // carries NO issue keys: the old code pushed synthetic `checklist-item-n`
  // ids into the issues list, and judges could mistake them for issue keys
  // (dashboard table, Rovo citations). The display text lives in `detail`.
  const unchecked = (input.checklist || []).filter((item) => !item.done).length;

  // An empty version scores 100 only because there is nothing to assess.
  // Say so as an unknown — otherwise the Rovo/MCP path would present
  // 100/Ship as a real verdict with zero evidence behind it.
  if (issues.length === 0) {
    unknowns.push({
      check: 'scope',
      message: 'No issues in scope — the score is 100 only because there is nothing to assess.',
    });
  }

  // R8 — goal context from Teamwork Graph: enrichment only, 0 penalty.
  // Unknowns reported by the TWG layer are passed through untouched.
  for (const u of input.twgUnknowns || []) unknowns.push(u);

  const rows = CHECKS.map(({ id, key, name }) => {
    const count = key === 'checklist' ? unchecked : (byCheck[key] || []).length;
    const weight = config.weights[key] || 0;
    const cap = config.caps[key] || 0;
    const penalty = key === 'goalContext' ? 0 : Math.min(count * weight, cap);
    return {
      id, key, name, count, weight, penalty,
      issues: key === 'checklist' ? [] : (byCheck[key] || []),
      ...(key === 'checklist' ? { detail: `${unchecked} unchecked item${unchecked === 1 ? '' : 's'}` } : {}),
    };
  });

  const totalPenalty = rows.reduce((sum, r) => sum + r.penalty, 0);
  const score = Math.max(0, 100 - totalPenalty);

  return {
    score,
    band: bandFor(score, config.thresholds),
    totalPenalty,
    issueCount: issues.length,
    version: { id: version.id || null, name: version.name || null },
    checks: rows,
    unknowns,
    computedAt: new Date(now).toISOString(),
  };
}

// Per-issue risk flags, for the issue panel and the get-issue-risk action.
// `contribution` is how many points the version score would gain if this
// issue stopped being a problem (re-score without it, same inputs).
export function issueRisk(issue, allIssues, input) {
  const flags = [];
  const inScopeKeys = new Set(allIssues.map((i) => i.key));
  if (isBlocker(issue, inScopeKeys)) flags.push({ id: 'R1', label: 'Blocks another issue in this release' });
  if (!isDone(issue) && !issue.assignee) flags.push({ id: 'R2', label: 'Unassigned' });
  const now = new Date(input.now || Date.now()).getTime();
  const staleDays = input.config?.staleDays ?? DEFAULT_CONFIG.staleDays;
  if (!isDone(issue) && now - new Date(issue.updated || 0).getTime() > staleDays * DAY_MS) {
    flags.push({ id: 'R3', label: `No update in over ${staleDays} days` });
  }
  if (!isDone(issue) && input.version?.startDate && new Date(issue.created || 0).getTime() > new Date(input.version.startDate).getTime()) {
    flags.push({ id: 'R4', label: 'Added to the version after its start date' });
  }
  if (!isDone(issue) && issue.dueDate && new Date(issue.dueDate).getTime() < now) {
    flags.push({ id: 'R5', label: 'Past due date' });
  }
  const evidenceLabels = (input.config?.testEvidenceLabels || DEFAULT_CONFIG.testEvidenceLabels)
    .map((l) => String(l).toLowerCase());
  if (!isDone(issue) && !hasTestEvidence(issue, evidenceLabels)) {
    flags.push({ id: 'R6', label: 'No test evidence (no qa-passed/tested label, no test subtask)' });
  }
  const full = scoreReadiness(input);
  const without = scoreReadiness({ ...input, issues: allIssues.filter((i) => i.key !== issue.key) });
  // With no version there is no version score to report and no point cost
  // to compute: the panel shows flags only (see issue-panel.jsx).
  const hasVersion = !!input.version;
  return {
    key: issue.key,
    summary: issue.summary || '',
    flags,
    contribution: hasVersion ? without.score - full.score : null,
    versionScore: hasVersion ? full.score : null,
    versionBand: hasVersion ? full.band : null,
  };
}
