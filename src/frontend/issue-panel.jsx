// ShipCheck issue panel — jira:issuePanel (UI Kit, render native).
// This issue's risk flags, its cost to its version's readiness score,
// and the version score itself. Read-only; the dashboard holds the actions.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, EmptyState, Heading, List, ListItem, Lozenge, SectionMessage,
  Spinner, Stack, Text, useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [risk, setRisk] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!issueKey) return;
    invoke('getIssueRisk', { issueKey })
      .then(setRisk)
      .catch((e) => setError(e.message || String(e)));
  }, [issueKey]);

  if (!context) return (<Box><Spinner size="large" /></Box>);
  if (!issueKey) {
    return (<EmptyState header="No issue in context" description="Open ShipCheck from a Jira issue to see its risk." />);
  }
  if (error) {
    return (<SectionMessage title="Could not load issue risk" appearance="error"><Text>{error}</Text></SectionMessage>);
  }
  if (!risk) return (<Box><Spinner size="large" /></Box>);

  return (
    <Stack space="space.200">
      <Heading size="medium">ShipCheck risk — {risk.key}</Heading>
      <Text>{risk.summary}</Text>
      {risk.flags.length === 0 ? (
        <SectionMessage title="No risk flags" appearance="success">
          <Text>This issue carries no ShipCheck risk flags.</Text>
        </SectionMessage>
      ) : (
        <List>
          {risk.flags.map((f) => (
            <ListItem key={f.id}><Text>{f.id}: {f.label}</Text></ListItem>
          ))}
        </List>
      )}
      {risk.versionScore == null ? (
        <Text>This issue is not in a release version, so there is no version score or point cost to report — the flags above are for the issue alone.</Text>
      ) : (
        <Text>
          This issue costs its release {risk.contribution} readiness point{risk.contribution === 1 ? '' : 's'}.
          Version score: {risk.versionScore} ({risk.versionBand}).
        </Text>
      )}
      <Text>Open the ShipCheck tab on the project for the full dashboard, checklist, and go/no-go record.</Text>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
