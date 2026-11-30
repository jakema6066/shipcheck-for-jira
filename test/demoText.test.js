import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { demoArcText } from '../src/demoText.js';

describe('demoArcText (Gate 4 round 3, N-1)', () => {
  it('not seeded: describes the arc in future tense', () => {
    assert.equal(
      demoArcText({ seeded: false, score: null, band: null }),
      'The demo release starts at 58 (No-go). Load it, resolve the flagship blocker in Jira, and watch the score move to 87 (Ship).'
    );
  });
  it('seeded, unresolved: shows the live score, never 58 as the current score', () => {
    const t = demoArcText({ seeded: true, score: 58, band: 'No-go' });
    assert.match(t, /now reads 58 \(No-go\)/);
    assert.doesNotMatch(t, /scores 58/);
  });
  it('seeded, resolved: says the blocker moved it to the live score', () => {
    const t = demoArcText({ seeded: true, score: 87, band: 'Ship' });
    assert.match(t, /moved it to 87 \(Ship\)/);
    assert.doesNotMatch(t, /scores 58/);
  });
  it('seeded but score not loaded yet: does not claim a current score', () => {
    const t = demoArcText({ seeded: true, score: null, band: null });
    assert.match(t, /starts at 58/);
    assert.doesNotMatch(t, /now reads/);
  });
  it('respects a custom ship threshold', () => {
    assert.match(demoArcText({ seeded: true, score: 80, band: 'Ship', shipThreshold: 80 }), /moved it to 80 \(Ship\)/);
    assert.match(demoArcText({ seeded: true, score: 79, band: 'Caution', shipThreshold: 80 }), /now reads 79 \(Caution\)/);
  });
});
