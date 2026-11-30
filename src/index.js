// ShipCheck backend: one shared readiness computation serving the UI
// (resolver), the Rovo agent actions and the MCP tools, plus the daily
// snapshot trigger. No LLM calls anywhere; every number comes from live
// Jira data, Forge Storage, or (best-effort) Teamwork Graph enrichment.

import { makeResolver } from '@forge/resolver';
import { scoreReadiness, issueRisk } from './scoring.js';
import {
  asApp, getIssue, getSiteBaseUrl, getUserDisplayName, listIssuesInVersion,
  listVersions, projectKeyOf, resolveVersion,
} from './jira.js';
import { enrichIssues } from './twg.js';
import {
  getChecklist, getConfig, getSeedRecord, listDecisions, listSnapshots,
  listSnapshotTargets, recordDecision, registerSnapshotTarget, saveConfig,
  saveSnapshot, setChecklist, unregisterSnapshotTarget,
} from './storage.js';
import { removeDemoRelease, seedDemoRelease } from './seeder.js';
import { APP_ENVIRONMENT, APP_VERSION } from './appInfo.js';

// Bound a promise by ms; on timeout the promise keeps running in the
// background but its result is discarded — the score must never wait on
// Teamwork Graph (Gate 4 round 2, N-g).
export function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise.finally(() => clearTimeout(timer)), timeout]);
}

// Shared core: resolve the version, read live Jira scope, score it.
// All Jira calls run as the app (asApp) — see jira.js header for why
// asUser() is not used. TWG enrichment is best-effort and never throws;
// failures surface as honest unknowns, never as silent green.
// `returnIssues` adds the normalised issues (for Rovo/MCP payloads that
// cite assignees and links); the dashboard resolver strips them again.
export async function computeReadiness(caller, projectKey, versionRef, { cloudId = null, includeTwg = true, returnIssues = false } = {}) {
  const version = await resolveVersion(caller, projectKey, versionRef);
  const now = Date.now();
  const [issues, config, checklist] = await Promise.all([
    listIssuesInVersion(caller, projectKey, version.id),
    getConfig(projectKey),
    getChecklist(projectKey, version.id),
  ]);
  let twgUnknowns = [];
  let enrichment = { byKey: {}, status: 'not-requested', notes: [] };
  if (includeTwg) {
    // Score once to find the flagged issues, then enrich ONLY those: the
    // dashboard renders TWG context for flagged issues only, and
    // enriching every issue in a large version used to cost 100+
    // sequential GraphQL calls before the dashboard could render at all.
    const firstPass = scoreReadiness({ issues, config, checklist, version, twgUnknowns: [], now });
    const flaggedKeys = new Set(firstPass.checks.filter((c) => c.count > 0 && c.id !== 'R8').flatMap((c) => c.issues));
    const flaggedIssues = issues.filter((i) => flaggedKeys.has(i.key));
    try {
      // The score does not depend on the graph, so the enrichment gets an
      // overall deadline (10s): on timeout the score still renders and
      // TWG degrades to unavailable (Gate 4 round 2, N-g).
      enrichment = await withTimeout(
        enrichIssues(flaggedIssues, cloudId),
        10_000,
        'Teamwork Graph enrichment timed out after 10s',
      );
      twgUnknowns = enrichment.notes.map((message) => ({ check: 'R8', message }));
    } catch (e) {
      enrichment = { byKey: {}, status: 'unavailable', notes: [`Teamwork Graph enrichment failed: ${e.message}`] };
      twgUnknowns = [{ check: 'R8', message: enrichment.notes[0] }];
    }
  }
  const result = scoreReadiness({ issues, config, checklist, version, twgUnknowns, now });
  // NOTE: no registerSnapshotTarget here. Registering a daily target from
  // a read path is a write-on-read (same class of bug as the phantom
  // checklist, C1): merely viewing a version must not create persistent
  // state. Targets are registered only by explicit actions — takeSnapshot
  // and seedDemoRelease (Gate 4 round 2).
  return {
    ...result,
    projectKey,
    enrichment: {
      status: enrichment.status,
      notes: enrichment.notes,
      byKey: enrichment.byKey,
    },
    ...(returnIssues ? { issues } : {}),
  };
}

function ctxOf(req) {
  return req?.context || {};
}

// NOTE: do NOT use `import Resolver from '@forge/resolver'` + `new Resolver()`.
// The Forge function bundler hands the default import the module namespace
// object instead of the class, so module load dies with
// "out_namespaceObject is not a constructor" on every invocation.
// makeResolver (a named export) is the v2 API and works.
export const handler = makeResolver({
  // Build/environment marker (Gate 4 round 2, C1): the footer shows which
  // installation serves the page, so two installations on one site can
  // never again be mistaken for one. Values come from src/appInfo.js,
  // generated from package.json at deploy time — never hardcoded here.
  getAppInfo: async () => ({ version: APP_VERSION, environment: APP_ENVIRONMENT }),

  getVersions: async ({ payload }) => {
    const versions = await listVersions(asApp(), payload.projectKey);
    return versions.map((v) => ({ id: String(v.id), name: v.name, released: !!v.released, startDate: v.startDate || null, releaseDate: v.releaseDate || null }));
  },

  getReadiness: async (req) => {
    const { projectKey, versionId, versionName } = req.payload;
    return computeReadiness(asApp(), projectKey, { versionId, versionName }, { cloudId: ctxOf(req).cloudId, includeTwg: true });
  },

  getIssueRisk: async (req) => {
    const { issueKey } = req.payload;
    const caller = asApp();
    const issue = await getIssue(caller, issueKey);
    const version = (issue.fixVersions || [])[0] || null;
    let allIssues = [issue];
    let versionInfo = null;
    const projectKey = projectKeyOf(issueKey);
    let config = await getConfig(projectKey);
    // The panel's "version score" must match the dashboard: scoreReadiness
    // counts the checklist (R7), so pass the real checklist — omitting it
    // silently scores R7 as 0 and the panel showed 61 vs the dashboard 58.
    let checklist;
    if (version) {
      versionInfo = await resolveVersion(caller, projectKey, { versionId: version.id });
      allIssues = await listIssuesInVersion(caller, projectKey, version.id);
      config = await getConfig(projectKey);
      checklist = await getChecklist(projectKey, version.id);
    }
    return issueRisk(issue, allIssues, {
      issues: allIssues, config, version: versionInfo, now: Date.now(),
      ...(checklist ? { checklist } : {}),
    });
  },

  getConfig: async ({ payload }) => getConfig(payload.projectKey),
  saveConfig: async ({ payload }) => saveConfig(payload.projectKey, payload.patch),

  getChecklist: async ({ payload }) => getChecklist(payload.projectKey, payload.versionId),
  toggleChecklist: async (req) => {
    const { projectKey, versionId, itemId, done } = req.payload;
    const items = await getChecklist(projectKey, versionId);
    const accountId = ctxOf(req).accountId || null;
    const next = items.map((it) => (it.id === itemId
      ? { ...it, done: !!done, doneBy: done ? accountId : null, doneAt: done ? new Date().toISOString() : null }
      : it));
    await setChecklist(projectKey, versionId, next);
    return next;
  },

  recordDecision: async (req) => {
    const { projectKey, versionId, decision, note } = req.payload;
    if (decision !== 'go' && decision !== 'no-go') throw new Error('decision must be "go" or "no-go".');
    // Score and band are recomputed server-side: a client-supplied score
    // could record a decision at a score the version never had. The signer
    // is the invoking user from the resolver context, never a client field.
    const current = await computeReadiness(asApp(), projectKey, { versionId }, { includeTwg: false });
    return recordDecision(projectKey, versionId, {
      decision, note, score: current.score, band: current.band, accountId: ctxOf(req).accountId,
    });
  },
  listDecisions: async ({ payload }) => {
    // Enrich the audit trail with signer names: the stored accountId alone
    // is opaque to any reader. Unresolvable ids fall back to a truncated id.
    const decisions = await listDecisions(payload.projectKey, payload.versionId);
    const caller = asApp();
    const names = new Map();
    for (const d of decisions) {
      if (d.signedBy && !names.has(d.signedBy)) {
        names.set(d.signedBy, await getUserDisplayName(caller, d.signedBy));
      }
    }
    return decisions.map((d) => ({
      ...d,
      signedByName: (d.signedBy && names.get(d.signedBy))
        || (d.signedBy ? `${d.signedBy.slice(0, 8)}…` : null),
    }));
  },

  getSnapshots: async ({ payload }) => listSnapshots(payload.projectKey, payload.versionId),
  takeSnapshot: async (req) => {
    const result = await computeReadiness(asApp(), req.payload.projectKey, { versionId: req.payload.versionId }, { includeTwg: false });
    const today = new Date().toISOString().slice(0, 10);
    // Taking a snapshot opts this version into daily snapshots (explicit
    // action — viewing a version must not register it; see computeReadiness).
    await registerSnapshotTarget(req.payload.projectKey, req.payload.versionId);
    return saveSnapshot(req.payload.projectKey, req.payload.versionId, {
      date: today, score: result.score, band: result.band, issueCount: result.issueCount,
      totalPenalty: result.totalPenalty,
      checks: result.checks.map((c) => ({ id: c.id, count: c.count, penalty: c.penalty })),
    });
  },

  seedDemo: async (req) => seedDemoRelease(req.payload.projectKey, ctxOf(req).accountId),
  removeDemo: async (req) => removeDemoRelease(req.payload.projectKey, ctxOf(req).accountId),
  getSeedStatus: async ({ payload }) => {
    const record = await getSeedRecord(payload.projectKey);
    return record ? { seeded: true, ...record } : { seeded: false };
  },
});

// --- Rovo agent / MCP actions (GET only) -----------------------------------
// Rovo passes the declared inputs plus context { accountId, cloudId,
// jira: { issueKey } } in the payload. Every handler answers plain JSON
// the agent can cite, and says plainly when data could not be read.

export async function getReadinessAction(payload) {
  try {
    const result = await computeReadiness(asApp(), payload.projectKey,
      { versionId: payload.versionId, versionName: payload.versionName },
      { cloudId: payload?.context?.cloudId, includeTwg: true, returnIssues: true });
    const baseUrl = await getSiteBaseUrl(asApp());
    const byKey = new Map((result.issues || []).map((i) => [i.key, i]));
    // One citable reference per issue: key, summary, owner and browse link.
    // (The R7 checklist row carries detail text and an empty issues list,
    // so no synthetic "checklist-item-n" key can ever be cited.)
    const ref = (key) => {
      const issue = byKey.get(key);
      return {
        key,
        summary: issue?.summary || null,
        assignee: issue?.assignee ? { accountId: issue.assignee, displayName: issue.assigneeName || null } : null,
        webUrl: baseUrl ? `${baseUrl}/browse/${key}` : null,
      };
    };
    return {
      projectKey: payload.projectKey, version: result.version,
      score: result.score, band: result.band, issueCount: result.issueCount,
      checks: result.checks.map((c) => ({
        id: c.id, name: c.name, count: c.count, penalty: c.penalty,
        issues: c.issues.map(ref),
        ...(c.detail ? { detail: c.detail } : {}),
      })),
      unknowns: result.unknowns,
      enrichmentStatus: result.enrichment.status,
      enrichmentNotes: result.enrichment.notes,
    };
  } catch (e) {
    return { error: `Could not compute readiness: ${e.message}` };
  }
}

export async function listBlockersAction(payload) {
  const result = await getReadinessAction(payload);
  if (result.error) return result;
  const blockers = result.checks.find((c) => c.id === 'R1');
  return {
    projectKey: payload.projectKey, version: result.version,
    blockerCount: blockers.count, pointsCost: blockers.penalty,
    blockers: blockers.issues, unknowns: result.unknowns,
  };
}

export async function listUnownedAction(payload) {
  const result = await getReadinessAction(payload);
  if (result.error) return result;
  const unowned = result.checks.find((c) => c.id === 'R2');
  return {
    projectKey: payload.projectKey, version: result.version,
    unassignedCount: unowned.count, pointsCost: unowned.penalty,
    unassigned: unowned.issues, unknowns: result.unknowns,
  };
}

export async function getIssueRiskAction(payload) {
  try {
    const issueKey = String(payload.issueKey || payload?.context?.jira?.issueKey || '').trim().toUpperCase();
    if (!issueKey) return { error: 'Which work item? Give me a key such as DEMO-1.' };
    const caller = asApp();
    const issue = await getIssue(caller, issueKey);
    const projectKey = projectKeyOf(issueKey);
    const version = (issue.fixVersions || [])[0] || null;
    let allIssues = [issue];
    let versionInfo = null;
    let checklist;
    if (version) {
      versionInfo = await resolveVersion(caller, projectKey, { versionId: version.id });
      allIssues = await listIssuesInVersion(caller, projectKey, version.id);
      checklist = await getChecklist(projectKey, version.id);
    }
    const config = await getConfig(projectKey);
    const risk = issueRisk(issue, allIssues, { issues: allIssues, config, version: versionInfo, now: Date.now(), ...(checklist ? { checklist } : {}) });
    const baseUrl = await getSiteBaseUrl(caller);
    // A null version score needs an explanation in the payload, not just
    // in the panel: the prompt tells the agent to "always give the score",
    // so say plainly there is none (Gate 4 round 2, N-e).
    const note = risk.versionScore === null
      ? 'This issue is not in a release version, so there is no version score.'
      : null;
    return {
      ...risk,
      ...(note ? { note } : {}),
      assignee: issue.assignee ? { accountId: issue.assignee, displayName: issue.assigneeName || null } : null,
      webUrl: baseUrl ? `${baseUrl}/browse/${issue.key}` : null,
    };
  } catch (e) {
    return { error: `Could not read ${payload.issueKey || 'that issue'}: ${e.message}` };
  }
}

// Trend action behind the "What changed since yesterday?" starter:
// daily snapshots (dashboard "Snapshot now" or the daily trigger) for one
// version, newest last, with the latest score move spelled out.
export async function getTrendAction(payload) {
  try {
    const caller = asApp();
    const version = await resolveVersion(caller, payload.projectKey, { versionId: payload.versionId, versionName: payload.versionName });
    const snapshots = await listSnapshots(payload.projectKey, version.id);
    const latest = snapshots[snapshots.length - 1] || null;
    const previous = snapshots.length > 1 ? snapshots[snapshots.length - 2] : null;
    return {
      projectKey: payload.projectKey,
      version: { id: version.id, name: version.name },
      snapshots: snapshots.map((s) => ({ date: s.date, score: s.score, band: s.band, issueCount: s.issueCount, totalPenalty: s.totalPenalty })),
      latest: latest ? { date: latest.date, score: latest.score, band: latest.band } : null,
      previous: previous ? { date: previous.date, score: previous.score, band: previous.band } : null,
      delta: latest && previous ? latest.score - previous.score : null,
      note: snapshots.length === 0 ? 'No snapshots yet — take one from the dashboard ("Snapshot now") or wait for the daily snapshot.' : null,
    };
  } catch (e) {
    return { error: `Could not read the trend: ${e.message}` };
  }
}

// --- Daily snapshot trigger -------------------------------------------------
// Runs as the app (no user session), so no TWG enrichment: the snapshot
// records that honestly instead of pretending the graph was read.
export async function dailySnapshot() {
  const targets = await listSnapshotTargets();
  const today = new Date().toISOString().slice(0, 10);
  const results = [];
  for (const { projectKey, versionId } of targets) {
    try {
      const result = await computeReadiness(asApp(), projectKey, { versionId }, { includeTwg: false });
      await saveSnapshot(projectKey, versionId, {
        date: today, score: result.score, band: result.band, issueCount: result.issueCount,
        totalPenalty: result.totalPenalty,
        checks: result.checks.map((c) => ({ id: c.id, count: c.count, penalty: c.penalty })),
        note: 'Teamwork Graph enrichment is not available to scheduled snapshots (no user session).',
      });
      results.push({ projectKey, versionId, score: result.score, ok: true });
    } catch (e) {
      // A version deleted out of band (directly in Jira) must not error
      // forever: drop its target so the trigger stops trying daily
      // (Gate 4 round 2, N-f). Anything else is a real failure, retried
      // tomorrow.
      if (String(e.message || '').startsWith('Version not found')) {
        await unregisterSnapshotTarget(projectKey, versionId);
        results.push({ projectKey, versionId, ok: true, unregistered: true, note: 'Version no longer exists; snapshot target removed.' });
      } else {
        results.push({ projectKey, versionId, ok: false, error: e.message });
      }
    }
  }
  console.log(JSON.stringify({ trigger: 'daily-snapshot', date: today, results }));
  return results;
}
