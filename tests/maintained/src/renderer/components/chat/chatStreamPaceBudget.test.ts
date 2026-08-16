import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { DefaultStreamPaceTuning, resolveStreamPaceBudget } from '@velaros-ai/ui/conversation'

void describe('Desktop linked conversation stream pacing', () => {
  void test('uses elapsed-time pacing with a strict small per-frame ceiling', () => {
    const budget = resolveStreamPaceBudget(
      { backlogChars: 100_000, backlogEvents: 0 },
      DefaultStreamPaceTuning,
      { elapsedMs: 5_000, carriedCharCredit: 0 }
    )

    assert.equal(budget.charBudget, DefaultStreamPaceTuning.maxCharsPerFrame)
    assert.ok(budget.charBudget <= 6)
    assert.equal('forceDrain' in budget, false)
  })
})
