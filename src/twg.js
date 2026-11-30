// Teamwork Graph client for ShipCheck — enrichment only, never load-bearing.
//
// Adapted from the dev.to Codegeist 2026 tutorial pattern (curated queries,
// operation names, 25-row paging, retries). Lessons baked in:
// - Every operation needs a name shaped `[company]_[operation]` (company >= 3
//   chars, operation >= 4). Without it the API answers HTTP 200 with a
//   DataFetchingException, not a 4xx — so a bare res.ok check is not enough.
// - A missing scope or a rate limit can come back as HTTP 200 with zero rows.
//   Empty is therefore NEVER read as "nothing there": every call returns a
//   status, and callers must show "unavailable / cannot assess" instead of a
//   silent green.
// - requestTeamworkGraph exists on asUser() only. All enrichment runs as the
//   viewing user, so results are permission-filtered to what they can see.
// - This module never throws: every function answers { ok/status, ... }.

import { asUser } from '@forge/api';

const OP_PREFIX = 'shipcheck_';
export const PAGE_SIZE = 25;
const TRANSIENT = /RATE_LIMIT|THROTTL|429|502|503|504/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;
export const workItemAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;

// Max enrichment calls in flight at once, and max issues enriched per
// dashboard load. The dashboard renders TWG context for flagged issues
// only, so the caller passes that subset; the caps keep a 100-issue
// version from timing out the Forge invocation.
export const TWG_CONCURRENCY = 5;
export const MAX_ENRICH_ISSUES = 50;

// Run fn over items with at most `limit` calls in flight; results keep
// input order. Rejections are caught by fn itself (twgAll never throws),
// so this never rejects either.
async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

// One GraphQL call as the user, with up to 3 retries on transient errors.
// Answers { ok, data, error, ms } and never throws.
export async function twg(opName, query, variables) {
  const operationName = `${OP_PREFIX}${opName}`;
  const text = query.replace('query OP', `query ${operationName}`);
  const t0 = Date.now();
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let json = null;
    try {
      const res = await asUser().requestTeamworkGraph(text, variables, operationName);
      status = res.status;
      json = await res.json().catch(() => null);
    } catch (e) {
      json = { errors: [{ message: String(e?.message || e) }] };
    }
    const errors = Array.isArray(json?.errors) ? json.errors : [];
    const firstError = errors[0]
      ? `${errors[0].extensions?.classification || errors[0].extensions?.errorType || 'error'}: ${String(errors[0].message).slice(0, 160)}`
      : status >= 400
        ? `http-${status}`
        : null;
    if (!firstError && json?.data) return { ok: true, data: json.data, ms: Date.now() - t0 };
    if (attempt < 3 && TRANSIENT.test(`${firstError} ${status}`)) {
      await sleep(Math.min(1200, 200 * 2 ** attempt) + Math.floor(Math.random() * 250));
      continue;
    }
    return { ok: false, error: firstError || 'no-data', data: json?.data || null, ms: Date.now() - t0 };
  }
}

// Reads a curated connection page by page (max 25 rows per page).
// Answers { ok, nodes, complete, error }. complete=false means we stopped
// early (maxPages) or a page failed — callers must say so, not imply full data.
export async function twgAll(opName, query, variables, field, maxPages = 4) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    const r = await twg(opName, query, { ...variables, first: PAGE_SIZE, after });
    if (!r.ok) return { ok: nodes.length > 0, nodes, complete: false, error: r.error };
    const conn = r.data?.[field];
    if (!conn || !Array.isArray(conn.edges)) return { ok: false, nodes, complete: false, error: 'no-connection' };
    for (const e of conn.edges) if (e?.node) nodes.push(e.node);
    if (!conn.pageInfo?.hasNextPage || !conn.pageInfo?.endCursor) return { ok: true, nodes, complete: true };
    after = conn.pageInfo.endCursor;
  }
  return { ok: true, nodes, complete: false, error: 'stopped-after-max-pages' };
}

export const Q = {
  userTeams: `query OP($userId: ID!, $first: Int, $after: String) {
    atlassianUserInTeams(userId: $userId, first: $first, after: $after) {
      edges { node { ... on AtlassianTeam { id displayName } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  workItemGoals: `query OP($id: ID!, $first: Int, $after: String) {
    jiraWorkItemGoals(id: $id, first: $first, after: $after) {
      edges { node { ... on AtlassianGoal { name url } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
};

// Enrichment for a list of normalised issues — pass ONLY the flagged
// subset: the dashboard renders TWG context for flagged issues only, and
// enriching every issue in a large version used to cost 100+ sequential
// GraphQL calls before the dashboard could render at all.
// Returns { byKey, status, notes } where status is:
//   'ok'          — every enrichment source answered;
//   'partial'     — some sources answered, some did not (notes say which);
//   'unavailable' — no enrichment source answered, or the graph is not
//                   reachable on this site (missing scope, Rovo-less site,
//                   org-admin approval pending, ...).
// byKey maps issue key -> { teams: [names], goals: [{name, url}], assignee: displayName|null }.
// An issue with no teams/goals in the graph gets empty arrays AND the
// top-level status/notes carry the honest caveat — never a silent green.
export async function enrichIssues(issues, cloudId) {
  // Nothing to enrich (no flagged issues): nothing failed, so 'ok'.
  if (!issues || issues.length === 0) return { byKey: {}, status: 'ok', notes: [] };
  const byKey = {};
  const notes = [];
  let anyOk = false;
  let anyFail = false;

  // Row cap: enrich at most MAX_ENRICH_ISSUES, and say so.
  const capped = issues.slice(0, MAX_ENRICH_ISSUES);
  if (issues.length > MAX_ENRICH_ISSUES) {
    notes.push(`Only the first ${MAX_ENRICH_ISSUES} flagged issues were enriched for Teamwork Graph context (${issues.length} flagged in total).`);
  }

  const assignees = new Map();
  for (const issue of capped) {
    // assignee travels with the entry so the UI can tell "no team because
    // nobody owns this issue" from "team lookup came back empty" (N-h).
    byKey[issue.key] = { teams: [], goals: [], assignee: issue.assigneeName || null };
    if (issue.assignee && !assignees.has(issue.assignee)) assignees.set(issue.assignee, issue.assigneeName);
  }

  // Owning team per assignee (needs only the accountId), in parallel.
  const teamByAccount = new Map();
  const teamResults = await mapWithConcurrency([...assignees.keys()], TWG_CONCURRENCY, async (accountId) => {
    const r = await twgAll('userTeams', Q.userTeams, { userId: userAri(accountId) }, 'atlassianUserInTeams', 1);
    return { accountId, r };
  });
  for (const { accountId, r } of teamResults) {
    if (r.ok) {
      anyOk = true;
      teamByAccount.set(accountId, r.nodes.map((t) => t.displayName));
      if (!r.complete) { anyFail = true; notes.push(`Team list for one assignee may be incomplete (${r.error || 'paged'}).`); }
    } else {
      anyFail = true;
      notes.push(`Owning team could not be read for one assignee: ${r.error}.`);
    }
  }
  for (const issue of capped) {
    if (issue.assignee) byKey[issue.key].teams = teamByAccount.get(issue.assignee) || [];
  }

  // Goal alignment per issue (needs the work-item ARI, hence the cloudId),
  // in parallel.
  if (!cloudId) {
    anyFail = true;
    notes.push('Goal alignment cannot be assessed: the site cloud id was not available to this app session.');
  } else {
    const goalResults = await mapWithConcurrency(capped, TWG_CONCURRENCY, async (issue) => {
      const r = await twgAll(
        'workItemGoals', Q.workItemGoals,
        { id: workItemAri(cloudId, issue.id) }, 'jiraWorkItemGoals', 1
      );
      return { issue, r };
    });
    for (const { issue, r } of goalResults) {
      if (r.ok) {
        anyOk = true;
        byKey[issue.key].goals = r.nodes.map((g) => ({ name: g.name, url: g.url || null }));
        if (!r.complete) { anyFail = true; notes.push(`Goal list for ${issue.key} may be incomplete.`); }
      } else {
        anyFail = true;
        notes.push(`Goals could not be read for ${issue.key}: ${r.error}.`);
      }
    }
  }

  const status = !anyOk ? 'unavailable' : anyFail ? 'partial' : 'ok';
  if (status === 'unavailable') {
    notes.unshift(
      'Teamwork Graph enrichment is unavailable on this site right now (missing scope, org-admin approval pending, or the graph is not reachable). ' +
      'Readiness scoring above uses Jira data only; goal and team context cannot be assessed.'
    );
  }
  return { byKey, status, notes };
}
