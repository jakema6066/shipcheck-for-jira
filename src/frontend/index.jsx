// ShipCheck dashboard — jira:projectPage (UI Kit, render native).
// Version picker -> score + band -> risk table -> Teamwork Graph context ->
// trend -> deployment checklist -> go/no-go decision record -> settings ->
// demo-data seeder. Every reachable state has an explicit empty/error view.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, EmptyState, Heading, Inline, Link, List, ListItem,
  Lozenge, SectionMessage, Spinner, Stack, Text, Textfield, useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const bandAppearance = { Ship: 'success', Caution: 'warning', 'No-go': 'removed' };

function ScoreHeader({ readiness }) {
  if (!readiness) return null;
  return (
    <Box>
      <Heading size="large">Readiness: {readiness.score} / 100 — {readiness.band}</Heading>
      <Inline space="space.100">
        <Lozenge appearance={bandAppearance[readiness.band] || 'default'}>{readiness.band}</Lozenge>
        <Text>{readiness.issueCount} issues in scope · {readiness.totalPenalty} points of penalties · computed {new Date(readiness.computedAt).toLocaleString()}</Text>
      </Inline>
      {readiness.unknowns.length > 0 && (
        <SectionMessage title="Cannot assess everything" appearance="warning">
          {readiness.unknowns.map((u, i) => (<Text key={i}>• {u.message}</Text>))}
        </SectionMessage>
      )}
    </Box>
  );
}

function RiskTable({ readiness }) {
  if (!readiness) return null;
  const rows = readiness.checks.map((c) => ({
    cells: [
      { content: `${c.id} — ${c.name}` },
      { content: String(c.count) },
      { content: `-${c.penalty}` },
      { content: c.issues.length ? c.issues.slice(0, 8).join(', ') + (c.issues.length > 8 ? ` (+${c.issues.length - 8} more)` : '') : '—' },
    ],
  }));
  return (
    <Box>
      <Heading size="medium">Risks — every penalty linked to its issues</Heading>
      <DynamicTable head={{ cells: [{ content: 'Check' }, { content: 'Count' }, { content: 'Penalty' }, { content: 'Issues' }] }} rows={rows} />
    </Box>
  );
}

function TwgSection({ readiness }) {
  if (!readiness) return null;
  const enr = readiness.enrichment;
  const flagged = readiness.checks.filter((c) => c.count > 0 && c.id !== 'R8');
  const flaggedKeys = [...new Set(flagged.flatMap((c) => c.issues))].filter((k) => /^[A-Z]+-\d+$/.test(k));
  return (
    <Box>
      <Heading size="medium">Team &amp; goal context (Teamwork Graph)</Heading>
      {enr.status === 'unavailable' && (
        <SectionMessage title="Teamwork Graph enrichment unavailable" appearance="warning">
          <Text>Goal alignment and owning teams cannot be assessed on this site right now. The score above uses Jira data only.</Text>
          {enr.notes.map((n, i) => (<Text key={i}>• {n}</Text>))}
        </SectionMessage>
      )}
      {enr.status === 'partial' && (
        <SectionMessage title="Teamwork Graph enrichment is partial" appearance="information">
          {enr.notes.map((n, i) => (<Text key={i}>• {n}</Text>))}
        </SectionMessage>
      )}
      {enr.status === 'ok' && flaggedKeys.length > 0 && (
        <List>
          {flaggedKeys.map((key) => {
            const ctx = enr.byKey[key] || { teams: [], goals: [] };
            return (
              <ListItem key={key}>
                <Text>{key} — team: {ctx.teams.length ? ctx.teams.join(', ') : 'unknown'} · goals: {ctx.goals.length ? ctx.goals.map((g) => g.name).join(', ') : 'none linked'}</Text>
              </ListItem>
            );
          })}
        </List>
      )}
      {enr.status === 'ok' && flaggedKeys.length === 0 && (<Text>No risks to enrich — every check is clean.</Text>)}
    </Box>
  );
}

function App() {
  const context = useProductContext();
  const projectKey = context?.extension?.project?.key;
  const [versions, setVersions] = useState(null);
  const [selectedVersionId, setSelectedVersionId] = useState(null);
  const [readiness, setReadiness] = useState(null);
  const [checklist, setChecklist] = useState(null);
  const [decisions, setDecisions] = useState([]);
  const [snapshots, setSnapshots] = useState([]);
  const [config, setConfig] = useState(null);
  const [seedStatus, setSeedStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [note, setNote] = useState('');
  const [staleDays, setStaleDays] = useState('14');

  async function loadVersions() {
    try {
      setLoading(true);
      setError(null);
      const vs = await invoke('getVersions', { projectKey });
      setVersions(vs);
      const cfg = await invoke('getConfig', { projectKey });
      setConfig(cfg);
      setStaleDays(String(cfg.staleDays ?? 14));
      const seed = await invoke('getSeedStatus', { projectKey });
      setSeedStatus(seed);
      const pick = (cfg.selectedVersionId && vs.some((v) => v.id === cfg.selectedVersionId))
        ? cfg.selectedVersionId
        : (vs.find((v) => !v.released) || vs[0] || null)?.id;
      if (pick) await loadVersion(pick);
      setLoading(false);
    } catch (e) {
      setError(`Could not load versions: ${e.message || e}`);
      setLoading(false);
    }
  }

  async function loadVersion(versionId) {
    try {
      setSelectedVersionId(versionId);
      setReadiness(null);
      const [r, cl, dc, sn] = await Promise.all([
        invoke('getReadiness', { projectKey, versionId }),
        invoke('getChecklist', { projectKey, versionId }),
        invoke('listDecisions', { projectKey, versionId }),
        invoke('getSnapshots', { projectKey, versionId }),
      ]);
      setReadiness(r);
      setChecklist(cl);
      setDecisions(dc);
      setSnapshots(sn);
    } catch (e) {
      setError(`Could not load readiness: ${e.message || e}`);
    }
  }

  useEffect(() => { if (projectKey) loadVersions(); }, [projectKey]);

  async function refresh() {
    if (selectedVersionId) await loadVersion(selectedVersionId);
  }

  async function toggleItem(itemId, done) {
    const next = await invoke('toggleChecklist', { projectKey, versionId: selectedVersionId, itemId, done });
    setChecklist(next);
    await refresh();
  }

  async function signDecision(decision) {
    if (!readiness) return;
    await invoke('recordDecision', {
      projectKey, versionId: selectedVersionId, decision, note,
      score: readiness.score, band: readiness.band,
    });
    setNote('');
    setMessage(`Signed ${decision.toUpperCase()} at score ${readiness.score} (${readiness.band}).`);
    const dc = await invoke('listDecisions', { projectKey, versionId: selectedVersionId });
    setDecisions(dc);
  }

  async function saveSettings() {
    const days = parseInt(staleDays, 10);
    if (!Number.isFinite(days) || days < 1) { setError('Stale days must be a number of 1 or more.'); return; }
    await invoke('saveConfig', { projectKey, patch: { staleDays: days, selectedVersionId } });
    setMessage('Settings saved.');
    await refresh();
  }

  async function seed() {
    setMessage(null);
    const res = await invoke('seedDemo', { projectKey });
    if (res.ok) {
      setMessage(res.note);
      await loadVersions();
    } else {
      setError(res.error);
    }
  }

  async function removeSeed() {
    setMessage(null);
    const res = await invoke('removeDemo', { projectKey });
    if (res.ok) {
      setMessage(res.note);
      await loadVersions();
    } else {
      setError(res.error);
    }
  }

  if (!context) return (<Box><Spinner size="large" /></Box>);
  if (!projectKey) {
    return (<EmptyState header="ShipCheck needs a project" description="Open ShipCheck from a Jira project's ShipCheck tab." />);
  }

  return (
    <Stack space="space.200">
      <Heading size="xlarge">ShipCheck — release go / no-go</Heading>
      {error && (<SectionMessage title="Something went wrong" appearance="error"><Text>{error}</Text></SectionMessage>)}
      {message && (<SectionMessage title="Done" appearance="success"><Text>{message}</Text></SectionMessage>)}
      {loading && (<Spinner size="large" />)}
      {!loading && versions && versions.length === 0 && (
        <EmptyState header="No versions in this project" description="Create a version in Project settings, or load the demo release below to see ShipCheck work in 60 seconds." />
      )}
      {!loading && versions && versions.length > 0 && (
        <Box>
          <Text>Version: </Text>
          <Inline space="space.100">
            {versions.map((v) => (
              <Button key={v.id} appearance={v.id === selectedVersionId ? 'primary' : 'default'} onClick={() => loadVersion(v.id)}>
                {v.name}{v.released ? ' (released)' : ''}
              </Button>
            ))}
          </Inline>
        </Box>
      )}
      {readiness && readiness.issueCount === 0 && (
        <SectionMessage title="Version has no issues" appearance="information">
          <Text>This version has no issues in scope, so the score is 100 by default. Add issues to the version, or load the demo release below.</Text>
        </SectionMessage>
      )}
      <ScoreHeader readiness={readiness} />
      <RiskTable readiness={readiness} />
      <TwgSection readiness={readiness} />
      {snapshots.length > 0 && (
        <Box>
          <Heading size="medium">Readiness trend (daily snapshots)</Heading>
          <List>
            {snapshots.slice(-14).map((s) => (
              <ListItem key={s.date}><Text>{s.date}: {s.score} ({s.band}) — {s.issueCount} issues</Text></ListItem>
            ))}
          </List>
          <Button appearance="subtle" onClick={async () => { await invoke('takeSnapshot', { projectKey, versionId: selectedVersionId }); await refresh(); }}>
            Snapshot now
          </Button>
        </Box>
      )}
      {checklist && (
        <Box>
          <Heading size="medium">Deployment checklist</Heading>
          <List>
            {checklist.map((item) => (
              <ListItem key={item.id}>
                <Inline space="space.100" alignBlock="center">
                  <Text>{item.done ? '✓' : '○'} {item.label}</Text>
                  <Button appearance="subtle" onClick={() => toggleItem(item.id, !item.done)}>
                    {item.done ? 'Reopen' : 'Mark done'}
                  </Button>
                </Inline>
              </ListItem>
            ))}
          </List>
        </Box>
      )}
      {readiness && (
        <Box>
          <Heading size="medium">Sign the decision</Heading>
          <Textfield name="decision-note" placeholder="Note for the audit trail (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Inline space="space.100">
            <Button appearance="primary" onClick={() => signDecision('go')}>Sign GO at {readiness.score}</Button>
            <Button appearance="danger" onClick={() => signDecision('no-go')}>Sign NO-GO at {readiness.score}</Button>
          </Inline>
          {decisions.length > 0 && (
            <List>
              {decisions.map((d) => (
                <ListItem key={d.id}><Text>{d.decision.toUpperCase()} · score {d.score} ({d.band}) · {new Date(d.signedAt).toLocaleString()}{d.note ? ` · ${d.note}` : ''}</Text></ListItem>
              ))}
            </List>
          )}
        </Box>
      )}
      <Box>
        <Heading size="medium">Settings</Heading>
        <Inline space="space.100" alignBlock="center">
          <Text>Stale after (days):</Text>
          <Textfield name="stale-days" value={staleDays} onChange={(e) => setStaleDays(e.target.value)} />
          <Button onClick={saveSettings}>Save settings</Button>
        </Inline>
        <Text>Bands: Ship ≥ {config?.thresholds?.ship ?? 85} · Caution {config?.thresholds?.caution ?? 60}–{(config?.thresholds?.ship ?? 85) - 1} · No-go &lt; {config?.thresholds?.caution ?? 60}. Weights are tunable per project in a future settings screen.</Text>
      </Box>
      <Box>
        <Heading size="medium">Demo data</Heading>
        {seedStatus?.seeded
          ? (<Text>Demo release {seedStatus.versionName} is loaded ({seedStatus.issueKeys.length} issues).</Text>)
          : (<Text>No demo data in this project.</Text>)}
        <Inline space="space.100">
          <Button appearance="primary" onClick={seed} isDisabled={!!seedStatus?.seeded}>Load demo release (version 2.4)</Button>
          <Button appearance="danger" onClick={removeSeed} isDisabled={!seedStatus?.seeded}>Remove demo data</Button>
        </Inline>
        <Text>The demo release scores 58 (No-go). Resolve the flagship blocker in Jira, come back, and watch the score move to 87 (Ship).</Text>
      </Box>
      <Text>ShipCheck reads live Jira data as you — it never invents evidence. Where data cannot be assessed, it says so instead of showing green. No data leaves Atlassian.</Text>
      <Link href="https://developer.atlassian.com/platform/forge/">Built on Forge for Codegeist 2026</Link>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
