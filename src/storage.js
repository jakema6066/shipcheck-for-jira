// Forge Storage access for ShipCheck (plan §5.4 data model).
// Keys:
//   config:{projectKey}                 — weights, thresholds, staleDays, checklist template
//   checklist:{projectKey}:{versionId}  — checklist items {id, label, done, doneBy, doneAt}
//   decision:{projectKey}:{versionId}:{decisionId} — append-only go/no-go records
//   decisions:{projectKey}:{versionId}  — index of decision ids, newest first
//   snapshot:{projectKey}:{versionId}:{YYYY-MM-DD} — daily score + counts
//   snapshots:{projectKey}:{versionId}  — index of snapshot dates
//   snapshot-targets                    — [{projectKey, versionId}] the daily trigger snapshots
//   seed:{projectKey}                   — record of demo data created, for exact removal

import { kvs as storage } from '@forge/kvs';
import { DEFAULT_CONFIG } from './scoring.js';

export const DEFAULT_CHECKLIST_TEMPLATE = [
  'Deploy to staging and smoke-test',
  'Database migrations reviewed',
  'Feature flags set for the release',
  'Release notes drafted',
];

const configKey = (projectKey) => `config:${projectKey}`;
const checklistKey = (projectKey, versionId) => `checklist:${projectKey}:${versionId}`;
const decisionsKey = (projectKey, versionId) => `decisions:${projectKey}:${versionId}`;
const snapshotsKey = (projectKey, versionId) => `snapshots:${projectKey}:${versionId}`;

export async function getConfig(projectKey) {
  const saved = (await storage.get(configKey(projectKey))) || {};
  return {
    weights: { ...DEFAULT_CONFIG.weights, ...(saved.weights || {}) },
    caps: { ...DEFAULT_CONFIG.caps, ...(saved.caps || {}) },
    thresholds: { ...DEFAULT_CONFIG.thresholds, ...(saved.thresholds || {}) },
    staleDays: saved.staleDays ?? DEFAULT_CONFIG.staleDays,
    testEvidenceLabels: saved.testEvidenceLabels || DEFAULT_CONFIG.testEvidenceLabels,
    checklistTemplate: saved.checklistTemplate || DEFAULT_CHECKLIST_TEMPLATE,
    selectedVersionId: saved.selectedVersionId || null,
  };
}

export async function saveConfig(projectKey, patch) {
  const current = await getConfig(projectKey);
  const next = { ...current, ...patch };
  await storage.set(configKey(projectKey), next);
  return next;
}

function defaultChecklist(template) {
  return template.map((label, i) => ({ id: `item-${i + 1}`, label, done: false, doneBy: null, doneAt: null }));
}

export async function getChecklist(projectKey, versionId) {
  const config = await getConfig(projectKey);
  const saved = await storage.get(checklistKey(projectKey, versionId));
  if (saved) return saved;
  // READ-ONLY: return the default WITHOUT storing it. The old code stored
  // the fresh default on read, so a read from the wrong storage namespace
  // (two installations of one app on one site — Gate 4 round 2, C1)
  // persisted a phantom 0/4 checklist that permanently scored the version
  // −12 in that installation. Scoring is unchanged (an unstored checklist
  // still counts its unchecked items); only the phantom persistence is gone.
  // Only setChecklist (seeder, checklist toggle) writes.
  return defaultChecklist(config.checklistTemplate);
}

export async function setChecklist(projectKey, versionId, items) {
  await storage.set(checklistKey(projectKey, versionId), items);
  return items;
}

export async function recordDecision(projectKey, versionId, { decision, note, score, band, accountId }) {
  const decisionId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const record = {
    id: decisionId, decision, note: note || '', score, band,
    signedBy: accountId || null, signedAt: new Date().toISOString(),
  };
  await storage.set(`decision:${projectKey}:${versionId}:${decisionId}`, record);
  const index = (await storage.get(decisionsKey(projectKey, versionId))) || [];
  index.unshift(decisionId);
  await storage.set(decisionsKey(projectKey, versionId), index.slice(0, 50));
  return record;
}

export async function listDecisions(projectKey, versionId) {
  const index = (await storage.get(decisionsKey(projectKey, versionId))) || [];
  const out = [];
  for (const id of index) {
    const rec = await storage.get(`decision:${projectKey}:${versionId}:${id}`);
    if (rec) out.push(rec);
  }
  return out;
}

export async function saveSnapshot(projectKey, versionId, snapshot) {
  const date = snapshot.date; // YYYY-MM-DD
  await storage.set(`snapshot:${projectKey}:${versionId}:${date}`, snapshot);
  const index = (await storage.get(snapshotsKey(projectKey, versionId))) || [];
  if (!index.includes(date)) index.push(date);
  index.sort();
  await storage.set(snapshotsKey(projectKey, versionId), index.slice(-90));
  return snapshot;
}

export async function listSnapshots(projectKey, versionId) {
  const index = (await storage.get(snapshotsKey(projectKey, versionId))) || [];
  const out = [];
  for (const date of index) {
    const snap = await storage.get(`snapshot:${projectKey}:${versionId}:${date}`);
    if (snap) out.push(snap);
  }
  return out;
}

export async function registerSnapshotTarget(projectKey, versionId) {
  const targets = (await storage.get('snapshot-targets')) || [];
  if (!targets.some((t) => t.projectKey === projectKey && t.versionId === String(versionId))) {
    targets.push({ projectKey, versionId: String(versionId) });
    await storage.set('snapshot-targets', targets);
  }
  return targets;
}

export async function unregisterSnapshotTarget(projectKey, versionId) {
  const targets = (await storage.get('snapshot-targets')) || [];
  const next = targets.filter((t) => !(t.projectKey === projectKey && t.versionId === String(versionId)));
  await storage.set('snapshot-targets', next);
  return next;
}

// Delete EVERYTHING stored for one version: the individual decision and
// snapshot records (via their indexes) as well as the indexes, the
// checklist, and the daily-trigger target. Deleting only the indexes
// orphaned the records and left the trigger snapshotting a deleted
// version every day (Gate 4 round 1, N-8).
export async function clearVersionData(projectKey, versionId) {
  const dIndex = (await storage.get(decisionsKey(projectKey, versionId))) || [];
  for (const id of dIndex) {
    try { await storage.delete(`decision:${projectKey}:${versionId}:${id}`); } catch (e) { /* already gone */ }
  }
  try { await storage.delete(decisionsKey(projectKey, versionId)); } catch (e) { /* already gone */ }
  const sIndex = (await storage.get(snapshotsKey(projectKey, versionId))) || [];
  for (const date of sIndex) {
    try { await storage.delete(`snapshot:${projectKey}:${versionId}:${date}`); } catch (e) { /* already gone */ }
  }
  try { await storage.delete(snapshotsKey(projectKey, versionId)); } catch (e) { /* already gone */ }
  try { await storage.delete(checklistKey(projectKey, versionId)); } catch (e) { /* already gone */ }
  await unregisterSnapshotTarget(projectKey, versionId);
}

export async function listSnapshotTargets() {
  return (await storage.get('snapshot-targets')) || [];
}

export async function getSeedRecord(projectKey) {
  return storage.get(`seed:${projectKey}`);
}

export async function setSeedRecord(projectKey, record) {
  await storage.set(`seed:${projectKey}`, record);
}

export async function clearSeedRecord(projectKey) {
  await storage.delete(`seed:${projectKey}`);
}
