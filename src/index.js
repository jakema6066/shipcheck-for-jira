// ShipCheck backend: one shared readiness computation serving the UI
// (resolver), the Rovo agent actions and the MCP tools, plus the daily
// snapshot trigger. No LLM calls anywhere; every number comes from live
// Jira data, Forge Storage, or (best-effort) Teamwork Graph enrichment.

import { makeResolver } from '@forge/resolver';
import { scoreReadiness, issueRisk } from './scoring.js';
import {
  asApp, getIssue, listIssuesInVersion, listVersions, resolveVersion,
} from './jira.js';
import { enrichIssues } from './twg.js';
import {
  getChecklist, getConfig, getSeedRecord, listDecisions, listSnapshots,
  listSnapshotTargets, recordDecision, registerSnapshotTarget, saveConfig,
  saveSnapshot, setChecklist,
} from './storage.js';
import { removeDemoRelease, seedDemoRelease } from './seeder.js';

// Shared core: resolve the version, read live Jira scope, score it.
// All Jira calls run as the app (asApp) — see jira.js header for why
// asUser() is not used. TWG enrichment is best-effort and never throws;
// failures surface as honest unknowns, never as silent green.
export async function computeReadiness(caller, projectKey, versionRef, { cloudId = null, includeTwg = true } = {}) {
  const version = await resolveVersion(caller, projectKey, versionRef);
  const [issues, config, checklist] = await Promise.all([
    listIssuesInVersion(caller, projectKey, version.id),
    getConfig(projectKey),
    getChecklist(projectKey, version.id),
  ]);
  let twgUnknowns = [];
  let enrichment = { byKey: {}, status: 'not-requested', notes: [] };
  if (includeTwg) {
    try {
      enrichment = await enrichIssues(issues, cloudId);
      twgUnknowns = enrichment.notes.map((message) => ({ check: 'R8', message }));
    } catch (e) {
      enrichment = { byKey: {}, status: 'unavailable', notes: [`Teamwork Graph enrichment failed: ${e.message}`] };
      twgUnknowns = [{ check: 'R8', message: enrichment.notes[0] }];
    }
  }
  const result = scoreReadiness({ issues, config, checklist, version, twgUnknowns });
  await registerSnapshotTarget(projectKey, version.id);
  return {
    ...result,
    projectKey,
    enrichment: {
      status: enrichment.status,
      notes: enrichment.notes,
      byKey: enrichment.byKey,
    },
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
    let config = await getConfig(issueKey.split('-')[0]);
    // The panel's "version score" must match the dashboard: scoreReadiness
    // counts the checklist (R7), so pass the real checklist — omitting it
    // silently scores R7 as 0 and the panel showed 61 vs the dashboard 58.
    let checklist;
    if (version) {
      const projectKey = issueKey.split('-')[0];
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
    const { projectKey, versionId, decision, note, score, band } = req.payload;
    if (decision !== 'go' && decision !== 'no-go') throw new Error('decision must be "go" or "no-go".');
    return recordDecision(projectKey, versionId, {
      decision, note, score, band, accountId: ctxOf(req).accountId,
    });
  },
  listDecisions: async ({ payload }) => listDecisions(payload.projectKey, payload.versionId),

  getSnapshots: async ({ payload }) => listSnapshots(payload.projectKey, payload.versionId),
  takeSnapshot: async (req) => {
    const result = await computeReadiness(asApp(), req.payload.projectKey, { versionId: req.payload.versionId }, { includeTwg: false });
    const today = new Date().toISOString().slice(0, 10);
    return saveSnapshot(req.payload.projectKey, req.payload.versionId, {
      date: today, score: result.score, band: result.band, issueCount: result.issueCount,
      totalPenalty: result.totalPenalty,
      checks: result.checks.map((c) => ({ id: c.id, count: c.count, penalty: c.penalty })),
    });
  },

  seedDemo: async (req) => seedDemoRelease(req.payload.projectKey, ctxOf(req).accountId),
  removeDemo: async ({ payload }) => removeDemoRelease(payload.projectKey),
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
      { cloudId: payload?.context?.cloudId, includeTwg: true });
    return {
      projectKey: payload.projectKey, version: result.version,
      score: result.score, band: result.band, issueCount: result.issueCount,
      checks: result.checks.map((c) => ({ id: c.id, name: c.name, count: c.count, penalty: c.penalty, issues: c.issues })),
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
    const projectKey = issueKey.split('-')[0];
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
    return issueRisk(issue, allIssues, { issues: allIssues, config, version: versionInfo, now: Date.now(), ...(checklist ? { checklist } : {}) });
  } catch (e) {
    return { error: `Could not read ${payload.issueKey || 'that issue'}: ${e.message}` };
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
      results.push({ projectKey, versionId, ok: false, error: e.message });
    }
  }
  console.log(JSON.stringify({ trigger: 'daily-snapshot', date: today, results }));
  return results;
}
