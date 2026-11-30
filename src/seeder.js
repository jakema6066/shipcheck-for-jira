// Demo-data seeder (plan §5.7). "Load demo release" creates version 2.4 and
// the 14 issues in src/seed-data.js in the current project, plus a
// half-completed checklist. "Remove demo data" deletes exactly what was
// seeded, using the stored seed record — nothing else.
//
// The seeder runs as the app (asApp) on the install scopes
// (write:jira-work + manage:jira-project for the version). It used to run
// asUser, but the Forge token service kept returning 401
// (NEEDS_AUTHENTICATION_ERR) even after the user granted OAuth consent
// twice, deadlocking "Load demo release" behind a consent loop (Spike 0,
// 2026-11-30). asApp needs no per-user consent. The assignee for 'me'
// issues still comes from the invoking user's accountId passed in.

import {
  asApp, createIssue, createVersion, deleteIssue, deleteVersion,
  getProject, isNotFoundError, linkIssues,
} from './jira.js';
import { DEMO_CHECKLIST_DONE, DEMO_ISSUES, DEMO_VERSION_NAME, demoVersion } from './seed-data.js';
import {
  clearSeedRecord, clearVersionData, getSeedRecord, registerSnapshotTarget,
  setChecklist, setSeedRecord,
} from './storage.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function issueFields(def, projectKey, versionId, assigneeAccountId, nowMs) {
  const fields = {
    project: { key: projectKey },
    summary: def.summary,
    issuetype: { name: def.type },
    fixVersions: [{ id: versionId }],
    labels: def.labels || [],
  };
  if (def.assignee === 'me' && assigneeAccountId) fields.assignee = { accountId: assigneeAccountId };
  if (def.dueInDays !== undefined && def.dueInDays !== null) {
    fields.duedate = new Date(nowMs + def.dueInDays * DAY_MS).toISOString().slice(0, 10);
  }
  return fields;
}

export async function seedDemoRelease(projectKey, accountId) {
  const caller = asApp();
  const existing = await getSeedRecord(projectKey);
  if (existing) {
    return { ok: false, error: `Demo data already exists in ${projectKey} (version ${existing.versionName}). Remove it first.` };
  }
  const nowMs = Date.now();
  const project = await getProject(caller, projectKey);
  const versionSpec = demoVersion(nowMs);
  const version = await createVersion(caller, project.id, DEMO_VERSION_NAME, versionSpec.startDate, versionSpec.releaseDate);
  const versionId = String(version.id);
  // seededBy: only the user who loaded the demo may remove it (I-5).
  // Records seeded before this field existed have no seededBy and may be
  // removed by anyone — legacy data must stay removable.
  const record = { versionId, versionName: DEMO_VERSION_NAME, issueKeys: [], seededBy: accountId || null, createdAt: new Date(nowMs).toISOString() };
  await setSeedRecord(projectKey, record);

  const createdKeys = [];
  try {
    for (const def of DEMO_ISSUES) {
      const created = await createIssue(caller, issueFields(def, projectKey, versionId, accountId, nowMs));
      createdKeys.push(created.key);
      record.issueKeys = createdKeys;
      await setSeedRecord(projectKey, record);
    }
    // DEMO-1 blocks DEMO-2. (Created issues get real keys from Jira; the
    // DEMO-n keys in seed-data.js are labels for the test harness, so map
    // by creation order.)
    const byLabel = {};
    DEMO_ISSUES.forEach((def, i) => { byLabel[def.key] = createdKeys[i]; });
    for (const def of DEMO_ISSUES) {
      if (def.blocks) await linkIssues(caller, byLabel[def.key], byLabel[def.blocks]);
    }
    // Half-completed checklist: 3 of 4 done.
    const template = ['Deploy to staging and smoke-test', 'Database migrations reviewed', 'Feature flags set for the release', 'Release notes drafted'];
    await setChecklist(projectKey, versionId, template.map((label, i) => ({
      id: `item-${i + 1}`, label, done: DEMO_CHECKLIST_DONE[i] || false,
      doneBy: DEMO_CHECKLIST_DONE[i] ? accountId : null,
      doneAt: DEMO_CHECKLIST_DONE[i] ? new Date(nowMs).toISOString() : null,
    })));
  } catch (e) {
    return { ok: false, error: `Seeder stopped part-way: ${e.message}. ${createdKeys.length} issue(s) were created; use "Remove demo data" to clean up.`, partial: record };
  }
  // The demo version gets daily snapshots (explicit opt-in at seed time —
  // viewing a version must not register it; see index.js computeReadiness).
  await registerSnapshotTarget(projectKey, versionId);
  return { ok: true, versionId, versionName: DEMO_VERSION_NAME, issueKeys: createdKeys, note: `Demo release ${DEMO_VERSION_NAME} created: ${createdKeys.length} issues. Expected readiness score is 58 (No-go).` };
}

export async function removeDemoRelease(projectKey, accountId) {
  const caller = asApp();
  const record = await getSeedRecord(projectKey);
  if (!record) return { ok: false, error: `No ShipCheck demo data found in ${projectKey}.` };
  // Only the seeder may remove the demo (a real viewer-permission check is
  // impossible on this stack — asUser is dead — so the seed record itself
  // is the guard; see README "Permissions & write actions").
  if (record.seededBy && accountId && record.seededBy !== accountId) {
    return { ok: false, error: 'Only the user who loaded this demo data can remove it. Ask them to click "Remove demo data", or delete the version and its issues in Jira directly.' };
  }
  const errors = [];
  let alreadyGone = 0;
  // A 404 means the item is already gone — the desired end state, not a
  // failure. Only a real (non-404) failure leaves data behind, and only
  // then is the record kept so a retry can still find it (Gate 4 round 2,
  // I-A). Clearing the record on a real failure orphaned the Jira data.
  for (const key of [...record.issueKeys].reverse()) {
    try { await deleteIssue(caller, key); }
    catch (e) { if (isNotFoundError(e)) alreadyGone++; else errors.push(`${key}: ${e.message}`); }
  }
  try { await deleteVersion(caller, record.versionId); }
  catch (e) { if (isNotFoundError(e)) alreadyGone++; else errors.push(`version: ${e.message}`); }
  if (errors.length) {
    return {
      ok: false,
      error: `Demo data partly removed. Still present in Jira: ${errors.join('; ')}${alreadyGone ? ` (${alreadyGone} item(s) were already gone in Jira.)` : ''} The demo record was kept, so "Remove demo data" can be retried.`,
    };
  }
  // Every delete succeeded or 404'd: only now is it safe to forget the record.
  await clearVersionData(projectKey, record.versionId);
  await clearSeedRecord(projectKey);
  return { ok: true, note: `Demo release ${record.versionName} removed (${record.issueKeys.length} issues, version, checklist, decisions and snapshots).${alreadyGone ? ` ${alreadyGone} item(s) were already gone in Jira.` : ''}` };
}
