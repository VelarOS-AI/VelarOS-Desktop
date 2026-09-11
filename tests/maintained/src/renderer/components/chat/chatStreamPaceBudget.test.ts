import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  createStreamPaceMotion,
  DefaultStreamPaceTuning,
  resolveStreamPaceBudget,
} from '@velaros-ai/ui/conversation'

void describe('Desktop linked conversation stream pacing', () => {
  void test('uses elapsed-time pacing whose speed eases up instead of jumping', () => {
    // 从静止起步遇到长帧与巨量积压：只按单帧上限计时，速度也只是开始加速，不整批补吐。
    const budget = resolveStreamPaceBudget(
      { backlogChars: 100_000, backlogEvents: 0 },
      DefaultStreamPaceTuning,
      { elapsedMs: 5_000, carriedCharCredit: 0 }
    )

    assert.ok(budget.charBudget <= 4, `${budget.charBudget}`)
    assert.ok(budget.charBudget <= DefaultStreamPaceTuning.maxCharsPerFrame)
    assert.ok(budget.motion.charsPerSecond < DefaultStreamPaceTuning.maxCharsPerSecond)
    assert.equal('forceDrain' in budget, false)
    assert.deepEqual(createStreamPaceMotion(), {
      charsPerSecond: DefaultStreamPaceTuning.baseCharsPerSecond,
      acceleration: 0,
    })
  })
})
