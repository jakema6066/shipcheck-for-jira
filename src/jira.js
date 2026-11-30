// Jira REST client for ShipCheck. All data-plane calls run as the app
// (asApp) on the admin-granted install scopes (read/write:jira-work,
// manage:jira-project) — deliberately NOT asUser(): user impersonation
// needs a per-user OAuth consent that the Forge token service kept
// rejecting with 401 even after the user granted it twice (Spike 0,
// 2026-11-30), which deadlocked the demo seeder behind a consent loop.
// asApp needs no per-user consent, so a judge can load the demo with
// zero setup. Trade-off, stated honestly: the app sees what its scopes
// allow, not what the viewing user could see — acceptable for a
// release-readiness console whose data is the project's shared scope.
// Teamwork Graph enrichment is the one exception: requestTeamworkGraph
// exists on asUser() only (see twg.js), and it is best-effort and never
// throws, so an unconsented user just gets "unavailable" enrichment.

import { route, asUser as forgeAsUser, asApp as forgeAsApp } from '@forge/api';

const FIELDS = 'summary,status,assignee,updated,created,duedate,labels,issuelinks,subtasks,fixVersions,issuetype,priority';

// Normalise a Jira issue into the shape the scoring engine consumes.
// issueLinks are reduced to blocking relations only; the link type name in
// Jira is "Blocks" (outward) / "is blocked by" (inward).
export function normalizeIssue(raw) {
  const fields = raw.fields || {};
  const links = [];
  for (const link of fields.issuelinks || []) {
    const typeName = link.type?.name;
    if (typeName !== 'Blocks') continue;
    if (link.outwardIssue) links.push({ type: 'Blocks', direction: 'outward', otherKey: link.outwardIssue.key });
    if (link.inwardIssue) links.push({ type: 'Blocks', direction: 'inward', otherKey: link.inwardIssue.key });
  }
  return {
    key: raw.key,
    id: raw.id,
    summary: fields.summary || '',
    status: fields.status?.name || '',
    statusCategory: fields.status?.statusCategory?.key || '',
    assignee: fields.assignee?.accountId || null,
    assigneeName: fields.assignee?.displayName || null,
    updated: fields.updated || null,
    created: fields.created || null,
    dueDate: fields.duedate || null,
    labels: fields.labels || [],
    subtasks: (fields.subtasks || []).map((s) => ({ key: s.key, summary: s.fields?.summary || '' })),
    issueLinks: links,
    fixVersions: (fields.fixVersions || []).map((v) => ({ id: String(v.id), name: v.name })),
    issueType: fields.issuetype?.name || '',
    priority: fields.priority?.name || null,
  };
}

// NOTE: `route` is a tagged template — the static path must be literal
// and ONLY the dynamic values may be substitutions. Passing a whole
// pre-built path string as one substitution makes the product-fetch
// route guard reject it ("Disallowing path manipulation attempt"),
// because a substitution may not contain `/`, `?` or `&`. So every call
// below builds the route inline; the `label` is only for error text.
async function jiraGet(caller, url, label) {
  const res = await caller.requestJira(url);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Jira ${label} failed (${res.status}): ${body.slice(0, 200)}`);
    err.status = res.status; // callers distinguish 404 (already gone) from real failures
    throw err;
  }
  return res.json();
}

// A 404 from Jira means "already gone" — the desired end state for a
// cleanup operation, not a failure. Match on the attached status first,
// on the message text as a fallback (older call sites).
export function isNotFoundError(e) {
  return e?.status === 404 || /\(404\)/.test(String(e?.message || ''));
}

// Project key of an issue key, normalised once here so every caller
// agrees: "demo-12" and "DEMO-12" are the same project; project keys may
// contain digits (PROJ2-123), so split on the first hyphen only.
export function projectKeyOf(issueKey) {
  return String(issueKey || '').trim().toUpperCase().split('-')[0];
}

// The site's base URL (for browse links in Rovo/MCP payloads), from the
// Jira serverInfo endpoint — the resolver context does not carry a site
// URL. Cached after the first successful read: it is constant per site.
let cachedBaseUrl;
export async function getSiteBaseUrl(caller) {
  if (cachedBaseUrl) return cachedBaseUrl;
  try {
    const info = await jiraGet(caller, route`/rest/api/3/serverInfo`, 'server info');
    if (info?.baseUrl) cachedBaseUrl = info.baseUrl;
    return cachedBaseUrl || null;
  } catch (e) {
    return null; // callers render webUrl: null and the prompt covers it
  }
}

// Display name for an account id (decision signers). Never throws:
// unknown ids render as a truncated account id in the UI instead.
// Uses the read:jira-user scope — that is why the scope is declared.
export async function getUserDisplayName(caller, accountId) {
  if (!accountId) return null;
  try {
    const data = await jiraGet(caller, route`/rest/api/3/user?accountId=${accountId}`, 'get user');
    return data?.displayName || null;
  } catch (e) {
    return null;
  }
}

export async function listVersions(caller, projectKey) {
  const data = await jiraGet(caller, route`/rest/api/3/project/${projectKey}/version`, 'list versions');
  // The versions endpoint normally returns a bare array, but tolerate the
  // paginated `{ values: [...] }` shape too — either way the caller gets
  // an array, never an object that breaks .map/.find downstream.
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.values)) return data.values;
  throw new Error(`Unexpected versions response shape: ${JSON.stringify(data)?.slice(0, 200)}`);
}

export async function resolveVersion(caller, projectKey, { versionId, versionName }) {
  const versions = await listVersions(caller, projectKey);
  let found = null;
  if (versionId) found = versions.find((v) => String(v.id) === String(versionId));
  if (!found && versionName) {
    found = versions.find((v) => v.name === versionName)
      || versions.find((v) => String(v.name).toLowerCase() === String(versionName).toLowerCase());
  }
  if (!found) {
    const names = versions.map((v) => v.name).join(', ') || '(none)';
    throw new Error(
      `Version not found in project ${projectKey} (asked for ${versionId || versionName}). Versions on this project: ${names}.`
    );
  }
  return { id: String(found.id), name: found.name, startDate: found.startDate || null, releaseDate: found.releaseDate || null };
}

// All issues in a version, paged (JQL maxResults 100 per page).
export async function listIssuesInVersion(caller, projectKey, versionId) {
  const jql = `project = ${projectKey} AND fixVersion = ${versionId} ORDER BY key ASC`;
  const issues = [];
  let startAt = 0;
  for (;;) {
    const res = await caller.requestJira(
      route`/rest/api/3/search/jql?jql=${jql}&fields=${FIELDS}&maxResults=100&startAt=${startAt}`
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Jira issue search failed (${res.status}): ${body.slice(0, 200)}`);
    }
    const page = await res.json();
    for (const raw of page.issues || []) issues.push(normalizeIssue(raw));
    startAt += (page.issues || []).length;
    if (startAt >= (page.total ?? 0) || (page.issues || []).length === 0) break;
  }
  return issues;
}

export async function getIssue(caller, issueKey) {
  const raw = await jiraGet(caller, route`/rest/api/3/issue/${issueKey}?fields=${FIELDS}`, 'get issue');
  return normalizeIssue(raw);
}

// --- Seeder writes (demo data only) ---------------------------------------

async function jiraWrite(caller, url, label, method, body) {
  const res = await caller.requestJira(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`Jira ${label} failed (${res.status}): ${text.slice(0, 300)}`);
    err.status = res.status; // callers distinguish 404 (already gone) from real failures
    throw err;
  }
  return res.status === 204 ? null : res.json().catch(() => null);
}

export async function getProject(caller, projectKey) {
  return jiraGet(caller, route`/rest/api/3/project/${projectKey}`, 'get project');
}

export async function createVersion(caller, projectId, name, startDate, releaseDate) {
  const body = { name, projectId };
  if (startDate) body.startDate = startDate;
  if (releaseDate) body.releaseDate = releaseDate;
  return jiraWrite(caller, route`/rest/api/3/version`, 'create version', 'POST', body);
}

export async function createIssue(caller, fields) {
  return jiraWrite(caller, route`/rest/api/3/issue`, 'create issue', 'POST', { fields });
}

export async function linkIssues(caller, inwardKey, outwardKey) {
  // inwardKey blocks outwardKey: type "Blocks", inwardIssue = blocker.
  return jiraWrite(caller, route`/rest/api/3/issueLink`, 'link issues', 'POST', {
    type: { name: 'Blocks' },
    inwardIssue: { key: inwardKey },
    outwardIssue: { key: outwardKey },
  });
}

export async function deleteIssue(caller, issueKey) {
  return jiraWrite(caller, route`/rest/api/3/issue/${issueKey}`, 'delete issue', 'DELETE');
}

export async function deleteVersion(caller, versionId) {
  return jiraWrite(caller, route`/rest/api/3/version/${versionId}`, 'delete version', 'DELETE');
}

export const asUser = () => forgeAsUser();
export const asApp = () => forgeAsApp();
