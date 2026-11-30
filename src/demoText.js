// Demo-section copy for the dashboard (Gate 4 round 3, N-1). The text used
// to say the release "scores 58" in the present tense even after the live
// heading read 87. The copy is now derived from the live dashboard state:
// the 58 → 87 numbers are the designed demo arc; the current score and
// band always come from the live readiness object, never a hardcoded value.
// Pure function, unit-tested in test/demoText.test.js.
export function demoArcText({ seeded, score, band, shipThreshold = 85 }) {
  if (!seeded) {
    return 'The demo release starts at 58 (No-go). Load it, resolve the flagship blocker in Jira, and watch the score move to 87 (Ship).';
  }
  if (score == null || !band) {
    return 'The demo release starts at 58 (No-go). Resolve the flagship blocker in Jira, come back, and watch the score move to 87 (Ship).';
  }
  if (score >= shipThreshold) {
    return `The demo release started at 58 (No-go) — resolving the flagship blocker moved it to ${score} (${band}).`;
  }
  return `The demo release started at 58 (No-go) and now reads ${score} (${band}). Resolve the flagship blocker in Jira, come back, and watch the score move to 87 (Ship).`;
}
